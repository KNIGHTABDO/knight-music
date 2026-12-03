// Gemini app "Create video" (gemini.google.com), driven in kapi's signed-in Brave. Not part of kapi, so we drive
// it ourselves. Selectors come from the 2026-12 spike (art/animated-covers/gemini/gemvid.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { withTab } from '../browser.mjs';
import { ProviderError } from '../classify.mjs';
import { googleAccounts } from './kapi.mjs';

const sleep = (ms, signal) => new Promise((r, j) => {
  const t = setTimeout(r, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); j(new ProviderError('timeout', 'watchdog deadline')); }, { once: true });
});

const REFUSAL = /can.?t (help|create|make|generate)|cannot|unable|not able to|policy|guidelines|try again|limit|come back/i;

async function waitFor(s, expr, ms, signal) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await s.eval(expr).catch(() => false)) return true;
    await sleep(500, signal);
  }
  return false;
}

export default {
  name: 'gemini-app',
  kinds: ['video'],
  accounts: () => googleAccounts(),

  async make({ prompt, reference, account, outFile, signal }) {
    const url = `https://gemini.google.com/app?authuser=${encodeURIComponent(account)}`;
    return withTab(url, async (s) => {
      const editor = `document.querySelector('rich-textarea .ql-editor,[contenteditable=true]')`;
      if (!(await waitFor(s, `!!${editor}`, 30_000, signal))) {
        const signedOut = await s.eval(`/accounts.google.com|Sign in/i.test(location.href + document.title)`).catch(() => false);
        throw new ProviderError(signedOut ? 'signed_out' : 'ui_changed', 'Gemini input box not found');
      }
      const tool = await s.eval(`new Promise(r=>{const t=document.querySelector('[aria-label="Upload and tools"]');
        if(!t) return r('notool'); t.click(); setTimeout(()=>{const b=[...document.querySelectorAll(
        '.cdk-overlay-pane button,[role=menuitem],[role=menuitemcheckbox]')].find(e=>/Create video/i.test(e.innerText));
        if(b){b.click(); r('ok')} else r('nobtn')},2000)})`);
      if (tool !== 'ok') throw new ProviderError(tool === 'nobtn' ? 'quota' : 'ui_changed', `Create video tool: ${tool}`);
      await sleep(2000, signal);

      if (reference) {
        const b64 = fs.readFileSync(reference).toString('base64');
        const pasted = await s.eval(`(async()=>{const bin=atob(${JSON.stringify(b64)});const u=new Uint8Array(bin.length);
          for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);const f=new File([u],'cover.jpg',{type:'image/jpeg'});
          const dt=new DataTransfer();dt.items.add(f);const ed=${editor};ed.focus();
          ed.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));return !!ed})()`);
        if (!pasted) throw new ProviderError('upload_failed', 'could not paste the reference');
        await sleep(6000, signal);
      }
      await s.eval(`(()=>{const ed=${editor};ed.focus();document.execCommand('insertText',false,${JSON.stringify(prompt)});return 1})()`);
      await sleep(1500, signal);
      const sent = await s.eval(`(()=>{const b=document.querySelector('button[aria-label*="Send"]');
        if(!b||b.disabled||b.getAttribute('aria-disabled')==='true')return 'nosend';b.click();return 'sent'})()`);
      if (sent !== 'sent') throw new ProviderError(reference ? 'upload_failed' : 'ui_changed', 'send button disabled');

      // Poll until a video shows up or the reply says no. The watchdog signal ends this loop.
      for (;;) {
        await sleep(15_000, signal);
        const st = JSON.parse(await s.eval(`JSON.stringify({v:[...document.querySelectorAll('model-response video,video')]
          .map(v=>v.currentSrc||v.src).filter(Boolean),txt:([...document.querySelectorAll('model-response')].pop()?.innerText||'').slice(0,500)})`));
        if (st.v.length) break;
        if (st.txt && REFUSAL.test(st.txt) && !/generating|creating|few minutes/i.test(st.txt)) {
          const cls = /limit|come back|tomorrow/i.test(st.txt) ? 'quota' : 'policy';
          throw new ProviderError(cls, st.txt.slice(0, 200));
        }
      }
      const b64 = await s.eval(`(async()=>{const v=[...document.querySelectorAll('model-response video,video')].pop();
        const b=await (await fetch(v.currentSrc||v.src,{credentials:'include'})).blob();const a=new Uint8Array(await b.arrayBuffer());
        let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode(...a.subarray(i,i+32768));return btoa(s)})()`, 180_000);
      const buf = Buffer.from(b64 || '', 'base64');
      if (buf.length < 10_000) throw new ProviderError('indeterminate', `downloaded video is only ${buf.length} bytes`);
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, buf);
      return { file: outFile };
    }, signal);
  },
};
