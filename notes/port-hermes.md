# Knight AI (Hermes) Specification & Porting Guide

This document specifies the "Knight" AI assistant feature from the native iOS app (`KnightMusic/Core/Hermes/*`, `KnightMusic/UI/Knight/*`) for porting to the Linux desktop app (`desktop/src`).

---

## 1. What is the "Knight" Tab?

"Knight" is an AI music assistant integrated directly into Knight Music. It connects to a remote Hermes Agent server running on the user's private network (typically via Tailscale).

Key capabilities:
- **Conversational Library Management**: Users can ask for any song, album, discography, or playlist.
- **Automated Acquisition & Ingestion**: The agent autonomously searches the web, downloads audio (via `yt-dlp`), fetches official artwork (via iTunes Search API), embeds metadata tags and covers (via `ffmpeg`), and downloads synced lyrics (via `lrclib`).
- **Live Streaming Feedback**: Shows intermediate agent actions in real time ("Downloading audio", "Tagging & embedding cover", "Fetching synced lyrics") using tool execution events.
- **Automatic Library Detection (`ArrivalWatcher`)**: Detects when downloaded tracks are indexed by Navidrome, matches them into the local SQLite library, and renders interactive playable song cards inside the chat bubble.

---

## 2. Settings & Connectivity (`HermesSettings.swift`, `HermesSettingsView.swift`)

### 2.1 Configuration
- **Default Base URL**: `https://desktop-1rsqaqq.tail7d75d9.ts.net:8643`
- **Storage**:
  - `baseURLString`: Saved in user preferences/storage (key: `hermes_base_url`).
  - `apiKey`: Bearer token, saved securely (Keychain on iOS, `safeStorage` or secure config file on Electron desktop).
- **Validation (`isConfigured`)**:
  ```swift
  var isConfigured: Bool {
      !apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && baseURL != nil
  }
  ```

### 2.2 Connectivity & Diagnostic Endpoints

#### `GET /health`
- **No auth required**. Timeout: 15 s.
- Response:
  ```json
  {
    "status": "ok",
    "platform": "linux",
    "version": "0.21.3"
  }
  ```

#### `GET /v1/models`
- **Header**: `Authorization: Bearer <apiKey>`
- Checks token validity. HTTP 401 or 403 indicates invalid credentials. Returns 200–299 on success.

---

## 3. Server Endpoints & Streaming Protocol (`HermesClient.swift`)

Hermes uses a **Durable Runs** architecture. Conversations can run in the background; clients can reconnect or inspect run status at any time.

### 3.1 Start a Run: `POST /v1/runs`
- **Headers**:
  - `Content-Type: application/json`
  - `Authorization: Bearer <apiKey>`
- **Body**:
  ```json
  {
    "model": "hermes-knight",
    "input": "[Knight Music] Add the latest Travis Scott album",
    "session_id": "km-550e8400-e29b-41d4-a716-446655440000"
  }
  ```
  > [!IMPORTANT]
  > Every user prompt MUST be prefixed with `"[Knight Music] "` before submitting to `/v1/runs` if not already present (`HermesClient.swift:125`).

- **Response** (HTTP 200/201):
  ```json
  {
    "run_id": "run-abc123xyz",
    "status": "queued"
  }
  ```

### 3.2 Stream Events: `GET /v1/runs/<runId>/events`
- **Headers**:
  - `Accept: text/event-stream`
  - `Authorization: Bearer <apiKey>`
- **Response**: Server-Sent Events (SSE). Each event is on a `data: <json>` line.
- **Stream Termination**: Line `data: [DONE]`.

#### Event Types:

1. **Text Tokens (`message.delta`)**:
   ```json
   { "event": "message.delta", "delta": "I'm adding " }
   ```
   *(Fallbacks: `json["text"]` if `json["delta"]` is missing).*

2. **Tool Started**:
   Triggered when `eventType` contains `"tool"` or payload has `tool_name` / `tool`:
   ```json
   {
     "event": "tool.started",
     "id": "call-1",
     "tool_name": "bash",
     "args": { "command": "yt-dlp -x --audio-format mp3 ..." }
   }
   ```
   *(If `args` is absent, inspects `arguments` or `preview` string).*

3. **Tool Finished**:
   Triggered when event type or status contains `"finish"`, `"complete"`, `"done"`, or `"end"`:
   ```json
   {
     "event": "tool.completed",
     "id": "call-1",
     "status": "completed"
   }
   ```

