// Stamps the app version shown on the main menu and in Settings. Run before every push to main:
//   node tools/stamp.mjs          bumps the patch number (1.0.3 → 1.0.4) and sets the update time to now
//   node tools/stamp.mjs minor    bumps the minor number (1.0.3 → 1.1.0)
// Writes version.json (fetched live by the app to spot an out-of-date copy) and src/version.js (built into the app).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const file = new URL('version.json', root);
const cur = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { version: '0.9.9' };
let [a, b, c] = cur.version.split('.').map(Number);
if (process.argv[2] === 'minor') { b++; c = 0; } else if (process.argv[2] === 'major') { a++; b = 0; c = 0; } else c++;
const next = { version: `${a}.${b}.${c}`, updated: new Date().toISOString() };
writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
writeFileSync(new URL('src/version.js', root), `// Written by tools/stamp.mjs; do not edit by hand.\nexport const APP_VERSION = '${next.version}';\nexport const UPDATED = '${next.updated}';\n`);
console.log(`version ${next.version}, updated ${next.updated}`);
