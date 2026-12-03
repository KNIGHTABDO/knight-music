// Still layers (plates, cutouts, backgrounds) from AI Studio image models through kapi.
import fs from 'node:fs';
import path from 'node:path';
import { kapiGen, googleAccounts } from './kapi.mjs';

export default {
  name: 'aistudio-image',
  kinds: ['still', 'plate', 'cutout'],
  accounts: () => googleAccounts(),

  async make({ prompt, reference, account, outFile, signal, tall }) {
    const outDir = path.join(path.dirname(outFile), '.kapi');
    const r = await kapiGen({ model: 'gemini-3.1-flash-image', prompt, account, files: reference ? [reference] : [],
      params: { 'Aspect ratio': tall ? '3:4' : '1:1', Resolution: '2K' }, outDir, waitS: 180, signal });
    const img = r.files.find((f) => /\.(png|jpe?g|webp)$/i.test(f)) || r.files[0];
    const file = outFile.replace(/\.[a-z0-9]+$/i, path.extname(img).toLowerCase() || '.png');
    fs.copyFileSync(img, file);
    return { file };
  },
};
