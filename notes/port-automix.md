# AutoMix Specification & Porting Guide

This document specifies the AutoMix feature from the native iOS app (`KnightMusic`) and server backend (`server/automix`) for implementation in the Linux desktop app (`desktop/src`).

---

## 1. Architectural Overview

AutoMix delivers DJ-style, beat-matched transitions between consecutive songs in the playback queue:
1. **Server-side analysis (`server/automix/automix/analyze.py`)**: Runs once per song. Detects beat and downbeat grids via *Beat This!* (ISMIR 2024), BPM, tempo steadiness, 8-bar phrase boundaries via structural novelty, per-bar loudness/energy, first/last audible audio, fade-outs, EBU R128 integrated loudness (LUFS), and Camelot harmonic key.
2. **Server-side planner (`server/automix/automix/planner.py`)**: Computes millisecond-accurate transition plans between two track analyses.
3. **Client-side engine (`PlayerEngine+AutoMix.swift`, `AutoMixClient.swift`, `MixTap.swift`)**:
   - Prefetches plans for upcoming queue transitions.
   - Ensures incoming audio is cached locally before the transition.
   - Dual-deck architecture (Deck A = outgoing player, Deck B = incoming player).
   - Prerolls Deck B and starts it locked to host clock time.
   - Automates volume, high-pass filter (HPF), low-pass filter (LPF), and tempo pitch-preserving stretch (playback rate) across the transition overlap.
   - Swaps basslines on the middle downbeat ("handoff"), then fades Deck A while Deck B eases back to its natural tempo.
4. **Client-side UI (`AutoMixQueueCard.swift`, `AutoMixPreviewSheet.swift`)**: Displays live transition status in the queue, renders a canvas-based dual-deck waveform timeline with animated playhead, and exposes preview and song-match suggestions.

---

## 2. Server HTTP Endpoints & Authentication

All AutoMix endpoints live under `/automix/v1/`.

### 2.1 Connection Resolution & Authentication
- **Port & Path Resolution** (`SubsonicClient.swift:380-386`):
  - If server URL port != `443` (e.g. direct LAN `http://host:4533`): uses port **`4534`** (`comps.port = 4534`).
  - If port == `443` (e.g. HTTPS or Tailscale Funnel): keeps port **`443`** (routed through `/automix/` reverse proxy).
  - Path prefix: `/automix/v1/`
- **Authentication**:
  - Validated against Subsonic credentials (`u`, `t`, `s`, or `p`, `v=1.16.1`, `c=KnightMusic`, `f=json`).
  - Server verifies credentials against local Navidrome (`/rest/ping.view`) and caches successful auth tokens for 30 minutes (1800 s).

### 2.2 Endpoints Summary

| Method | Endpoint | Query / Body Params | Auth Required | Description |
|---|---|---|---|---|
| `GET` | `/automix/v1/health` | None | No | Service liveness: `{"ok": true}` |
| `GET` | `/automix/v1/status` | Subsonic auth query items | Yes | Service progress and counts (`analysisVersion`, `planVersion`, `tracks`, `analysed`, `failed`, `queued`, `working`) |
| `GET` | `/automix/v1/plan` | `from=<songId>&to=<songId>` + auth | Yes | Transition plan for a pair of tracks |
| `POST` | `/automix/v1/plans` | Body: `{"pairs": [["fromId", "toId"], ...]}` (up to 50 pairs) + auth | Yes | Batch transition plans for queue prefetching |
| `GET` | `/automix/v1/analysis/<songId>` | Subsonic auth query items | Yes | Raw analysis JSON for a single song |
| `GET` | `/automix/v1/matches` | `from=<songId>&limit=12` + auth | Yes | Beat-match suggestions for tracks that blend smoothly after `from` |
| `GET` | `/automix/v1/showcase` | `limit=50` + auth | Yes | AutoMix Showcase playlist song IDs (ordered chain of beat-matching songs) |

---

## 3. Plan JSON Schema & Types

Constants:
- `PLAN_VERSION = 3`
- `ANALYSIS_VERSION = 3`

