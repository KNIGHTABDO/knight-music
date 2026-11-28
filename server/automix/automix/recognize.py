"""Identifies a short audio clip through Shazam's public web endpoint (shazamio).

Apple's ShazamKit only answers App IDs with its App Service enabled, which a free-account SideStore install can't have,
so the app uploads a clip here instead. This API is unofficial: failures must surface as errors, never as "no match".
"""
import asyncio
import concurrent.futures
import threading
import time

MAX_CLIP_BYTES = 2 << 20  # 12 s of 16 kHz mono PCM is about 400 KB.
TIMEOUT_SECONDS = 20


class RecognitionFailed(Exception):
    pass


def _apple_music_url(track: dict) -> str | None:
    for provider in [track.get("hub") or {}, *((track.get("hub") or {}).get("options") or [])]:
        for action in provider.get("actions") or []:
            uri = action.get("uri") or ""
            if uri.startswith("https://music.apple.com") or uri.startswith("https://itunes.apple.com"):
                return uri
    return None


def _album(track: dict) -> str | None:
    for section in track.get("sections") or []:
        if section.get("type") == "SONG":
            for item in section.get("metadata") or []:
                if item.get("title") == "Album":
                    return item.get("text")
    return None


def summarize(reply: dict) -> dict:
    track = reply.get("track")
    if not track or not track.get("title"):
        return {"match": False}
    images = track.get("images") or {}
    return {
        "match": True,
        "id": str(track.get("key") or ""),
        "title": track["title"],
        "artist": track.get("subtitle") or "",
        "album": _album(track),
        "artworkURL": images.get("coverarthq") or images.get("coverart"),
        "appleMusicURL": _apple_music_url(track),
        "isrc": track.get("isrc"),
    }


class RecognitionRuntime:
    def __init__(self):
        self.loop = asyncio.new_event_loop()
        self.client = None
        threading.Thread(target=self.loop.run_forever, name="recognition", daemon=True).start()

    async def identify(self, clip: bytes, deadline: float) -> dict:
        if self.client is None:
            from shazamio import Shazam

            self.client = Shazam()
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("recognition deadline elapsed")
        return await asyncio.wait_for(self.client.recognize(clip), remaining)


_runtime = None
_runtime_lock = threading.Lock()


def recognize(clip: bytes, deadline: float | None = None) -> dict:
    """Wait on the shared Shazam event loop from a request handler thread."""
    global _runtime
    if deadline is None:
        deadline = time.monotonic() + TIMEOUT_SECONDS
    with _runtime_lock:
        if _runtime is None:
            _runtime = RecognitionRuntime()
        runtime = _runtime

    future = asyncio.run_coroutine_threadsafe(runtime.identify(clip, deadline), runtime.loop)
    try:
        return summarize(future.result(timeout=max(0, deadline - time.monotonic())))
    except concurrent.futures.TimeoutError as error:
        future.cancel()
        raise RecognitionFailed("Recognition timed out. Try again.") from error
    except ImportError as error:
        raise RecognitionFailed("shazamio is not installed on the server") from error
    except Exception as error:
        raise RecognitionFailed(f"{type(error).__name__}: {error}") from error
