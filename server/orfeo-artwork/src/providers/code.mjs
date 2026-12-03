// The rung that always works: no network, no account. The layer becomes a description the renderer's scene
// runtime draws itself (shader light, particles, parallax of the cover). Nothing to fetch, so it never fails.
import fs from 'node:fs';
import path from 'node:path';

export default {
  name: 'code',
  kinds: ['video', 'still', 'plate', 'cutout', 'shader', 'code'],
  accounts: () => [null],

  async make({ layer, outFile }) {
    const file = outFile.replace(/\.[a-z0-9]+$/i, '.code.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // kind 'code' = Knight's own drawing function (checked by the planner); other kinds fall back to a built-in.
    const effect = layer.kind === 'code' ? 'custom' : layer.kind === 'shader' ? layer.effect || 'lightSweep' : 'coverParallax';
    const out = { kind: 'code', effect, params: layer.params || {}, from: layer.kind };
    if (layer.kind === 'code') out.code = layer.code;
    fs.writeFileSync(file, JSON.stringify(out, null, 2));
    return { file };
  },
};