4. **Reasoning Available (`reasoning.available`)**:
   Ignored by the client UI.

5. **Run Completed (`run.completed`)**:
   ```json
   {
     "event": "run.completed",
     "output": "Added Utopia by Travis Scott to your library!\n\n```knight-added\n[{\"artist\":\"Travis Scott\",\"title\":\"HYAENA\",\"album\":\"UTOPIA\"}]\n```"
   }
   ```

6. **Errors (`run.failed` or `error`)**:
   ```json
   {
     "event": "run.failed",
     "error": { "message": "Failed to connect to download source" }
   }
   ```

### 3.3 Check Run Status: `GET /v1/runs/<runId>`
- **Headers**: `Authorization: Bearer <apiKey>`
- **Response**:
  ```json
  {
    "status": "completed",
    "completed": true,
    "output": "..."
  }
  ```
- Used for recovery when reopening the app or navigating back to a conversation that was running in the background.

### 3.4 Stop a Run: `POST /v1/runs/<runId>/stop`
- **Headers**: `Authorization: Bearer <apiKey>`
- Cancels execution on the server.

---

## 4. Tool Step Label Mapping (`ToolStepLabel.swift`)

The agent executes various low-level tools (e.g. bash commands, file searches). The client maps these to user-friendly status labels and icons:

| Condition in combined `(name + args + command).lower()` | Display Label | SF Symbol | Desktop Lucide Equivalent |
|---|---|---|---|
| `yt-dlp` | `"Downloading audio"` | `arrow.down.circle` | `Download` |
| `ffmpeg` | `"Tagging & embedding cover"` | `tag` | `Tag` |
| `itunes.apple.com` or `itunes` | `"Fetching cover art"` | `photo` | `Image` |
| `lrclib` | `"Fetching synced lyrics"` | `quote.bubble` | `Quote` |
| `search_files` or `ls` or `find` | `"Checking your library"` | `folder` | `Folder` |
| `skill_view` | `"Reading music skill"` | `book` | `BookOpen` |
| `web_search` or `browser` | `"Searching the web"` | `globe` | `Globe` |
| *Default fallback* | `"Working…"` | `gearshape` | `Settings` / `Loader2` |

---

## 5. The ````knight-added```` Parser (`KnightAddedParser.swift`)

When the agent successfully adds music to the library, it outputs a fenced JSON block at the end of its response:

````markdown
Added Utopia by Travis Scott to your library!

```knight-added
[
  {
    "artist": "Travis Scott",
    "title": "HYAENA",
    "album": "UTOPIA",
    "folder": "Travis Scott/UTOPIA",
    "playlist": "Utopia"
  }
]
```
````

### Parser Rules:
1. Regex: ```` ```knight-added[\s\S]*?``` ````.
2. Selects the **LAST** match in the text (to avoid catching drafts or quoting).
3. Strips the fences ```` ```knight-added ```` and ```` ``` ````, then trims whitespace.
4. Decodes the JSON body as either `[AddedTrack]` or a single `AddedTrack`.
5. Removes the entire match block from the displayed text:
   `cleanedText = rawText.removingSubrange(matchRange).trimmingCharacters(...)`.
6. Generates `AddedTrack.id`: `"${artist}:${title}:${album}"`.

---

## 6. Song Arrival Watcher (`ArrivalWatcher.swift`)

Once an assistant message contains `addedTracks`, the `ArrivalWatcher` begins polling until the songs are indexed by Navidrome and present in the client's local SQLite database.

### 6.1 State & Persistence
- Unfinished watches are persisted in preferences (`"knight_pending_arrival_watches"`) as an array of:
  ```typescript
  interface PendingArrivalWatch {
    conversationId: string
    messageId: string
    tracks: AddedTrack[]
    startedAt: string // ISO 8601
  }
  ```
- Resumed automatically on app launch / window focus if elapsed time < 180 s (3 minutes).

### 6.2 Polling & Ingestion Workflow
1. Sets message import status to `"Importing to library…"`.
2. **Trigger Navidrome Scan**: Calls `startScan(fullScan: false)` via Subsonic API (`/rest/startScan.view`).
3. **Poll Navidrome Scan Status**: Polls `getScanStatus()` (`/rest/getScanStatus.view`) every **2 seconds** until `scanning == false` (max 120 s).
4. **Retry Loop**: Retries every **5 seconds** up to **180 seconds (3 minutes)** total:
   - Triggers full client library sync: `app.refresh(force: true)`.
   - Matches remaining tracks against local SQLite database.
   - If not found in local DB, calls `search3(query: track.title, songCount: 10)` on Navidrome. If found on server, forces another local sync and re-queries DB.
   - When a song matches:
     - Appends song ID to `message.matchedSongIds`.
     - Displays toast: `"Added \(song.title) to your library"`.
     - Prefetches artwork.
     - Removes track from `remainingTracks`.
5. **Completion or Timeout**:
   - If all tracks matched: sets status to `null` and clears pending watch.
   - If timed out after 3 minutes with missing tracks: sets status to `"Not found yet"`.

### 6.3 Fuzzy Normalization & Matching Rules
In `ArrivalWatcher.swift:43-145`:
- **String Normalization (`normalize`)**:
  - Lowercase and diacritic-insensitive fold (`é` $\to$ `e`).
  - Remove bracketed content: `\[[^\]]*\]` (e.g. `[Remastered]`, `[Deluxe]`).
  - Remove parenthetical content: `\([^\)]*\)` (e.g. `(feat. Drake)`).
  - Remove explicit feature tags: `\b(?:feat|ft|featuring)\b\.?[^,;]*`.
  - Strip all quotes and apostrophes: `'`, `"`, `’`, `‘`, `“`, `”`, ``` ` ```.
  - Replace remaining non-alphanumeric characters with spaces.
  - Collapse multi-spaces to single space and trim.