### 3.1 Transition Modes
- `"beatmatch"`: Tempos matched halfway, grids phase-locked to millisecond, bass swapped on downbeat, Deck A faded out, Deck B eased back.
- `"crossfade"`: Phrase-aligned blend without tempo change (used when tempos too far apart, unsteady beats, or tracks not analysed yet).
- `"gapless"`: Consecutive tracks on the same album and disc where audio runs to the boundary (`lastAudible > duration - 0.6` and `firstAudible < 0.4`).

### 3.2 Full Plan Schema

```typescript
export interface AutoMixPlan {
  version: 3
  mode: 'beatmatch' | 'crossfade' | 'gapless'
  reason?: string        // e.g. "124.0→128.0 BPM, 8 bars, A -1.6% B +1.6%" or "continuous album..."
  from?: string          // Song ID of A
  to?: string            // Song ID of B
  final?: boolean        // false while a song is still being analysed (provisional crossfade)
  bars?: number          // Overlap length in bars (e.g. 4, 8, 16)
  a?: AutoMixDeckPlan    // Present for beatmatch and crossfade
  b?: AutoMixDeckPlan    // Present for beatmatch and crossfade
}

export interface AutoMixDeckPlan {
  start: number          // Media time (seconds) on this deck's timeline.
                         // For A: media time when B must start playing.
                         // For B: media time B starts playing from.
  handoff?: number       // Deck A only: media time when app switches current song to B in UI, scrobbler, etc.
  stop?: number          // Deck A only: media time when A is completely silent and is stopped.
  rate?: number          // Playback rate during overlap (e.g. 1.016 = +1.6% time-stretch).
  rateRamp?: [number, number][] // Keyframes: [mediaTimeSeconds, rate].
                                // For A: 16 steps easing A into blend tempo before B starts.
                                // For B: 16 steps easing B back to 1.0 after A stops.
  gain: [number, number][]      // Keyframes: [mediaTimeSeconds, linearGain (0.0 - 1.0)]
  hpf: [number, number][]       // Keyframes: [mediaTimeSeconds, cutoffHz] (RBJ high-pass filter)
  lpf: [number, number][]       // Keyframes: [mediaTimeSeconds, cutoffHz] (RBJ low-pass filter)
}
```

### 3.3 Validity Check (`isMix`)
In `AutoMixPlan.swift:41-45`:
```swift
var isMix: Bool {
    guard mode != .gapless, let a, let b, let stop = a.stop, let handoff = a.handoff else { return false }
    let rates = [a.rate ?? 1, b.rate ?? 1] + (a.rateRamp ?? []).compactMap { $0.last } + (b.rateRamp ?? []).compactMap { $0.last }
    return a.start < handoff && handoff <= stop && b.start >= 0 && rates.allSatisfy { $0 > 0.8 && $0 < 1.25 }
}
```

### 3.4 Track Summary Schema (`AutoMixTrackSummary`)
Returned by `GET /automix/v1/analysis/<songId>` (subset needed by UI):
```typescript
export interface AutoMixTrackSummary {
  duration: number
  bpm?: number
  key?: {
    name: string        // e.g. "C", "F#m"
    camelot: string     // e.g. "8B", "11A"
  }
  bars: Array<{
    t: number           // Media timestamp in seconds
    db: number          // Decibels relative to peak
    novelty?: number
  }>
  refDb?: number        // Loud reference level (dB)
}
```

---

## 4. Server Planner Math & Curves (`planner.py`)

### 4.1 Constants
```python
PLAN_VERSION = 3
MAX_STRETCH = 0.08          # ±8% per deck pitch fader range (±16% total gap between songs)
SAME_TEMPO = 0.0004         # Grids closer than 0.04% don't need stretching
MIN_STEADINESS = 0.25       # Minimum tempo steadiness (live/rubato/ambient songs are skipped)
CROSSFADE_SECONDS = 6.0
HPF_OFF = 20.0              # High-pass filter bypass frequency (Hz)
LPF_OFF = 20000.0           # Low-pass filter bypass frequency (Hz)
```

