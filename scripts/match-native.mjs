// Paired CPU smoke matches. Use the same build, weights and time cap for
// both players. A few small-board games cannot establish Elo equivalence.
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const model = 'public/models/katago-small.bin.gz';
if (process.argv[2] === '--worker') {
  const { default: factory } = await import('../public/native/katago.mjs');
  const module = await factory({
    arguments: ['gtp', '-config', '/gtp.cfg', '-model', '/model.bin.gz'],
    preRun: [m => {
      m.FS.writeFile('/gtp.cfg', fs.readFileSync(process.argv[3]));
      m.FS.writeFile('/model.bin.gz', fs.readFileSync(model));
    }],
    print: line => console.log(line), printErr: line => console.error(line),
  });
  for await (const line of createInterface({input: process.stdin})) {
    module.ccall('katago_input', null, ['string'], [line]);
  }
  module._katago_input(0);
} else {
  const binary = process.env.KATAGO_BINARY || 'katago';
  const seconds = Number(process.argv[2] ?? 0.2);
  assert.ok(Number.isFinite(seconds) && seconds > 0);
  const bundle = await build({entryPoints:['src/engine/katago/embeddedConfig.ts'],write:false,
    format:'esm',bundle:true,define:{'import.meta.env.BASE_URL':'"/"'}});
  const { EMBEDDED_REVISION, nativeConfigFile } = await import('data:text/javascript;base64,' +
    Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  assert.ok(execFileSync(binary, ['version'], {encoding:'utf8'}).includes(EMBEDDED_REVISION));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katago-match-'));
  const config = path.join(dir, 'gtp.cfg');
  const options = { mode:'parallel', threads:1, randomize:false, overrides:'allowResignation = false' };
  fs.writeFileSync(config, nativeConfigFile(options, 'gtp'));
  const children = [];
  function connect(exe, args) {
    const child = spawn(exe, args, {stdio:['pipe','pipe','inherit']});
    children.push(child);
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
    let id = 0;
    return async command => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 30000 + seconds * 1000);
      try {
        child.stdin.write(++id + ' ' + command + '\n');
        for (;;) {
          const {done, value} = await lines.next();
          assert.ok(!done, 'GTP disconnected during ' + command);
          if (!value) continue;
          const [prefix, ...reply] = value.split(' ');
          assert.equal(prefix, '=' + id, command + ' returned ' + value);
          return reply.join(' ').trim();
        }
      } finally { clearTimeout(timer); }
    };
  }
  try {
    const desktop = connect(binary, ['gtp','-model',model,'-config',config]);
    const wasm = connect(process.execPath, [import.meta.filename,'--worker',config]);
    const both = command => Promise.all([desktop(command), wasm(command)]);
    const scores = {desktop:0, wasm:0, draws:0};
    const openings = [['C3','G7'],['E5','G3'],['D4','F6'],['G4','C6']];
    for (const opening of openings) for (const black of ['desktop','wasm']) {
      const players = black === 'desktop' ? [desktop,wasm] : [wasm,desktop];
      for (const command of ['boardsize 9','clear_board','kata-set-rules tromp-taylor','komi 7.5',
        'kata-set-params ' + JSON.stringify({maxVisits:1000000,maxTime:seconds}),
        'play B ' + opening[0], 'play W ' + opening[1]]) await both(command);
      const moves = [...opening];
      const elapsedMs = [];
      for (let ply = 0; ply < 324; ply++) {
        const color = ply % 2 ? 'W' : 'B';
        const start = performance.now();
        const move = await players[ply % 2]('genmove ' + color);
        elapsedMs.push(Math.round(performance.now() - start));
        await players[1 - ply % 2]('play ' + color + ' ' + move);
        moves.push(move);
        if (moves.slice(-2).every(m => m.toLowerCase() === 'pass')) break;
      }
      assert.ok(moves.slice(-2).every(m => m.toLowerCase() === 'pass'), 'Unfinished game');
      const [score, other] = await both('final_score');
      assert.equal(score, other);
      assert.match(score, /^(?:[BW]\+[0-9.]+|0)$/);
      const winner = score === '0' ? 'draws' : score.startsWith('B') ? black : black === 'desktop' ? 'wasm' : 'desktop';
      scores[winner]++;
      console.log(JSON.stringify({black,opening,seconds,moves,elapsedMs,score,winner}));
    }
    console.log(JSON.stringify({scores,revision:EMBEDDED_REVISION,model,seconds}));
  } finally {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      const closed = once(child,'close');
      child.kill();
      await closed;
    }));
    fs.rmSync(dir, {recursive:true,force:true});
  }
}
