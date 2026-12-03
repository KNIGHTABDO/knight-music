"""Run the actual production parseLRC body with Foundation-only type stubs.
Each input runs in its own process; no iOS app/framework execution is claimed.
"""
from pathlib import Path
import hashlib, json, subprocess, tempfile
root = Path(__file__).resolve().parents[2]
path = root / 'KnightMusic/Core/YouTube/YouTubeLyrics.swift'
source = path.read_text()
method = source[source.index('    static func parseLRC('):source.rfind('\n}')]
stubs = '''import Foundation
struct StructuredLyrics { struct Line { let start: Int?; let value: String } }
enum YouTubeLyrics {
'''
main = '''
}
let lines = YouTubeLyrics.parseLRC(CommandLine.arguments[1])
let data = try! JSONSerialization.data(withJSONObject: lines.map { ["start": $0.start as Any, "value": $0.value] }, options: [.sortedKeys])
print(String(data:data,encoding:.utf8)!)
'''
cases = {'normal': '[01:23.45] hello', 'unordered': '[00:10] later\n[00:02] earlier', 'invalid_seconds': '[00:99] invalid', 'huge_minutes': '[' + '9'*80 + ':00] huge', 'infinite_minutes': '[' + '9'*400 + ':00] inf'}
results = []
with tempfile.TemporaryDirectory(prefix='km-lyrics-audit-') as tmp:
    swift = Path(tmp)/'Probe.swift'; binary = Path(tmp)/'probe'
    swift.write_text(stubs + method + main)
    build = subprocess.run(['swiftc', str(swift), '-o', str(binary)], capture_output=True, text=True, timeout=120)
    if build.returncode: raise RuntimeError(build.stderr)
    for name, value in cases.items():
        run = subprocess.run([str(binary), value], capture_output=True, text=True, timeout=10, cwd=tmp)
        results.append({'scenario': name, 'exit_code': run.returncode, 'output': run.stdout.strip(), 'diagnostic_first_line': run.stderr.splitlines()[0] if run.stderr else ''})
report = {'source': str(path.relative_to(root)), 'sha256': hashlib.sha256(source.encode()).hexdigest(), 'scope': 'Actual extracted parser; Foundation on Linux; no iOS application test', 'results': results}
(root/'depp-research/experiments/lyrics-parser-results.json').write_text(json.dumps(report, indent=2)+'\n')
print(json.dumps(report, indent=2))