### 4.2 Equal Power Curve
Quarter-sine interpolation across `steps = 12` points ensuring constant perceived loudness:
```python
def _equal_power(t0: float, t1: float, g0: float, g1: float, steps: int = 12) -> list[list[float]]:
    out = []
    for k in range(steps + 1):
        u = k / steps
        shape = math.sin(u * math.pi / 2) if g1 > g0 else math.cos(u * math.pi / 2)
        lo, hi = min(g0, g1), max(g0, g1)
        g = lo + (hi - lo) * shape
        out.append([round(t0 + (t1 - t0) * u, 4), round(g, 4)])
    return out
```

### 4.3 Beatmatch Algorithm & Formulas
1. **Half/Double-Time Resolution**:
   ```python
   ratio = bpm_b / bpm_a
   per = min((0.5, 1.0, 2.0), key=lambda k: abs(math.log(ratio / k)))
   # Fail if gap exceeds pitch fader range:
   if abs(ratio / per - 1) > 2 * MAX_STRETCH + 0.005:
       return None
   ```
2. **Overlap Bar Count**:
   Default: 8 bars if duration is between 9.0 s and 24.0 s; 16 bars if 8 bars < 9.0 s; 4 bars if > 24.0 s.
   If Camelot distance > 2: `bars = max(4, bars // 2)` (halved to minimize harmonic clash).
3. **Outro Mix-Out Scoring (`_mix_out_candidates`)**:
   ```python
   quiet = ref - energy.get(round(p, 3), ref)   # dB below reference loud level
   score = (1.0 * novelty + (0.5 if phrase == 0 else 0.0) + 0.06 * min(quiet, 12) - 0.09 * tail)
   ```
4. **Grid Snapping (`_snap`)**:
   Fits a linear grid through onset frames via linear regression; rejects fits with jitter standard deviation > 25 ms (`fit[2] > 0.025`).
5. **Tempo Halfway Meeting**:
   ```python
   ratio_ab = (d_end - d) / (e - p)   # B media seconds per A media second
   if abs(ratio_ab - 1) <= SAME_TEMPO:
       rate_a, rate = 1.0, 1.0
   else:
       rate_a, rate = ratio_ab ** -0.5, ratio_ab ** 0.5
   ```
6. **Deck B Start Time Math**:
   ```python
   a_start = p - (d - s_b) * rate_a / rate
   ```
   where `p` is A's mix downbeat, `d` is B's anchor downbeat, and `s_b` is B's audio start.
7. **Loudness Normalization (LUFS)**:
   ```python
   loud = 1.0
   if a.get("lufs") is not None and b.get("lufs") is not None and b["lufs"] > a["lufs"]:
       loud = max(0.5, 10 ** ((a["lufs"] - b["lufs"]) / 20))
   ```
8. **Gain & Filter Keyframes**:
   - `a_gain`: 1.0 until middle downbeat `h`, then `_equal_power(h + beat_a, e, 1.0, 0.0)`.
   - `a_hpf`: `[h - 0.25*beat_a, HPF_OFF]`, `[h, 160.0]`, `[h + 4*beat_a, 260.0]`, `[e, 500.0]`.
   - `b_gain`: Equal power curve from `s_b` to anchor `d` (up to `0.55 * loud`), rising to `0.85 * loud` before `h`, reaching `loud` at `h`, then ramping to 1.0 over 32 beats if `loud < 0.999`.
   - `b_hpf`: `[s_b, 300.0]`, `[b_at(h) - 0.25*beat_b, 300.0]`, `[b_at(h), HPF_OFF]`. (Bass cut on B until handoff `h`, then opened fully).
9. **Tempo Ramping**:
   - `a_ramp`: Over 8 bars ending 2 bars before `a_start`, 16 linear steps from 1.0 to `rate_a`.
   - `b_ramp`: Over 16 beats starting 1 beat after `e`, 16 linear steps from `rate` to 1.0.

---

## 5. Client Prefetching & Storage (`AutoMixClient.swift`)

