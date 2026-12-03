// EXPERIMENTAL (config.chatgpt, off by default): still images from ChatGPT on the web, in kapi's signed-in Brave.
// ChatGPT changes its page often, so any surprise is reported as ui_changed and the ladder moves on.
import fs from 'node:fs';
import path from 'node:path';
import { withTab } from '../browser.mjs';
import { ProviderError } from '../classify.mjs';

const sleep = (ms, signal) => new Promise((r, j) => {
  const t = setTimeout(r, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); j(new ProviderError('timeout', 'watchdog deadline')); }, { once: true });
});

export default {
  name: 'chatgpt',
  kinds: ['still', 'plate', 'cutout'],
  accounts: () => [null],     // whatever account the browser profile is signed in to

  async make({ prompt, reference, outFile, signal, tall }) {
    return withTab('https://chatgpt.com/', async (s) => {
      const box = `document.querySelector('#prompt-textarea,[contenteditable=true]')`;
      let ok = false;
      for (let i = 0; i < 40 && !ok; i++) { ok = await s.eval(`!!${box}`).catch(() => false); if (!ok) await sleep(500, signal); }
      if (!ok) throw new ProviderError(await s.eval(`/log in|sign up/i.test(document.body.innerText)`).catch(() => false)
        ? 'signed_out' : 'ui_changed', 'ChatGPT prompt box not found');
      if (reference) {
        const b64 = fs.readFileSync(reference).toString('base64');
        await s.eval(`(()=>{const bin=atob(${JSON.stringify(b64)});const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)
          u[i]=bin.charCodeAt(i);const dt=new DataTransfer();dt.items.add(new File([u],'cover.jpg',{type:'image/jpeg'}));
          const ed=${box};ed.focus();ed.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));return 1})()`);
        await sleep(5000, signal);
      }
      const full = `Create an image (${tall ? '3:4 portrait' : 'square 1:1'}): ${prompt}`;
      await s.eval(`(()=>{const ed=${box};ed.focus();document.execCommand('insertText',false,${JSON.stringify(full)});return 1})()`);
      await sleep(1000, signal);
      const sent = await s.eval(`(()=>{const b=document.querySelector('[data-testid="send-button"],button[aria-label*="Send"]');
        if(!b||b.disabled)return 0;b.click();return 1})()`);
      if (!sent) throw new ProviderError('ui_changed', 'ChatGPT send button not found');
      const before = await s.eval(`document.querySelectorAll('[data-message-author-role=assistant] img').length`);
      for (;;) {
        await sleep(10_000, signal);
        const st = JSON.parse(await s.eval(`JSON.stringify((()=>{const m=[...document.querySelectorAll('[data-message-author-role=assistant]')].pop();
          const imgs=[...document.querySelectorAll('[data-message-author-role=assistant] img')].filter(i=>i.naturalWidth>=512);
          return {n:imgs.length,src:imgs.pop()?.src||null,txt:(m?.innerText||'').slice(0,300),busy:!!document.querySelector('[data-testid="stop-button"]')}})())`));
        if (st.src && st.n > before && !st.busy) {
          const b64 = await s.eval(`(async()=>{const b=await (await fetch(${JSON.stringify(st.src)},{credentials:'include'})).blob();
            const a=new Uint8Array(await b.arrayBuffer());let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode(...a.subarray(i,i+32768));return btoa(s)})()`, 120_000);
          const file = outFile.replace(/\.[a-z0-9]+$/i, '.png');
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, Buffer.from(b64, 'base64'));
          return { file };
        }
        if (!st.busy && st.txt && /can.?t|unable|policy|limit/i.test(st.txt)) {
          throw new ProviderError(/limit/i.test(st.txt) ? 'quota' : 'policy', st.txt.slice(0, 200));
        }
      }
    }, signal);
  },
};
