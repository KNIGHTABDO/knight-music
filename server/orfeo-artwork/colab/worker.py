#!/usr/bin/env python3
"""Orfeo render worker for Google Colab (T4). Pulls render tasks from the factory over the Funnel, renders
render/scene.html in headless Chrome with virtual time (same as src/render/render.mjs), encodes with h264_nvenc
when the GPU allows it (else libx264) and uploads square.mp4, tall.mp4 and poster.jpg back.

Env: ORFEO_FACTORY (…/artwork/v1), ORFEO_RENDER_TOKEN or ORFEO_RENDER_TOKEN_FILE (the factory's Colab driver uploads it as a file; optional: without it the worker pairs: it prints a code,
the owner runs `artworkctl pair <code>` on the laptop and the factory hands the token to this process only), ORFEO_PARALLEL (default 3),
ORFEO_IDLE_EXIT_MIN (default 3: exit after this long with nothing left anywhere in the factory queue),
ORFEO_MAX_WAIT_MIN (default 30: exit after this long without a task even if the factory still has jobs).
Exit code 0 = queue empty. The notebook then shuts the runtime down.
"""
import asyncio, json, os, shutil, socket, subprocess, sys, time, urllib.error, urllib.request

FACTORY = os.environ.get('ORFEO_FACTORY', '').rstrip('/')
TOKEN = os.environ.get('ORFEO_RENDER_TOKEN', '')
if not TOKEN and os.environ.get('ORFEO_RENDER_TOKEN_FILE'):
    with open(os.environ['ORFEO_RENDER_TOKEN_FILE']) as _f:
        TOKEN = _f.read().strip()
PARALLEL = int(os.environ.get('ORFEO_PARALLEL', '3'))
IDLE_EXIT = float(os.environ.get('ORFEO_IDLE_EXIT_MIN', '3')) * 60
MAX_WAIT = float(os.environ.get('ORFEO_MAX_WAIT_MIN', '30')) * 60
WORK = os.environ.get('ORFEO_WORK', '/content/orfeo-render')
NAME = f'colab-{socket.gethostname()}-{os.getpid()}'


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


# ---------- setup

def sh(cmd, check=True):
    return subprocess.run(cmd, shell=True, check=check, capture_output=True, text=True)


def setup():
    """Playwright + a browser that plays H.264 (Google Chrome), ffmpeg, and the best encoder that works."""
    if not shutil.which('ffmpeg'):
        sh('apt-get -qq update && apt-get -qq install -y ffmpeg')
    try:
        import playwright  # noqa: F401
    except ImportError:
        sh(f'{sys.executable} -m pip -q install playwright')
    # Chrome (not the bundled Chromium) because video layers are H.264 MP4. Chromium is the fallback.
    channel = 'chrome'
    r = sh(f'{sys.executable} -m playwright install --with-deps chrome', check=False)
    if r.returncode != 0:
        log('chrome install failed, using chromium (video layers get transcoded to WebM)', r.stderr[-300:])
        sh(f'{sys.executable} -m playwright install --with-deps chromium')
        channel = None
    enc = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20']
    t = sh('ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc=size=1080x1440:rate=30 -frames:v 30 '
           '-c:v h264_nvenc -preset p5 -cq 20 -pix_fmt yuv420p -f null -', check=False)
    if t.returncode == 0:
        enc = ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '20', '-b:v', '0']
    log('encoder:', enc[1], '| browser:', channel or 'chromium')
    return channel, enc


# ---------- factory API (blocking; run in threads)

def api(method, path, data=None, raw=False, timeout=120):
    req = urllib.request.Request(FACTORY + path, method=method, data=data,
                                 headers={'Authorization': 'Bearer ' + TOKEN} if TOKEN else {})
    if data is not None and not raw:
        req.add_header('Content-Type', 'application/json')
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read()
    return body if raw else json.loads(body or b'{}')