1. **Storage Location**:
   - Directory: `<appDataDir>/AutoMix/` (e.g. `~/.config/knight-music/automix/`).
   - File key: `${safe(from)}__${safe(to)}.json`.
2. **Cache Policy**:
   - Network first: always queries server if online to get latest planner improvements.
   - Fallback to disk when offline or network fails.
   - On-disk TTL: **7 days** (re-fetched weekly if older than 7 * 86400 s).
   - Only plans with `final == true` and `version == 3` are saved to disk. Provisional plans (`final == false`) are NEVER persisted.
3. **Queue Prefetching (`prefetchUpcomingPlans`)**:
   - Scans up to 21 songs ahead of current queue position (`prefix(21)`).
   - Forms consecutive pairs `(from, to)`.
   - Deduplicates requests with a signature string: `"\($0.from)>\($0.to)"`.
   - Sends up to 50 pairs via `POST /automix/v1/plans`.
   - Decodes response and persists any `final == true` plans into memory and disk.

---

## 6. Client Playback Scheduling & DSP (`PlayerEngine+AutoMix.swift`, `MixTap.swift`)

### 6.1 State Machine
`MixSession.Phase`:
- `.planned`: Plan is attached to the current song. Waiting until `elapsed >= a.start - prepareLead` (16 seconds).
- `.preparing`: Deck B is assigned, item loaded, audio tap attached, seek to `b.start` performed, preroll requested.
- `.ready`: Deck B prerolled and ready to play. Waiting for Deck A to reach its blend tempo and clock scheduling.
- `.scheduled`: Deck B scheduled to start at exact host time corresponding to Deck A's `a.start`.
- `.mixing`: Both decks sounding simultaneously. Waiting for `elapsed >= a.handoff`.

### 6.2 Timing & Clock Synchronization Math
- **Lead Time**: `prepareLead = 16` seconds.
- **Audio Pre-caching Check**:
  - The incoming song MUST be downloaded or cached in `streamCache` before `a.start - 1.0s`.
  - If not local by `a.start - 3.0s`, app prioritizes the download.
  - If still not downloaded by `a.start - 1.0s`, AutoMix cancels and falls back to gapless playback (`cancelMix(reprepare: false)`).
- **Deck B Startup**:
  1. Seek Deck B to `b.start` with zero tolerance (`toleranceBefore: .zero, toleranceAfter: .zero`).
  2. Preroll Deck B at `session.rate`.
  3. Schedule playback at host time:
     ```swift
     let hostClock = CMClockGetHostTimeClock()
     let startOnA = CMTime(seconds: session.a.start, preferredTimescale: 600_000)
     let hostStart = CMSyncConvertTime(startOnA, from: deckATimebase, to: hostClock)
     let now = CMClockGetTime(hostClock)
     guard hostStart.isValid, (hostStart - now).seconds > 0.05 else {
         cancelMix(reprepare: true)
         return
     }
     deckB.setRate(session.rate, time: CMTime(seconds: session.b.start), atHostTime: hostStart)
     ```

### 6.3 Real-Time Audio DSP (`MixTap.swift`)
On iOS, an `MTAudioProcessingTap` processes 32-bit float audio in blocks of 64 frames:
- **Gain**: Linearly interpolated between keyframes across the 64-frame block.
- **Filters**: Two Robert Bristow-Johnson (RBJ) biquad filters (Butterworth Q = 0.7071) per channel:
  - 1 High-Pass Filter (HPF)
  - 1 Low-Pass Filter (LPF)
  - Logarithmic interpolation in octaves for cutoff frequencies:
    $$\text{cutoff}(u) = \exp(\ln(f_0)(1 - u) + \ln(f_1)u)$$
  - Filter coefficients:
    $$\omega = \frac{2\pi f_c}{f_s}, \quad \alpha = \frac{\sin(\omega)}{2 \times 0.7071}, \quad a_0 = 1 + \alpha$$
    $$\text{HPF: } b_0 = \frac{1 + \cos\omega}{2a_0}, \quad b_1 = -\frac{1 + \cos\omega}{a_0}, \quad b_2 = b_0$$
    $$\text{LPF: } b_0 = \frac{1 - \cos\omega}{2a_0}, \quad b_1 = \frac{1 - \cos\omega}{a_0}, \quad b_2 = b_0$$
    $$a_1 = -\frac{2\cos\omega}{a_0}, \quad a_2 = \frac{1 - \alpha}{a_0}$$
