// H.264 for AVPlayer: yuv420p, high profile, +faststart (the moov atom first, so playback starts at once).
import { ffmpegPipe } from '../media.mjs';

export function encoder(outFile, fps) {
  return ffmpegPipe(['-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
    '-movflags', '+faststart', '-an', outFile]);
}

/** Writes one frame into the encoder, waiting when its input is full. */
export function write(enc, buf) {
  return enc.stdin.write(buf) ? Promise.resolve() : new Promise((r) => enc.stdin.once('drain', r));
}