def api_retry(method, path, data=None, raw=False, tries=4, timeout=120):
    for i in range(tries):
        try:
            return api(method, path, data, raw, timeout)
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 404, 409, 413):
                raise
            err = e
        except Exception as e:  # network blips on the Funnel
            err = e
        time.sleep(3 * (i + 1))
    raise err


def q(worker=NAME, **kw):
    from urllib.parse import urlencode
    return '?' + urlencode({'worker': worker, **kw})


def put_file(task_id, name, path):
    with open(path, 'rb') as f:
        data = f.read()
    return api_retry('PUT', f'/render/tasks/{task_id}/out/{name}{q()}', data=data, raw=True, timeout=300)


def pair():
    """Gets the render token without anyone typing it: show a code, wait for the owner to approve it."""
    global TOKEN
    p = api_retry('POST', f'/render/pair{q()}', b'')
    log(f'PAIRING CODE: {p["code"]}  (approve on the laptop: artworkctl pair {p["code"]})')
    until = time.time() + p.get('expiresIn', 900)
    while time.time() < until:
        time.sleep(5)
        r = api_retry('GET', f'/render/pair/{p["id"]}')
        if r.get('state') == 'approved':
            TOKEN = r['token']
            log('paired')
            return
    sys.exit('pairing code expired')


# ---------- one album

async def encoder(path, fps, enc):
    return await asyncio.create_subprocess_exec(
        'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', str(fps),
        '-c:v', 'mjpeg', '-i', '-', *enc, '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart',
        '-an', path, stdin=subprocess.PIPE, stderr=subprocess.PIPE)


async def render_task(browser, task, enc, channel, scene_url):
    tid = task['id']
    d = os.path.join(WORK, f'task-{tid}')
    shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d)
    for name in task['files']:
        data = await asyncio.to_thread(api_retry, 'GET', f'/render/tasks/{tid}/files/{name}', None, True)
        with open(os.path.join(d, name), 'wb') as f:
            f.write(data)
    # Fresh scene.html per task: a long-running worker must never render with an old toolbox.
    with open(os.path.join(d, 'scene.html'), 'wb') as f:
        f.write(await asyncio.to_thread(api_retry, 'GET', '/render/scene.html', None, True))
    scene_url = f'file://{d}/scene.html'
    scene = task['scene']
    for l in scene['layers']:
        if l.get('src') and channel is None and l.get('type') == 'video' and not l['src'].endswith('.webm'):
            webm = l['src'].rsplit('.', 1)[0] + '.webm'
            await asyncio.to_thread(sh, f'ffmpeg -loglevel error -y -i "{d}/{l["src"]}" -an -c:v libvpx-vp9 -crf 24 -b:v 0 '
                                        f'-deadline realtime -cpu-used 8 "{d}/{webm}"')
            l['src'] = webm
    base = {**scene, 'cover': f'file://{d}/{scene["cover"]}',
            'layers': [{**l, **({'src': f'file://{d}/{l["src"]}'} if l.get('src') else {})} for l in scene['layers']]}
    fps = task['fps']
    frames = round(scene['loop'] * fps)
    total, done = frames * len(task['sizes']), 0
    progress = {'p': 0.0}

    async def beat():
        while True:
            await asyncio.sleep(30)
            try:
                await asyncio.to_thread(api, 'POST', f'/render/tasks/{tid}/heartbeat{q(progress=round(progress["p"], 3))}', b'')
            except Exception as e:
                log(f'task {tid}: heartbeat failed', e)

    hb = asyncio.create_task(beat())
    page = await browser.new_page(viewport={'width': 1080, 'height': 1080})
    try:
        await page.goto(scene_url)
        await page.wait_for_function("typeof window.__load === 'function'", timeout=60_000)
        for name, (w, h) in task['sizes'].items():
            await page.set_viewport_size({'width': w, 'height': h})
            info = await page.evaluate('s => __load(s)', {**base, 'width': w, 'height': h})
            if info and info.get('errors'):
                raise RuntimeError('code layer does not compile: ' + '; '.join(info['errors']))
            out = os.path.join(d, f'{name}.mp4')
            p = await encoder(out, fps, enc)
            try:
                for f in range(frames):
                    await page.evaluate('t => __frame(t)', f / fps)
                    jpg = await page.screenshot(type='jpeg', quality=92, clip={'x': 0, 'y': 0, 'width': w, 'height': h})
                    if name == 'square' and f == 0:
                        with open(os.path.join(d, 'poster.jpg'), 'wb') as fh:
                            fh.write(jpg)
                    p.stdin.write(jpg)
                    await p.stdin.drain()
                    done += 1
                    progress['p'] = done / total
                p.stdin.close()
                err = await p.stderr.read()
                if await p.wait() != 0:
                    raise RuntimeError(f'ffmpeg: {err.decode()[-300:]}')
            except BaseException:
                p.kill()
                raise
        for n in ('square.mp4', 'tall.mp4', 'poster.jpg'):
            await asyncio.to_thread(put_file, tid, n, os.path.join(d, n))
        await asyncio.to_thread(api_retry, 'POST', f'/render/tasks/{tid}/done{q()}', json.dumps({'ok': True}).encode())
        log(f'task {tid} ({task.get("album")}) done: {frames} frames x {len(task["sizes"])}')
    finally:
        hb.cancel()
        await page.close()
        shutil.rmtree(d, ignore_errors=True)