- **Desktop (Web Audio) Implementation Target**:
  In Electron/Web Audio, this maps directly to:
  - `AudioContext.currentTime` scheduling.
  - `AudioNode` graph per deck: `AudioBufferSourceNode` or `HTMLAudioElement` with `MediaElementAudioSourceNode` $\to$ `BiquadFilterNode(highpass)` $\to$ `BiquadFilterNode(lowpass)` $\to$ `GainNode` $\to$ `destination`.
  - Gain automation: `gainNode.gain.setValueCurveAtTime(...)` or `linearRampToValueAtTime`.
  - Filter automation: `filterNode.frequency.exponentialRampToValueAtTime(...)`.
  - Time-stretching: `audioElement.playbackRate = rate` (HTML5 audio elements preserve pitch automatically on Chromium via SoundTouch/RubberBand when `preservesPitch = true`).

### 6.4 Handoff & Tail Handling
1. **Handoff (`handOff`)**:
   - Triggered when `currentTime >= a.handoff`.
   - UI current song, now playing metadata, and scrobbler flip to Deck B.
   - Deck A becomes `spareDeck` and is wrapped in a `MixTail`.
2. **MixTail Execution (`tickTail`)**:
   - Deck A continues playing on its old deck until `currentTime >= a.stop`.
   - At `stopAt`, Deck A is paused and cleared.
   - Deck B's `rateRamp` keyframes are applied during the tail at 4 Hz ticks.
   - Tail ends when Deck A has stopped, Deck B finished its rate ramp, and `currentTime >= automationEnd`.
   - Once tail ends, Deck B's rate resets to 1.0, and `autoMixActive = false`.

### 6.5 Interruption Handlers
- **Seek (`seek(to:)`)**:
  - If `mixTail != nil`: call `settleAutoMix(keepIncoming: true)`.
  - If `mixSession != nil` and `phase != .planned || aRampIndex > 0`: cancel mix (`cancelMix(reprepare: false)`), restore Deck A's tempo to 1.0, and re-plan (`prepareNext()`).
- **Next Track (`next()`)**:
  - If mid-blend (`phase == .mixing`): call `settleAutoMix(keepIncoming: true)` (Deck B carries on alone).
  - If `mixSession` is planned/preparing: cancel mix.
  - If `mixTail` active: settle tail immediately.
- **Previous Track (`previous()`)**:
  - Cancel any mix session and settle mix tail immediately.
- **Pause (`pause()`)**:
  - Call `pauseAutoMixDecks()`. If Deck B was scheduled, its pending start is cancelled and phase reverts to `.ready`.
- **Resume (`resume()`)**:
  - If mid-blend or during tail: `resumeAutoMixDecks()` restarts both decks simultaneously on a shared future host clock timestamp (`now + 0.12s`) so they stay locked.
- **Repeat One / Sleep Timer / AirPlay / Radio**:
  - Disabled when Repeat One is active, sleep timer is armed for end-of-song, playing to AirPlay, or playing radio.

---

## 7. User Interface & Text Reference

### 7.1 Queue Card (`AutoMixQueueCard.swift`)
- **Location**: Top of Queue sheet/panel, above upcoming songs.
- **Icon**:
  - `beatmatch`: `metronome.fill`
  - `crossfade`: `waveform.path`
  - `gapless`: `waveform.path`
  - Animated with variable color while `player.isAutoMixing == true`.
- **Title**:
  - If currently mixing: `"Mixing into the next song"`
  - Otherwise:
    - Beatmatch: `"Beat-matched into \(nextSong.title)"`
    - Crossfade: `"Crossfade into \(nextSong.title)"`
    - Gapless: `"Gapless into \(nextSong.title)"`
    - Default: `"AutoMix"`
