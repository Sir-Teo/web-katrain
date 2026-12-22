import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { build } from 'esbuild';

/**
 * Fetch the larger model tiers, halve them, and write them where the site
 * serves them.
 *
 *   node scripts/fetch-model-tiers.mjs dist          # what the deploy runs
 *   node scripts/fetch-model-tiers.mjs public         # for `npm run dev`
 *   MODEL_TIERS=balanced node scripts/...             # skip the 98 MB one
 *
 * The networks are not in the repository: the strong one is 98 MB, past what
 * git hosting takes, and all are someone else's release. Their sources are
 * pinned by SHA-256 in src/engine/katago/modelTiers.ts, so a changed upstream
 * file fails the build instead of shipping. Downloads are kept in
 * node_modules/.cache/web-katrain-models, which the deploy workflow caches.
 *
 * Output, under the given root:
 *   models/<model>.<sha12>.half.bin.gz   content-addressed, see modelTierPath
 *   models/NETWORK-LICENSES.txt          the notice the kata1 license requires
 *   model-tiers.json                     what the app reads
 */

const root = path.resolve(import.meta.dirname, '..');
const outRoot = path.resolve(process.argv[2] ?? path.join(root, 'public'));
const cacheDir = path.join(root, 'node_modules', '.cache', 'web-katrain-models');
const wanted = process.env.MODEL_TIERS?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;

/** The app's own converter and tier list, bundled for Node from the TypeScript. */
async function loadAppModules() {
  const result = await build({
    stdin: {
      contents: [
        "export { convertKataGoModelToHalf } from './src/engine/katago/modelHalf.ts';",
        "export { MODEL_TIERS, MODEL_TIERS_MANIFEST_PATH, modelTierPath } from './src/engine/katago/modelTiers.ts';",
      ].join('\n'),
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'error',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function cachedSource(source) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = path.join(cacheDir, path.basename(new URL(source.url).pathname));
  if (fs.existsSync(file) && (await sha256File(file)) === source.sha256) return file;
  console.log(`Downloading ${source.url} (${(source.bytes / 1e6).toFixed(1)} MB)`);
  const partial = `${file}.partial`;
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(source.url);
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(partial));
      const actual = await sha256File(partial);
      if (actual !== source.sha256) {
        fs.rmSync(partial, { force: true });
        // Not retried: a different file is not a network error.
        throw Object.assign(new Error(`${source.url} has SHA-256 ${actual}, expected ${source.sha256}`), { fatal: true });
      }
      fs.renameSync(partial, file);
      return file;
    } catch (error) {
      if (error.fatal) throw error;
      lastError = error;
      console.warn(`Attempt ${attempt} failed: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
  throw lastError;
}

const LICENSE_NOTICE = `Neural networks served with this app
====================================

models/*.half.bin.gz are KataGo networks with their large weight arrays
rewritten in half precision by this app's build (src/engine/katago/modelHalf.ts).
Everything else in each file is unchanged, except that the transformer network
is given its full name in place of its architecture's.

g170-b10c128-s1141046784-d204142634 (released as g170e-b10c128-s1141046784-d204142634)
  From the "g170" run, https://katagoarchive.org/g170/neuralnets/
  Released under CC0 (effectively public domain).

kata1-b18c384nbt-s9996604416-d4316597426
kata1-tf2-b10c384-s2941M-d5872M
  From the "kata1" run, https://katagotraining.org/networks/
  Licensed under the KataGo Neural Network License,
  https://katagotraining.org/network_license/ :

  Copyright 2026 David J Wu ("lightvector").

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of the neural net files or training weight files (the "Software"), to deal in
  the Software without restriction, including without limitation the rights to
  use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
  of the Software, and to permit persons to whom the Software is furnished to
  do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in
  all copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.

g170-b6c96-s175395328-d26788732 (models/katago-small.bin.gz) is unmodified,
from the KataGo repository's test models.
`;

async function main() {
  const { convertKataGoModelToHalf, MODEL_TIERS, MODEL_TIERS_MANIFEST_PATH, modelTierPath } = await loadAppModules();
  const modelsDir = path.join(outRoot, 'models');
  fs.mkdirSync(modelsDir, { recursive: true });

  const entries = [];
  for (const tier of MODEL_TIERS) {
    if (!tier.source || (wanted && !wanted.includes(tier.id))) continue;
    const started = Date.now();
    const source = await cachedSource(tier.source);
    const raw = new Uint8Array(zlib.gunzipSync(fs.readFileSync(source)));
    const { nameInFile } = tier.source;
    const converted = convertKataGoModelToHalf(raw, nameInFile && tier.modelName);
    if (converted.modelName !== (nameInFile ?? tier.modelName)) {
      throw new Error(`${source} is ${converted.modelName}, expected ${nameInFile ?? tier.modelName}`);
    }
    const gz = zlib.gzipSync(converted.data, { level: 9 });
    const digest = sha256(gz);
    const relative = modelTierPath(tier, digest);
    fs.writeFileSync(path.join(outRoot, relative), gz);
    entries.push({
      id: tier.id,
      path: relative,
      bytes: gz.length,
      sha256: digest,
      rawBytes: converted.data.length,
      rawSha256: sha256(converted.data),
    });
    console.log(
      `${tier.label}: ${relative} ${(gz.length / 1e6).toFixed(1)} MB ` +
      `(from ${(tier.source.bytes / 1e6).toFixed(1)} MB; ${converted.halvedArrays} arrays halved, ` +
      `${converted.keptArrays} kept) in ${((Date.now() - started) / 1000).toFixed(1)} s`,
    );
  }

  fs.writeFileSync(path.join(modelsDir, 'NETWORK-LICENSES.txt'), LICENSE_NOTICE);
  fs.writeFileSync(path.join(outRoot, MODEL_TIERS_MANIFEST_PATH), `${JSON.stringify({ version: 1, tiers: entries }, null, 2)}\n`);
  console.log(`Wrote ${path.relative(root, path.join(outRoot, MODEL_TIERS_MANIFEST_PATH))} with ${entries.length} tier(s).`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
