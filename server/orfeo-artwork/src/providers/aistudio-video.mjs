// AI Studio Omni video through kapi. Free with the Google accounts; image-to-video when we pass a reference.
import fs from 'node:fs';
import path from 'node:path';
import { kapiGen, googleAccounts } from './kapi.mjs';

export default {
  name: 'aistudio-video',
  kinds: ['video'],
  accounts: () => googleAccounts(),

  async make({ prompt, reference, account, outFile, signal, tall }) {
    // Param keys are the control labels kapi reports in `kapi describe gemini-omni-1.2-flash`.
    const params = { 'Aspect ratio': tall ? '9:16' : 'Auto', 'Video duration in seconds': 10, 'Video Resolution': '720p',
      'Video Task': reference ? 'Image to Video' : 'Text to Video' };
    const outDir = path.join(path.dirname(outFile), '.kapi');
    const r = await kapiGen({ model: 'gemini-omni-1.2-flash', prompt, account, files: reference ? [reference] : [],
      params, outDir, waitS: 300, signal });
    const video = r.files.find((f) => /\.(mp4|webm|mov)$/i.test(f)) || r.files[0];
    fs.copyFileSync(video, outFile);
    return { file: outFile };
  },
};