- **Subtitle**:
  - If beatmatch: parses first token of reason (e.g. `"124.0→128.0 BPM"`).
  - Crossfade fallback: `"Phrase-aligned blend"`
  - Loading: `"Planning the next transition…"`
  - Or engine note (`autoMixNote`).
- **Right Action**: `"Preview"` button with `chevron.right`.

### 7.2 Preview Sheet (`AutoMixPreviewSheet.swift`)
Modal sheet presenting full transition details:
- **Navigation Title**: `"AutoMix"` with top-bar toggle for `autoMixEnabled`.
- **Header**: Mode badge pill (`"Beat-matched blend"`, `"Smooth crossfade"`, `"Gapless"`), side-by-side artwork with role labels (`"NOW"`, `"NEXT"`), song title, artist, and rounded chips for BPM and Camelot key (e.g. `128 BPM`, `8B`).
- **Timeline Card**:
  - Title: `"The transition"`
  - Dual-deck waveform canvas (170 pt height) showing loudness envelopes of Outgoing (accent color) and Incoming (white).
  - Overlap region highlighted in white 6% background.
  - Dashed markers with labels: `"Next in"`, `"Bass swap"` (beatmatch only), `"Now out"`.
  - Smooth animated playhead line with dot indicating current playback position.
  - Legend: Accent dot for Outgoing title, White dot for Incoming title.
- **Stats Grid (2x2)**:
  1. `"Blend starts"`: e.g. `3:45`, detail: `"into \(from.title)"`
  2. `"Overlap"`: e.g. `14.2 s`, detail: e.g. `"8 bars"` or `"phrase-aligned"`
  3. `"Tempo now"`: e.g. `-1.6%`, detail: `"pitch kept"`
  4. `"Tempo next"`: e.g. `+1.6%`, detail: `"eases back after"`
- **Explanation ("How it sounds")**:
  - Beatmatch:
    - Metronome: `"Both songs are nudged to one tempo, so their beats land together. Pitch doesn’t change."`
    - Note: `"The next song starts on the first beat of a new phrase, with its bass held back."`
    - Swap: `"On the middle downbeat the basslines swap, then the current song fades out."`
    - Gauge: `"Afterwards the next song eases back to its own tempo."`
  - Crossfade:
    - Waveform: `"These tempos are too far apart to match beat for beat, so AutoMix crossfades on a phrase."`
    - Filter: `"The current song is softened with a sweeping filter while the next one rises."`
  - Gapless:
    - Line: `"These tracks are meant to run into each other, so they play gapless."`
- **Suggestions ("Blends beat-matched from here")**:
  - Fetched via `GET /automix/v1/matches?from=<currentSongId>&limit=12`.
  - Tapping a suggestion queues it next (`player.enqueue([song], next: true)`).
- **Showcase Button**:
  - `"Play the AutoMix Showcase"`
  - Subtitle: `"A playlist where every song blends beat-matched into the next, kept up to date as your library is analysed."`
- **Bottom Action Bar**:
  - `.ready`: `"Play Transition"` (seeks to `a.start - 12` s via `player.previewAutoMix()`).
  - `.mixing`: `"Mixing…"` (disabled).
  - `.done`: `"Show Next Transition"` / `"Transition Played"`.
  - `.unavailable`: `"Preparing…"`.

### 7.3 Settings & Showcase
- **Settings Toggle** (`PlaybackSettingsView.swift:56-62`):
  - Toggle: `"AutoMix"`
  - Button: `"See How AutoMix Blends the Next Song"`
  - Footer: `"Songs blend into each other like a DJ set: beats are matched and tempos eased together, using an analysis of your library made by the AutoMix service on your server. Continuous albums stay gapless."`
- **Showcase Generator (`AutoMixShowcase.swift`)**:
  - Background loop every 300 s (and on app launch/foreground).
  - Calls `player.autoMixShowcase()`.
  - Upserts server playlist named `"AutoMix Showcase"` with matched IDs.