- **Artist Token Extraction (`extractArtistTokens`)**:
  - Splits artists by separators: `[,;/&+]` and words `feat`, `ft`, `featuring`, `vs`, `with`, `and`.
  - Normalizes each token.
- **Match Predicate (`matches(track, song)`)**:
  1. Title match: `normalized(track.title) == normalized(song.title)` OR one contains the other.
  2. Artist overlap: At least one artist token in `track.artist` matches an artist token in `song.artist` (either exact or substring if length $\ge 3$).

---

## 7. Conversation Storage (`KnightConversationStore.swift`)

Conversations are stored as pretty-printed JSON files in `<applicationSupportDirectory>/Knight/` (e.g. `~/.config/knight-music/Knight/<id>.json`).

### 7.1 Schema

```typescript
export type MessageRole = 'user' | 'assistant'

export interface ToolStep {
  id: string
  name: string
  argumentsJSON: string
  label: string
  systemImage: string
  isRunning: boolean
}

export interface AddedTrack {
  id: string          // "${artist}:${title}:${album}"
  artist: string
  title: string
  album: string
  folder?: string
  playlist?: string
}

export interface KnightMessage {
  id: string          // UUID
  role: MessageRole
  text: string        // Cleaned text (knight-added stripped)
  toolSteps: ToolStep[]
  addedTracks: AddedTrack[]
  matchedSongIds: string[] // Subsonic song IDs found by ArrivalWatcher
  date: string        // ISO 8601
  runId?: string      // Server run ID
  status?: 'running' | 'completed' | 'stopped' | 'failed'
}

export interface KnightConversation {
  id: string          // "km-<uuid>"
  title: string       // Initially first 40 chars of user's first prompt
  updatedAt: string   // ISO 8601
  messages: KnightMessage[]
}
```

### 7.2 Store Operations
- `conversations`: Observable list sorted by `updatedAt DESC`.
- `loadAll()`: Reads all `.json` files in `Knight/` directory.
- `save(conversation)`: Updates memory list and writes atomic JSON to `<id>.json`.
- `rename(conversationId, title)`: Renames conversation and persists.
- `delete(conversationId)`: Removes file and memory entry.
- `delete(conversationIds)`: Batch delete (used in multi-select edit mode).
- `deleteAll()`: Clears all conversations.
- `deleteMessage(conversationId, messageId)`: Removes specific message.

---

## 8. Speech Dictation (`SpeechDictationManager.swift`)

- **iOS Implementation**: Uses `SFSpeechRecognizer` and `AVAudioEngine`.
- **Music Playback Interaction**:
  - If music is playing when dictation starts, music is **paused** (`player.pause()`).
  - When dictation stops (or completes), music playback is **resumed** (`player.resume()`).
  - Audio session switches category to `.playAndRecord` during dictation and restores `.playback` when finished.
- **Desktop (Linux/Electron) Recommendation**:
  - Web Speech API (`window.webkitSpeechRecognition` supported in Chromium/Electron).
  - Alternatively: Record audio chunk via `navigator.mediaDevices.getUserMedia` and send to a transcription endpoint (e.g. Whisper server or Hermes agent endpoint).

