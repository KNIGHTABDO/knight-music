// Renders scene.html frame by frame (t = i/30) in kapi's hidden Brave and pipes JPEG frames into ffmpeg.
import {spawn} from 'child_process';
const [url, secs='10', out='out.mp4'] = process.argv.slice(2);
const t = await (await fetch('http://127.0.0.1:9444/json/new?'+encodeURIComponent(url),{method:'PUT'})).json();
const ws=new WebSocket(t.webSocketDebuggerUrl); let id=0; const pend={};
const call=(m,p={})=>new Promise(r=>{const i=++id;pend[i]=r;ws.send(JSON.stringify({id:i,method:m,params:p}))});
ws.onmessage=e=>{const d=JSON.parse(e.data); if(d.id&&pend[d.id]) pend[d.id](d.result)};
await new Promise(r=>ws.onopen=r);
await call('Emulation.setDeviceMetricsOverride',{width:1080,height:1080,deviceScaleFactor:1,mobile:false});
await new Promise(r=>setTimeout(r,2000));
await call('Runtime.evaluate',{expression:'window.ready',awaitPromise:true});
const ff=spawn('nice',['-n19','ionice','-c3','ffmpeg','-y','-loglevel','error','-f','image2pipe','-framerate','30','-c:v','mjpeg','-i','-','-c:v','libx264','-pix_fmt','yuv420p','-crf','18','-preset','medium','-threads','2',out],{stdio:['pipe','inherit','inherit']});
const n=+secs*30, t0=Date.now();
for(let i=0;i<n;i++){
  await call('Runtime.evaluate',{expression:`renderFrame(${i/30})`});
  const {data}=await call('Page.captureScreenshot',{format:'jpeg',quality:92,clip:{x:0,y:0,width:1080,height:1080,scale:1}});
  if(!ff.stdin.write(Buffer.from(data,'base64'))) await new Promise(r=>ff.stdin.once('drain',r));
}
ff.stdin.end(); await new Promise(r=>ff.on('close',r));
console.log(`frames=${n} seconds=${((Date.now()-t0)/1000).toFixed(1)}`);
await fetch('http://127.0.0.1:9444/json/close/'+t.id); process.exit(0);
