// The rung that always works: no network, no account. The layer becomes a description the renderer's scene
// runtime draws itself (shader light, particles, parallax of the cover). Nothing to fetch, so it never fails.
import fs from 'node:fs';
import path from 'node:path';

export default {
  name: 'code',
  kinds: ['video', 'still', 'plate', 'cutout', 'shader'],
  accounts: () => [null],

  async make({ layer, outFile }) {
    const file = outFile.replace(/\.[a-z0-9]+$/i, '.code.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const effect = layer.kind === 'shader' ? layer.effect || 'lightSweep' : 'coverParallax';
    fs.writeFileSync(file, JSON.stringify({ kind: 'code', effect, params: layer.params || {}, from: layer.kind }, null, 2));
    return { file };
  },
};
