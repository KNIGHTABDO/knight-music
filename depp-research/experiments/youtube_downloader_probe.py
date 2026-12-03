"""Execute the current production downloader with an isolated resolver and loopback HTTP fixtures.
No AVFoundation/iOS app run; all compilation and files live in a TemporaryDirectory.
"""
from pathlib import Path
import hashlib, http.server, json, subprocess, tempfile, threading
ROOT = Path(__file__).resolve().parents[2]
loader = (ROOT / 'KnightMusic/Core/YouTube/YouTubeResourceLoader.swift').read_text()
music = (ROOT / 'KnightMusic/Core/YouTube/YouTubeMusic.swift').read_text()
models = music[music.index('enum YouTubeError:'):music.index('/// YouTube Music over InnerTube:')]
downloader = loader[loader.index('enum YouTubeAudioDownloader {'):]
expected = b'0123456789abcdef'
requests = []
class Fixture(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        raw = self.headers.get('Range')
        requests.append({'fixture': self.path, 'range': raw})
        if self.path == '/html':
            body = b'<html>upstream login required</html>'
            self.send_response(200); self.send_header('Content-Type', 'text/html')
        elif self.path == '/expired':
            body = b'expired'; self.send_response(403)
        else:
            start, end = map(int, raw.removeprefix('bytes=').split('-'))
            body = expected[start:end+1] if self.path == '/correct' else b'Z' * (end-start+1)
            self.send_response(206)
            self.send_header('Content-Range', f'bytes {start}-{end}/{len(expected)}' if self.path == '/correct' else 'bytes 0-3/16')
            self.send_header('Content-Type', 'audio/mp4')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *_): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Fixture)
threading.Thread(target=server.serve_forever, daemon=True).start()
stub = '''
actor YouTubeMusic {
    static let shared = YouTubeMusic()
    func stream(videoId: String) async throws -> YTStream {
        YTStream(url: URL(string: CommandLine.arguments[1])!, userAgent: nil,
                 contentLength: CommandLine.arguments[2] == "nil" ? nil : 16,
                 client: "fixture", expires: .distantFuture, chunkSize: 4)
    }
    func invalidate(videoId: String) { }
}
@main struct Probe {
 static func main() async {
  do {
   let url = try await YouTubeAudioDownloader.download(videoId: "fixture") { _ in }
   let data = try Data(contentsOf: url)
   try? FileManager.default.removeItem(at: url)
   print("SUCCESS:" + data.base64EncodedString())
  } catch { print("FAILURE:" + error.localizedDescription) }
 }
}
'''
try:
    with tempfile.TemporaryDirectory(prefix='km-yt-audit-') as temp:
        source = Path(temp)/'Probe.swift'; binary = Path(temp)/'probe'
        source.write_text('import Foundation\nimport FoundationNetworking\n' + models + downloader + stub)
        build = subprocess.run(['swiftc','-parse-as-library',str(source),'-o',str(binary)],capture_output=True,text=True,timeout=120)
        if build.returncode: raise RuntimeError(build.stderr)
        output = {'production_sources_sha256': {'YouTubeResourceLoader.swift': hashlib.sha256(loader.encode()).hexdigest(), 'YouTubeMusic.swift': hashlib.sha256(music.encode()).hexdigest()}, 'scope': 'Actual extracted production downloader and YTStream; only resolver is replaced. Linux FoundationNetworking, no iOS/AVPlayer.', 'cases': []}
        for mode, length in [('correct','known'), ('wrong-range','known'), ('html','nil'), ('expired','known')]:
            before = len(requests)
            result = subprocess.run([str(binary),f'http://127.0.0.1:{server.server_port}/{mode}',length],capture_output=True,text=True,timeout=30)
            output['cases'].append({'fixture': mode, 'exit_code': result.returncode, 'result': result.stdout.strip(), 'requests': requests[before:]})
        target = ROOT/'depp-research/experiments/youtube-downloader-results.json'
        target.write_text(json.dumps(output,indent=2)+'\n')
        print(json.dumps(output,indent=2))
finally:
    server.shutdown(); server.server_close()