---

## 9. User Interface Screens & Text Reference

### 9.1 Root Conversation List (`KnightView.swift`)

1. **Unconfigured State (`!isConfigured`)**:
   - Title: `"Ask Knight"`
   - Icon: `sparkles`
   - Description: `"Ask for any song, album or playlist — Knight adds it to your library."`
   - Action Button: `"Connect Hermes"` $\to$ opens `HermesSettingsView`.
2. **Empty State with Suggestions (`conversations.isEmpty`)**:
   - Icon: Large `sparkles` (48 pt)
   - Title: `"Ask Knight"`
   - Subtitle: `"Ask for any song, album or playlist — Knight adds it to your library."`
   - 4 Suggestion Chips (tap creates new chat with prefilled draft):
     1. `"Add the latest Travis Scott album"`
     2. `"Make me a chill rai playlist"`
     3. `"Add Blinding Lights by The Weeknd"`
     4. `"What did I add this week?"`
3. **Conversations List**:
   - Each row: Title (bold, line limit 1), Relative time (e.g. `"2 hours ago"`, `"Yesterday"`), Snippet of last message (secondary text, line limit 2).
   - Context Menu & Swipe Actions:
     - Leading swipe / Context: `"Rename…"` (`pencil`)
     - Trailing swipe / Context: `"Delete"` (`trash`, destructive)
   - Toolbar:
     - Top-right edit button (`EditButton()`) for multi-selection with `"Delete (N)"`.
     - Ellipsis menu: `"Clear All Chats"` with confirmation dialog `"Are you sure you want to delete all chats? This action cannot be undone."`
     - New chat button: `square.and.pencil`.
4. **Draft Routing (`ui.knightDraft`)**:
   - Calling `ui.askKnight("search query")` from other screens (Home toolbar, search empty state) navigates directly to a new Knight chat with the draft preloaded.

### 9.2 Chat View (`KnightChatView.swift`)

1. **User Message Bubble**:
   - Right-aligned accent bubble, white text.
   - Context Menu: `"Copy"`, `"Edit & Resend"`, `"Delete Message"`.
2. **Assistant Message Row**:
   - Left-aligned Markdown rendering (`inlineOnlyPreservingWhitespace`).
   - Context Menu: `"Copy"`, `"Delete Message"`.
   - **Tool Steps List**:
     - Capsule pills showing:
       - Mini spinner (if `isRunning`) or Green checkmark (if finished).
       - SF symbol/icon + friendly label (e.g. `"Downloading audio"`, `"Tagging & embedding cover"`).
   - **Added Tracks Shelf**:
     - Status header: `"Importing to library…"` (with spinner) or `"Still scanning…"` (with clock icon).
     - Horizontal scrolling track cards:
       - Matched card: 64x64 cover art, title, artist, `"Play"` button, `"Play Next"` button.
       - Placeholder card (before match): Blank artwork, title, artist.
       - If timed out: `"Not found yet"` label with `"Check again"` button (`arrow.clockwise`), which restarts `ArrivalWatcher`.
3. **Live Streaming Active State**:
   - Shimmering 3-dot typing indicator before first token.
   - Real-time text appending.
   - Active running tool step pills.
4. **Composer Bar**:
   - Dictation mic button: Flashes accent color when recording.
   - Text input: Multiline auto-expanding field (1–5 lines), prompt: `"Ask Knight…"`.
   - Send / Stop button:
     - While streaming: `stop.circle.fill` (calls `hermes.stopStreaming()`, server `stopRun`, and writes `*(Stopped)*`).
     - While idle: `arrow.up.circle.fill` (enabled only when input has non-whitespace).
5. **Chat Toolbar & Menu**:
   - Navigation title: Conversation title (inline).
   - Ellipsis Menu: `"Rename Chat…"`, `"New Chat"`, `"Delete Chat"`.

### 9.3 Settings View (`HermesSettingsView.swift`)

- Navigation title: `"Knight AI"`
- **Connection Section**:
  - `"Server URL"`: TextField (`https://...`, autocorrect off, lowercase).
  - `"API Key"`: SecureField (`Bearer token`).
  - Button: `"Reset to Default URL"`.
  - Footer: `"For security, Hermes agent should run on your private Tailscale network. Your API key is stored securely in the device Keychain."`
- **Diagnostics Section**:
  - Button: `"Test Connection"` (shows spinner while testing).
  - Success result: Green checkmark `"Connected · hermes-agent <version>"`.
  - Error result: Red triangle with error description.
