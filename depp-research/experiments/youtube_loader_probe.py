"""Run actual resource-loader serving algorithm with AVFoundation request stubs.
Exercises loopback HTTP bytes; not AVPlayer decoding, queue affinity or iOS lifecycle.
"""
from pathlib import Path
import hashlib,http.server,json,subprocess,tempfile,threading
root=Path(__file__).resolve().parents[2]
loader=(root/'KnightMusic/Core/YouTube/YouTubeResourceLoader.swift').read_text()
music=(root/'KnightMusic/Core/YouTube/YouTubeMusic.swift').read_text()
models=music[music.index('enum YouTubeError:'):music.index('/// YouTube Music over InnerTube:')]
methods=loader[loader.index('    private func serve('):loader.index('/// Whole-file download')]
expected=b'0123456789abcdef'; requests=[]
class Fixture(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  raw=self.headers.get('Range');requests.append({'fixture':self.path,'range':raw})
  a,b=map(int,raw.removeprefix('bytes=').split('-'))
  if self.path=='/short200':
   body=expected[:4];self.send_response(200)
  else:
   body=expected[a:b+1] if self.path=='/correct' else b'Z'*(b-a+1)
   self.send_response(206)
   self.send_header('Content-Range',f'bytes {a}-{b}/16' if self.path=='/correct' else 'bytes 0-3/16')
  self.send_header('Content-Type','audio/mp4');self.send_header('Content-Length',str(len(body)))
  self.end_headers();self.wfile.write(body)
 def log_message(self,*_):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Fixture)
threading.Thread(target=server.serve_forever,daemon=True).start()
stubs='''
import Foundation
import FoundationNetworking
struct Logger { func warning(_ s:String) {} }
enum Log { static let playback=Logger() }
enum AVFileType:String { case m4a="public.mpeg-4-audio" }
final class ContentInfo { var contentType:String?;var contentLength:Int64=0;var isByteRangeAccessSupported=false }
final class DataRequest {
 var currentOffset:Int64=0;let requestedOffset:Int64=0;let requestedLength=16;let requestsAllDataToEndOfResource=true
 var received=Data()
 func respond(with data:Data) { received.append(data);currentOffset+=Int64(data.count) }
}
final class AVAssetResourceLoadingRequest {
 var contentInformationRequest:ContentInfo?=ContentInfo();var dataRequest:DataRequest?=DataRequest()
 var outcome="pending"
 func finishLoading(){outcome="success"}
 func finishLoading(with error:Error){outcome="failure:"+error.localizedDescription}
}
actor YouTubeMusic {
 static let shared=YouTubeMusic()
 func stream(videoId:String) async throws -> YTStream {
  YTStream(url:URL(string:CommandLine.arguments[1])!,userAgent:nil,contentLength:16,client:"fixture",expires:.distantFuture,chunkSize:4)
 }
 func invalidate(videoId:String){}
}
final class YouTubeResourceLoader {
 let session=URLSession(configuration:.ephemeral)
 func run(_ r:AVAssetResourceLoadingRequest) async { await serve(r,videoId:"fixture") }
'''
main='''
@main struct Probe {
 static func main() async {
  let r=AVAssetResourceLoadingRequest();await YouTubeResourceLoader().run(r)
  let out:[String:Any] = ["outcome":r.outcome,"receivedBytes":r.dataRequest!.received.count,"bytesBase64":r.dataRequest!.received.base64EncodedString(),"declaredLength":r.contentInformationRequest!.contentLength]
  let data=try! JSONSerialization.data(withJSONObject:out,options:[.sortedKeys]);print(String(data:data,encoding:.utf8)!)
 }
}
'''
try:
 with tempfile.TemporaryDirectory(prefix='km-loader-audit-') as temp:
  f=Path(temp)/'Probe.swift';binary=Path(temp)/'probe';f.write_text(stubs.replace('final class YouTubeResourceLoader {',models+'\nfinal class YouTubeResourceLoader {')+methods+main)
  build=subprocess.run(['swiftc','-parse-as-library',str(f),'-o',str(binary)],capture_output=True,text=True,timeout=120)
  if build.returncode:raise RuntimeError(build.stderr)
  output={'source_sha256':hashlib.sha256(loader.encode()).hexdigest(),'scope':'Actual production serve/probeLength methods and YTStream. AVFoundation request objects and resolver are stubs; Linux HTTP execution, no AVPlayer/iOS.','cases':[]}
  for case in ['correct','wrong-range','short200']:
   before=len(requests);run=subprocess.run([str(binary),f'http://127.0.0.1:{server.server_port}/{case}'],capture_output=True,text=True,timeout=30)
   if run.returncode:raise RuntimeError(run.stderr)
   output['cases'].append({'fixture':case,'result':json.loads(run.stdout),'requests':requests[before:]})
  (root/'depp-research/experiments/youtube-loader-results.json').write_text(json.dumps(output,indent=2)+'\n');print(json.dumps(output,indent=2))
finally:server.shutdown();server.server_close()
