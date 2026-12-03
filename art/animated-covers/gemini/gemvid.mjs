// One-off spike: Gemini app "Create video" with an image, in kapi's hidden Brave. Leaves the tab open; prints progress.
import fs from 'fs';
const [img, prompt] = process.argv.slice(2);
const t = await (await fetch('http://127.0.0.1:9333/json/new?'+encodeURIComponent('https://gemini.google.com/app?authuser=abdo.knight7@gmail.com'),{method:'PUT'})).json();
fs.writeFileSync('tab.txt', t.id);
const ws=new WebSocket(t.webSocketDebuggerUrl); let id=0; const pend={};
const call=(m,p={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method:m,params:p}))});
ws.onmessage=e=>{const d=JSON.parse(e.data); if(d.id&&pend[d.id]) pend[d.id](d.result??{error:d.error})};
await new Promise(r=>ws.onopen=r);
const ev=async(x)=>(await call('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true})).result?.value;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
await sleep(9000);
console.log('tool:', await ev(`new Promise(r=>{document.querySelector('[aria-label="Upload and tools"]').click(); setTimeout(()=>{const b=[...document.querySelectorAll('.cdk-overlay-pane button,[role=menuitem],[role=menuitemcheckbox]')].find(e=>/Create video/.test(e.innerText)); if(b){b.click(); r('clicked')} else r('nobtn')},2000)})`));
await sleep(2000);
const b64=fs.readFileSync(img).toString('base64');
console.log('paste:', await ev(`(async()=>{const bin=atob(${JSON.stringify(b64)});const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);const f=new File([u],'cover.jpg',{type:'image/jpeg'});const dt=new DataTransfer();dt.items.add(f);const ed=document.querySelector('rich-textarea .ql-editor,[contenteditable=true]');ed.focus();ed.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));return !!ed})()`));
await sleep(6000);
await ev(`(()=>{const ed=document.querySelector('rich-textarea .ql-editor,[contenteditable=true]');ed.focus();document.execCommand('insertText',false,${JSON.stringify(prompt)});return true})()`);
await sleep(1500);
console.log('state:', await ev(`document.querySelector('input-area-v2,.input-area,form')?.innerText?.slice(0,300)`));
console.log('send:', await ev(`(()=>{const b=document.querySelector('button[aria-label*="Send"]');if(!b||b.disabled||b.getAttribute('aria-disabled')==='true')return 'nosend';b.click();return 'sent'})()`));
const t0=Date.now();
while(Date.now()-t0<9*60e3){
  await sleep(15000);
  const s=await ev(`(()=>{const v=[...document.querySelectorAll('video')].map(v=>v.currentSrc||v.src).filter(Boolean);const last=[...document.querySelectorAll('model-response')].pop();return JSON.stringify({v,txt:last?last.innerText.slice(0,400):''})})()`);
  console.log(Math.round((Date.now()-t0)/1000)+'s', s);
  if(s && JSON.parse(s).v.length) break;
  if(s && /can't|cannot|limit|unable|try again|policy/i.test(JSON.parse(s).txt)) break;
}
process.exit(0);
