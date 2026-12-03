"""Execute actual handoff-retry function with deterministic async resolver gate.
Engine/AVPlayer services are minimal stubs; this tests function reentrancy, not iOS playback.
"""
from pathlib import Path
import hashlib, json, subprocess, tempfile
root=Path(__file__).resolve().parents[2]
source=(root/'KnightMusic/Core/Playback/PlayerEngine+Playback.swift').read_text()
function=source[source.index('    func retryCurrentStreamAfterHandoff('):source.index('    func handleFailure(')]
stubs='''
import Foundation
struct Song { let title: String }
struct QueueEntry { let id: UUID; let song: Song }
enum SourceKind { case streaming }
struct ResolvedSource { let kind: SourceKind = .streaming }
final class Prepared { let entry: QueueEntry; let resolved = ResolvedSource(); init(_ entry: QueueEntry) { self.entry = entry } }
struct Services { var reresolveAddress: (() async -> URL?)?; var currentBaseURL: (() -> URL?)?; var networkChangeCount: (() -> Int)? }
struct Logger { func info(_ s: String) {} ; func warning(_ s: String) {} ; func error(_ s: String) {} }
enum PlaybackLog { static let logger = Logger() }
actor Gate {
 var entered = false
 var waiting: [CheckedContinuation<Void, Never>] = []
 var release: CheckedContinuation<Void, Never>?
 func block() async -> URL? {
  entered = true
  waiting.forEach { $0.resume() }; waiting=[]
  await withCheckedContinuation { release = $0 }
  return URL(string: "http://127.0.0.1:4533")!
 }
 func waitUntilEntered() async { if entered { return }; await withCheckedContinuation { waiting.append($0) } }
 func open() { release?.resume(); release=nil }
}
@MainActor final class PlayerEngine {
 var tracked: Prepared?
 var streamRetryHistory: [UUID: [TimeInterval]] = [:]
 var userWantsPlaying = true
 var currentTime: TimeInterval = 30
 var services = Services()
 var trackedNetworkChangeCount = 0
 var trackedBaseURL: URL?
 var activatedTitle: String?
 var activatedAutoplay: Bool?
 func elapsedNow() -> TimeInterval { currentTime }
 func resolve(_ song: Song) -> ResolvedSource? { ResolvedSource() }
 func activate(entry: QueueEntry, resolved: ResolvedSource, autoplay: Bool, startAt: TimeInterval) {
  tracked = Prepared(entry); activatedTitle=entry.song.title; activatedAutoplay=autoplay
 }
 func checkNextPreparedAddress() { }
'''
main='''
}
@main struct Probe {
 @MainActor static func main() async {
  var results: [[String: String]] = []
  for scenario in ["skip_then_pause", "clear_playback"] {
   let gate=Gate(); let engine=PlayerEngine()
   engine.tracked=Prepared(QueueEntry(id:UUID(),song:Song(title:"A")))
   engine.services.reresolveAddress={ await gate.block() }
   engine.services.currentBaseURL={ URL(string:"http://127.0.0.1:4533") }
   let retry=Task { await engine.retryCurrentStreamAfterHandoff(reason:"fixture") }
   await gate.waitUntilEntered()
   if scenario == "skip_then_pause" { engine.tracked=Prepared(QueueEntry(id:UUID(),song:Song(title:"B"))) }
   else { engine.tracked=nil }
   engine.userWantsPlaying=false; engine.currentTime=0
   await gate.open(); let ok=await retry.value
   results.append(["scenario":scenario,"retry_result":String(ok),"activated_song":engine.activatedTitle ?? "nil","autoplay":String(engine.activatedAutoplay ?? false),"latest_user_wants_playing":String(engine.userWantsPlaying)])
  }
  let data=try! JSONSerialization.data(withJSONObject:results,options:[.prettyPrinted,.sortedKeys]); print(String(data:data,encoding:.utf8)!)
 }
}
'''
with tempfile.TemporaryDirectory(prefix='km-handoff-audit-') as tmp:
 f=Path(tmp)/'Probe.swift';binary=Path(tmp)/'probe';f.write_text(stubs+function+main)
 build=subprocess.run(['swiftc','-parse-as-library',str(f),'-o',str(binary)],capture_output=True,text=True,timeout=120)
 if build.returncode:raise RuntimeError(build.stderr)
 run=subprocess.run([str(binary)],capture_output=True,text=True,timeout=30)
 if run.returncode:raise RuntimeError(run.stderr)
 result={'source_sha256':hashlib.sha256(source.encode()).hexdigest(),'scope':'Actual extracted retryCurrentStreamAfterHandoff function. Engine/services stubs and deterministic resolver gate. No AVPlayer/iOS execution.','cases':json.loads(run.stdout)}
 (root/'depp-research/experiments/handoff-race-results.json').write_text(json.dumps(result,indent=2)+'\n')
 print(json.dumps(result,indent=2))
