// Executes the actual associated Streamora VlcVideo module; plugin is a deterministic stub.
// This is JS lifecycle verification, not WKWebView/Capacitor/iOS execution.
import { VlcVideo } from '../../../streamora/js/player/vlc.js';
import { writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
let release;
const gate = new Promise(resolve => { release = resolve; });
const calls = [];
const plugin = {
  async addListener(name) {
    calls.push(`listen:${name}`);
    if (name === 'engine') await gate;
    return { async remove() { calls.push(`remove:${name}`); } };
  },
  async engineOpen() { calls.push('engineOpen'); },
  async engineClose() { calls.push('engineClose'); }
};
const video = new VlcVideo(plugin);
const opening = video.open('https://fixture.invalid/movie.mkv');
video.close();
release();
await opening;
const source = await readFile(new URL('../../../streamora/js/player/vlc.js', import.meta.url));
const result = {
  scope: 'Actual local Streamora VlcVideo.open/close with a gated plugin listener. No native/iOS execution.',
  sourceSha256: createHash('sha256').update(source).digest('hex'),
  closed: video.closed, opened: video.opened, calls,
  openedAfterClosed: calls.indexOf('engineOpen') > calls.indexOf('engineClose')
};
await writeFile(new URL('./duet-web-disposal-results.json', import.meta.url), JSON.stringify(result, null, 2)+'\n');
console.log(JSON.stringify(result,null,2));
