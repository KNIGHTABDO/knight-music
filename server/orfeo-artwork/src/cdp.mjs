// Tiny Chrome DevTools Protocol client over Node's built-in WebSocket. Enough for tabs, eval, screenshots.

export async function cdpJson(port, pathAndQuery, method = 'GET') {
  const res = await fetch(`http://127.0.0.1:${port}${pathAndQuery}`, { method, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`CDP ${pathAndQuery} -> HTTP ${res.status}`);
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}

export async function cdpAlive(port) {
  try { await cdpJson(port, '/json/version'); return true; } catch { return false; }
}

export class Session {
  static async connect(wsUrl) {
    const s = new Session();
    s.ws = new WebSocket(wsUrl);
    s.nextId = 1; s.pending = new Map(); s.listeners = new Set();
    s.ws.onmessage = (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if (msg.id && s.pending.has(msg.id)) {
        const { resolve, reject } = s.pending.get(msg.id); s.pending.delete(msg.id);
        msg.error ? reject(new Error(`${msg.error.message} (${msg.error.code})`)) : resolve(msg.result);
      } else if (msg.method) for (const l of s.listeners) l(msg);
    };
    s.ws.onclose = () => { for (const { reject } of s.pending.values()) reject(new Error('CDP socket closed')); s.pending.clear(); };
    await new Promise((resolve, reject) => {
      s.ws.onopen = resolve;
      s.ws.onerror = () => reject(new Error('CDP socket failed to open'));
      setTimeout(() => reject(new Error('CDP socket open timeout')), 10_000);
    });
    return s;
  }

  send(method, params = {}, timeoutMs = 60_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out`)); }, timeoutMs);
      this.pending.set(id, {
        resolve: (r) => { clearTimeout(timer); resolve(r); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Runs an expression in the page and returns its value (promises are awaited). */
  async eval(expression, timeoutMs = 60_000) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
    if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }

  close() { try { this.ws.close(); } catch {} }
}

/** Opens a new tab and connects to it. Close with closeTab. */
export async function openTab(port, url) {
  const t = await cdpJson(port, `/json/new?${encodeURIComponent(url)}`, 'PUT');
  const session = await Session.connect(t.webSocketDebuggerUrl);
  return { id: t.id, session };
}

export async function closeTab(port, tab) {
  tab?.session?.close();
  if (tab?.id) await cdpJson(port, `/json/close/${tab.id}`).catch(() => {});
}
