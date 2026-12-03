# Primary-source engineering practices

Accessed 2026-11-17 through web browsing. Recommendations below are our application of official guidance, not measured results for this app. No copied passages.

## Background transfer scheduling

[Apple: background downloads](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background.md) describes a persistent session, restoration with the same identifier, moving temporary files before delegate return, and completion-handler delivery after events finish. Starting only a few new tasks per background wake can incur increasing scheduling delays; submitting enormous task counts has overhead too.

**Application:** Preserve the existing background URLSession foundation. Compare the current three-at-a-time application pump against a bounded pre-submitted batch on a real device; measure OS queue delay separately from wire throughput. Do not increase concurrency blindly. Test relaunch with account unavailable and callback delivery before manager configuration. Store durable ownership and reconcile tasks/files/DB after recovery.

## Resumption semantics

[Apple: pause/resume](https://developer.apple.com/documentation/foundation/pausing-and-resuming-downloads.md) distinguishes automatic background resumption from explicit cancellation/error recovery with optional resume data. Some transfers cannot resume.

**Application:** Missing explicit resume data is not proof that suspended downloads restart. Test completed-error/retry, user pause, force quit, invalid resume data and Range support separately. Provide a safe fresh-transfer fallback and measure actual bytes re-fetched. A cancel button that means delete need not preserve resume data; introduce a separate pause operation if desired.

## Native/web trust boundary

[Apple: frame security origin](https://developer.apple.com/documentation/webkit/wkframeinfo/securityorigin.md) exposes the caller origin. [WebKit: App-Bound Domains](https://webkit.org/blog/10882/app-bound-domains/) documents domain-restricted powerful web APIs, including script handlers; local HTML/data content remains app-bound and subframes are not top-level domain checks.

**Application:** Validate HTTPS origin/port and main-frame identity per message, method allowlist, finite numeric bounds and supported media schemes. Main-frame-only already blocks direct iframe messages. Restrict top-level data/blob navigation and treat the offline HTML as unprivileged. Evaluate App-Bound Domains with real auth/provider flows before adoption; it supplements message validation. An indiscriminate media hostname/private-address block can break legitimate LAN playback, so define provider policy and test it.

## One audio owner and explicit interruption policy

[Apple: audio route changes](https://developer.apple.com/documentation/avfaudio/responding-to-audio-route-changes.md) explains headphone-disconnect privacy expectations and notes AVPlayer automatic behavior. [Apple: audio interruptions](https://developer.apple.com/documentation/avfaudio/handling-audio-interruptions) covers interruption handling; check SDK availability carefully because current documentation includes APIs beyond this app’s iOS 26 floor.

**Application:** A shared music/movie ownership state machine should control audio-session activation, remotes and Now Playing. Verify MobileVLCKit behavior rather than assuming it matches AVPlayer. Record user intent separately from engine callbacks, so delayed events never resume music over video or after explicit pause. Test calls, Siri, route loss, lock/unlock and media-services reset.

## Profile before tuning SwiftUI

[Apple: Demystify SwiftUI performance](https://developer.apple.com/videos/play/wwdc2023/10160/) recommends measurement, root-cause identification, optimization and remeasurement; dependencies, update cost and stable list identity matter.

**Application:** Measure main-thread DB work, full-library transformations, artwork decode and AutoMix Canvas sampling separately. Cache prepared render data; throttle progress observability without hiding completion. Compare hidden/paused/playing states with Instruments and energy logs. No performance percentage is claimed without baseline and after measurements.

## Media API contract

[OpenSubsonic: stream](https://opensubsonic.github.io/docs/endpoints/stream/) defines streaming parameters and transcode behavior.

**Application:** Separate original downloads from transcoded streams, preserve quality intent in queued tasks, and test response types/lengths and unavailable formats. Verify capabilities against the actual server version before changing API behavior. A filename extension alone does not prove codec/container correctness.

## HTTP service operational boundary

[Python: http.server](https://docs.python.org/3/library/http.server.html) documents its basic security limitations and threaded handler design.

**Application:** Audit the real reverse proxy/LAN exposure before assigning exploit severity. Put limits on sockets, body reads, task/subprocess counts, disk and import queues. Add authorization beyond authenticated reachability where operations mutate shared library files. Do not replace the framework solely on reputation: bounded jobs, timeouts, input validation and deployment controls are explicit acceptance criteria regardless of framework.

## Validation workloads to adopt

Project-specific proposed workload sizes: empty/new library; 1k/10k/50k songs; 20-track album and 500-track download playlist; concurrent playback plus downloads plus sync; repeated movie/music switches; slow/lossy LAN and remote link; low disk/data/power; large Dynamic Type and VoiceOver. These are proposed test cases, not third-party benchmark results. Establish median/p95 latency, hitches, memory high water, energy, transfer useful throughput, retransmitted bytes and recovery outcomes before setting final targets.
