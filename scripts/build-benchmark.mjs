/**
 * Adds the device benchmark page to a build: <root>/benchmark/.
 *
 *   npm run build && node scripts/build-benchmark.mjs dist
 *
 * It is built apart from the app because it ships ONNX Runtime (29 MB), which
 * the app does not use, and because the app's build names and precaches every
 * engine chunk it finds.
 */
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const outRoot = path.resolve(process.argv[2] ?? path.join(root, 'dist'));
const index = fs.readFileSync(path.join(outRoot, 'index.html'), 'utf8');
const base = /content="([^"]*\/)assets\/katago-worker-/.exec(index)?.[1];
if (!base) throw new Error(`${outRoot} holds no build of the app.`);
const version = JSON.parse(fs.readFileSync(path.join(outRoot, 'version.json'), 'utf8'));

const out = path.join(outRoot, 'benchmark');
fs.rmSync(out, { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: {
    page: 'src/benchmark/page.ts',
    gpu: 'src/benchmark/gpuWorker.ts',
    native: 'src/engine/katago/embeddedWorker.ts',
    gpuBridgeWorker: 'src/engine/katago/gpuBridgeWorker.ts',
  },
  plugins: [{
    // Vite resolves a worker's address when it builds the app; esbuild leaves it as written.
    name: 'worker-address',
    setup: (b) => b.onLoad({ filter: /embeddedWorker\.ts$/ }, ({ path: file }) => {
      const source = fs.readFileSync(file, 'utf8');
      if (!source.includes("'./gpuBridgeWorker.ts'")) throw new Error('embeddedWorker.ts no longer starts ./gpuBridgeWorker.ts');
      return { contents: source.replace("'./gpuBridgeWorker.ts'", "'./gpuBridgeWorker.js'"), loader: 'ts' };
    }),
  }],
  bundle: true,
  minify: true,
  splitting: true,
  format: 'esm',
  target: 'es2022',
  // ONNX Runtime then loads its WASM from beside the page, not from the bundle.
  conditions: ['onnxruntime-web-use-extern-wasm'],
  define: {
    'import.meta.env.BASE_URL': JSON.stringify(base),
    __APP_VERSION__: JSON.stringify(version.version ?? ''),
    __APP_COMMIT__: JSON.stringify(version.gitHash ?? ''),
    __APP_COMMIT_DATE__: JSON.stringify(version.commitDate ?? ''),
  },
  outdir: out,
  logLevel: 'warning',
});
fs.copyFileSync(path.join(root, 'src/benchmark/index.html'), path.join(out, 'index.html'));
for (const extension of ['mjs', 'wasm']) {
  const file = `ort-wasm-simd-threaded.asyncify.${extension}`;
  fs.copyFileSync(path.join(root, 'node_modules/onnxruntime-web/dist', file), path.join(out, file));
}
console.log(`Benchmark page: ${path.relative(root, out)}`);
