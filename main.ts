// STARFORGE HARVEST — hand-in program (Node 22, standard library only).
//
// What it does: copies this repo's game/ and screenshots/ into the output
// directory and writes output/dossier.json with the vendored make.fun
// dossier builder. The grader runs it twice from an arbitrary working
// directory, so every path below is resolved from this file's own folder,
// never from process.cwd(). Outside the grader, MAKEFUN_OUTPUT_DIR stands
// in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// One hard constraint: the output directory itself is never removed or
// renamed by this program. In the grader it is a root-owned mount point,
// so deleting it fails the whole run; only its contents are ever cleared
// (see emptyOutputDir below).

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDossier,
  DOSSIER_MAX_BYTES,
  DOSSIER_MAX_IMAGES,
  DossierError,
  GAME_PATH_MAX_BYTES,
  INDEX_HTML_MAX_BYTES,
  type DossierCaps,
} from './vendor/makefun-game.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The caps the scorer enforces (mirror of reference/gate.json): at most four
// screenshots, none over 256 KiB; game/ under 993 entries and 48 MiB in
// total, no path inside it over 1000 bytes; dossier text under 160 KiB.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyTree(src: string, dst: string): void {
  mkdirSync(dst, { recursive: true });
  cpSync(src, dst, { recursive: true });
}

function human(n: number): string {
  return n.toLocaleString('en-US');
}

// My own pre-flight walk: list every cap the entry would break, so a local
// run prints all of them at once instead of the builder's first refusal.
function preflight(root: string): string[] {
  const problems: string[] = [];
  const gameDir = join(root, 'game');
  if (!existsSync(gameDir) || !statSync(gameDir).isDirectory()) {
    problems.push('dossier: game/ is missing or not a directory');
  } else {
    let entries = 0;
    let bytes = 0;
    const stack: string[] = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      const dir = rel === '' ? gameDir : join(gameDir, rel);
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = rel === '' ? e.name : `${rel}/${e.name}`;
        if (Buffer.byteLength(p) > GAME_PATH_MAX_BYTES) {
          problems.push(`dossier cap: game/${p} is a path of ${human(Buffer.byteLength(p))} bytes (max ${human(GAME_PATH_MAX_BYTES)})`);
        }
        entries++;
        const st = statSync(join(gameDir, p));
        if (e.isDirectory()) stack.push(p);
        else if (e.isFile()) bytes += st.size;
        else problems.push(`dossier: game/${p} is not a plain file`);
      }
    }
    if (entries > caps.game_max_files) problems.push(`dossier cap: game/ has ${human(entries)} entries (max ${human(caps.game_max_files)})`);
    if (bytes > caps.game_max_bytes) problems.push(`dossier cap: game/ totals ${human(bytes)} bytes (max ${human(caps.game_max_bytes)})`);
    const idx = join(gameDir, 'index.html');
    if (!existsSync(idx)) problems.push('dossier: game/index.html is missing');
    else if (statSync(idx).size > INDEX_HTML_MAX_BYTES) problems.push(`dossier cap: game/index.html is ${human(statSync(idx).size)} bytes (max ${human(INDEX_HTML_MAX_BYTES)})`);
  }

  const shotsDir = join(root, 'screenshots');
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!existsSync(shotsDir) || !statSync(shotsDir).isDirectory()) {
    problems.push('dossier: screenshots/ is missing or not a directory');
  } else {
    const shots = readdirSync(shotsDir).filter((f) => statSync(join(shotsDir, f)).isFile() && !f.startsWith('.')).sort();
    if (shots.length === 0) problems.push('dossier: screenshots/ holds no image');
    if (shots.length > DOSSIER_MAX_IMAGES) problems.push(`dossier cap: screenshots/ has ${shots.length} files (max ${DOSSIER_MAX_IMAGES})`);
    for (const name of shots) {
      const p = join(shotsDir, name);
      const size = statSync(p).size;
      if (size > DOSSIER_MAX_BYTES) problems.push(`dossier cap: screenshots/${name} is ${human(size)} bytes (max ${human(DOSSIER_MAX_BYTES)})`);
      const head = readFileSync(p).subarray(0, 8);
      const isPng = head.equals(pngMagic);
      const isJpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
      if (!isPng && !isJpg) problems.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG`);
    }
  }
  return problems;
}

// Clear out a previous run's leftovers without ever touching the output
// directory itself: on the grader /output is a mount point owned by root,
// so removing or renaming it fails with EACCES. Instead, make sure the
// directory exists, then delete only the entries inside it, one by one.
function emptyOutputDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const child of readdirSync(dir)) {
    rmSync(join(dir, child), { recursive: true, force: true });
  }
}

// Wipe the output first: the grader runs this twice, and a stale screenshot
// or game file from an earlier run must never survive into the new output.
emptyOutputDir(outDir);
copyTree(join(repoRoot, 'game'), join(outDir, 'game'));
if (existsSync(join(repoRoot, 'screenshots'))) {
  copyTree(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'));
}

const found = preflight(outDir);
if (found.length > 0) {
  console.error('main.ts: entry fails pre-flight (' + found.length + ' problem' + (found.length === 1 ? '' : 's') + '):');
  for (const line of found) console.error('  ' + line);
  process.exitCode = 1;
} else {
  try {
    writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, caps));
  } catch (err) {
    if (err instanceof DossierError) {
      console.error('main.ts: no dossier.json written: buildDossier refuses this entry: ' + err.message);
    } else {
      throw err;
    }
    process.exitCode = 1;
  }
}