async def run_one(browser, task, enc, channel, scene_url):
    t0 = time.time()
    try:
        await render_task(browser, task, enc, channel, scene_url)
        log(f'task {task["id"]} took {time.time() - t0:.0f}s')
    except Exception as e:
        log(f'task {task["id"]} FAILED', repr(e)[:400])
        try:
            await asyncio.to_thread(api_retry, 'POST', f'/render/tasks/{task["id"]}/done{q()}',
                                    json.dumps({'ok': False, 'error': repr(e)[:300]}).encode())
        except Exception as e2:
            log('could not report the failure (the claim will lapse and requeue)', e2)


# ---------- main loop

async def main():
    if not FACTORY:
        sys.exit('set ORFEO_FACTORY')
    os.makedirs(WORK, exist_ok=True)
    if not TOKEN:
        pair()
    channel, enc = setup()
    with open(os.path.join(WORK, 'scene.html'), 'wb') as f:
        f.write(api_retry('GET', '/render/scene.html', raw=True))
    scene_url = f'file://{WORK}/scene.html'
    from playwright.async_api import async_playwright
    async with async_playwright() as pw:
        args = ['--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required', '--mute-audio',
                '--hide-scrollbars', '--no-sandbox']
        browser = await pw.chromium.launch(channel=channel, headless=True, args=args) if channel else \
            await pw.chromium.launch(headless=True, args=args)
        running = set()
        last_work = time.time()
        empty_since = None
        log(f'{NAME} ready, {PARALLEL} albums at a time')
        while True:
            running = {t for t in running if not t.done()}
            got = None
            if len(running) < PARALLEL:
                try:
                    got = await asyncio.to_thread(api_retry, 'GET', f'/render/next{q()}')
                except Exception as e:
                    log('poll failed', e)
            if got and got.get('task'):
                task = got['task']
                log(f'task {task["id"]}: {task.get("album")} - {task.get("artist")} ({len(running) + 1} running)')
                running.add(asyncio.create_task(run_one(browser, task, enc, channel, scene_url)))
                last_work, empty_since = time.time(), None
                continue
            if running:
                last_work = time.time()
            elif got is not None:
                # Nothing to render now. Jobs still planning or in the critic on the laptop may send more.
                if got.get('pending', 0) == 0:
                    empty_since = empty_since or time.time()
                    if time.time() - empty_since > IDLE_EXIT:
                        log('factory queue is empty: done')
                        break
                else:
                    empty_since = None
                if time.time() - last_work > MAX_WAIT:
                    log(f'no task for {MAX_WAIT / 60:.0f} min: stopping')
                    break
            await asyncio.sleep(10)
        await browser.close()


if __name__ == '__main__':
    asyncio.run(main())
