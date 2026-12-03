// Point every path at a throwaway folder before any module reads config.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orfeo-artwork-test-'));
process.env.ORFEO_ARTWORK_CONFIG_DIR = path.join(dir, 'config');
process.env.ORFEO_ARTWORK_DATA_DIR = path.join(dir, 'data');
process.env.ORFEO_ARTWORK_OUTPUT_DIR = path.join(dir, 'out');
export const TMP = dir;
