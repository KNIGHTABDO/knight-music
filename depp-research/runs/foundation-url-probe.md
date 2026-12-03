# Isolated Foundation URL behavior probe

Executed 2026-11-17 on installed Swift 6.4 (swift-6.4-RELEASE), x86_64-unknown-linux-gnu. This does not compile or validate the iOS application.

Command:
```sh
swift -e 'import Foundation; let base = URL(string: "https://example.com/navidrome")!; print(base.appendingPathComponent("api/playlist").absoluteString); print(base.appendingPathComponent("auth/login").absoluteString)'
```
Exit code: 0.

Actual output:
```text
https://example.com/navidrome/api/playlist
https://example.com/navidrome/auth/login
```

This contradicts Gemini P0-LIB-02's blanket claim that appendingPathComponent necessarily encodes the internal slash and breaks all native smart playlist calls. Darwin iOS Foundation must still be checked in eventual CI, but a confirmed 100% failure claim is unsupported and must not drive a fix.
