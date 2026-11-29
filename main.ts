// Wreck Yard — MakeFUN physics sandbox entry (best-physics-sandbox-game-20261129-0300).
// Node 22, standard library only. Copies app/ and screenshots/ from beside this
// file to MAKEFUN_OUTPUT_DIR (fallback /output) and writes /output/dossier.json
// with the vendored make.fun library. The game itself is plain static files a
// browser opens at app/index.html (Matter.js from app/vendor, no build step,
// nothing loads over the network). Game features: build/destroy tools, rope and
// pin tools, catapult, wind, 3 scored challenges, and 4 loadable scenes
// (Yard, Castle, Seesaw, Domino Run). Note: this script only creates the output
// directory and copies into it — it never deletes the output directory itself,
// so a grader-mounted /output stays intact.
//
// Run it:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Serve it: node -e "require('node:http').createServer((q,s)=>{require('node:fs').readFile('app'+(q.url==='/'?'/index.html':q.url),(e,d)=>{if(e){s.writeHead(404);s.end()}else{s.end(d)}})}).listen(8080)" — or just open app/index.html.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-frontend.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'app'), join(out, 'app'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the bytes; the others refuse an entry the
// scorer would refuse (more than 4 screenshots or one over 256 KiB; more than 993 files and directories in app/ or
// 16 MiB of app files: app/ counts beside /output's own 1000-entry cap, its screenshots/ and dossier.json).
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: 163840, screenshots: { max: 4, max_bytes: 262144 }, app_max_files: 993, app_max_bytes: 16777216 }),
);
