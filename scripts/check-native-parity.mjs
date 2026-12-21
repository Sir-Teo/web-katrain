// Compare the checked-in WASM module against an independent desktop Eigen
// build. Read and render the app's actual config with no copied search defaults.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { build } from 'esbuild';

// --relaxed checks the module browsers with relaxed SIMD run. Its multiply-adds
// round once instead of twice, so it is held to the same tolerances, not bits.
const wasm = process.env.KATAGO_WASM ?? (process.argv.includes('--relaxed') ? 'katago-relaxed.wasm' : 'katago.wasm');
const wasmPath = path.join(import.meta.dirname, '../public/native', wasm);
const command = process.argv[2];
if (command === 'analysis' || command === 'gtp') {
  const { default: factory } = await import('../public/native/katago.mjs');
  const engine = await factory({
    locateFile: () => wasmPath,
    arguments: [command, '-config', '/config.cfg', '-model', '/model.bin.gz',
      ...(process.argv[5] ? ['-human-model','/human.bin.gz'] : [])],
    preRun: [m => {
      m.FS.writeFile('/config.cfg', fs.readFileSync(process.argv[3]));
      m.FS.writeFile('/model.bin.gz', fs.readFileSync(process.argv[4]));
      if (process.argv[5]) m.FS.writeFile('/human.bin.gz', fs.readFileSync(process.argv[5]));
    }],
    print: s => console.log(s), printErr: s => console.error(s),
  });
  for (const line of fs.readFileSync(0,'utf8').trim().split('\n')) {
    engine.ccall('katago_input', null, ['string'], [line]);
  }
  engine._katago_input(0);
} else {
  const built = await build({ entryPoints:['src/engine/katago/embeddedConfig.ts'], write:false,
    format:'esm', bundle:true, define:{'import.meta.env.BASE_URL':'"/"'} });
  const { EMBEDDED_REVISION, nativeConfigFile } = await import('data:text/javascript;base64,'+
    Buffer.from(built.outputFiles[0].contents).toString('base64'));
  const native = process.env.KATAGO_BINARY || 'katago';
  const full = process.argv.includes('--full');
  const artifacts = process.env.PARITY_OUTPUT;
  if (artifacts) fs.mkdirSync(artifacts,{recursive:true});
  const save = (name,data) => { if (artifacts) fs.writeFileSync(path.join(artifacts,name),data); };
  const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const execute = (bin,args,input='') => {
    const r = spawnSync(bin,args,{encoding:'utf8',input,env:{...process.env,KATAGO_WASM:wasm},timeout:600000,maxBuffer:80*1024*1024});
    if (r.error) throw r.error;
    assert.equal(r.status,0,r.stderr.slice(-1500));
    return r;
  };
  const version = execute(native,['version']).stdout;
  assert.ok(version.includes(EMBEDDED_REVISION), 'Set KATAGO_BINARY to a desktop build of '+EMBEDDED_REVISION);
  console.log(version.trim());
  save('version.txt',version+wasm+' SHA256 '+digest(wasmPath)+'\n');
  const fixtures = {};
  for (const row of fs.readFileSync('test/fixtures/embedded.jsonl','utf8').trim().split('\n')) {
    const [group,q] = JSON.parse(row);
    (fixtures[group] ??= []).push(q);
  }
  const last = fixtures.line[0];
  const game = Array.from({length:last.moves.length+1},(_,i)=>({
    ...last, id:'20051019-'+i, moves:last.moves.slice(0,i)
  }));
  const model = 'public/models/katago-small.bin.gz';
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'katago-oracle-'));
  const summary = [];
  function compare(label, queries, weights = model, cleanup = false, cache = false, human = '') {
    const mode = typeof queries === 'string' ? 'gtp' : 'analysis';
    const cfg = nativeConfigFile({mode:'reference',threads:1,cleanup,randomize:false,overrides:''},mode)
      .replace('nnCacheSizePowerOfTwo = -1','nnCacheSizePowerOfTwo = '+(cache ? '14' : '-1'));
    const cfgPath = path.join(scratch,'app.cfg');
    fs.writeFileSync(cfgPath,cfg);
    const input = mode === 'gtp' ? queries : queries.map(q=>JSON.stringify(q)).join('\n')+'\n';
    save(label+'.cfg',cfg);
    save(label+(mode==='gtp'?'.gtp':'.jsonl'),input);
    const results = {};
    for (const engine of ['desktop','wasm']) {
      const args = engine==='desktop' ? [native,[mode,'-model',weights,'-config',cfgPath,...human ? ['-human-model',human] : []]]
        : [process.execPath,[import.meta.filename,mode,cfgPath,weights,human]];
      const {stdout,stderr} = execute(...args,input);
      save(label+'.'+engine,stdout);
      save(label+'.'+engine+'.log',stderr);
      results[engine]=stdout;
    }
    if (mode==='gtp') {
      assert.doesNotMatch(results.wasm,/^\?/m);
      assert.equal(results.wasm,results.desktop);
      console.log('Identical GTP transcript', results.wasm.trim().split('\n').filter(Boolean));
      return;
    }
    const read = text => text.trim().split('\n').map(row=>JSON.parse(row));
    const a=read(results.desktop), b=read(results.wasm);
    assert.equal(a.length,queries.length);
    assert.equal(b.length,queries.length);
    const rows = queries.map(({id},i)=>{
      const x=a[i], y=b[i];
      assert.equal(x.id,id);
      assert.equal(y.id,id);
      for (const reply of [x,y]) assert.ok(reply.rootInfo && reply.moveInfos?.length,JSON.stringify(reply).slice(0,250));
      const u=x.moveInfos[0],v=y.moveInfos[0];
      assert.deepEqual([v.move,v.visits,v.pv],[u.move,u.visits,u.pv],label+' '+id);
      assert.equal(x.ownership.length,y.ownership.length);
      assert.deepEqual(x.policy.map(v=>v<0),y.policy.map(v=>v<0),label+' '+id+' legal moves');
      if (human) {
        assert.ok(x.humanPolicy?.length && x.humanPolicy.length === y.humanPolicy?.length);
        assert.ok(x.humanPolicy.every((v,j)=>Math.abs(v-y.humanPolicy[j])<=0.00001));
      }
      const lead = Math.abs(x.rootInfo.scoreLead-y.rootInfo.scoreLead);
      const win = Math.abs(x.rootInfo.winrate-y.rootInfo.winrate);
      const ownership = Math.max(...x.ownership.map((n,j)=>Math.abs(n-y.ownership[j])));
      assert.ok(lead<=0.0001 && ownership<=0.00001 && win<=0.00001,label+' '+id+' numerical mismatch');
      return {id,first:u.move,visits:u.visits,lead,win,ownership};
    });
    save(label+'.csv','id,first,visits,absLead,absWin,maxAbsOwnership\n'+rows.map(r=>Object.values(r).join(',')).join('\n')+'\n');
    const max = k => Math.max(...rows.map(r=>r[k]));
    const report={label,matched:rows.length,maxLead:max('lead'),maxWin:max('win'),maxOwnership:max('ownership'),modelSHA256:digest(weights)};
    summary.push(report);
    console.log(report);
  }
  try {
    if (process.argv.includes('--stress')) {
      for (let i = 0; i < 32; i++) {
        const mode = i % 2 === 0 ? 'analysis' : 'gtp';
        const config = path.join(scratch,'stress.cfg');
        fs.writeFileSync(config,nativeConfigFile({mode:'reference',threads:1,cleanup:false,randomize:false,overrides:''},mode));
        const input = mode === 'gtp' ? '1 name\n2 quit\n' : Array.from({length:44},(_,j)=>
          JSON.stringify({id:String(j),action:'query_models'})).join('\n')+'\n';
        const {stdout} = execute(process.execPath,[import.meta.filename,mode,config,model],input);
        if (mode === 'gtp') assert.match(stdout,/^=1 KataGo/);
        else {
          const rows=stdout.trim().split('\n').map(row=>JSON.parse(row));
          assert.equal(rows.length,44);
          assert.ok(rows.every(r=>r.models?.length));
        }
      }
      console.log('32 cold starts passed');
    }
    compare('play', ['name','boardsize 9','clear_board','kata-set-rules aga','kata-set-rule whiteHandicapBonus 0',
      'komi 7.5','set_position B E4 W E6','kata-time_settings byoyomi 600 30 3','time_left B 599 0',
      'kata-set-params {"maxVisits":24,"maxTime":60}', 'genmove B','genmove W','undo',
      'kata-time_settings canadian 300 60 10','genmove W','play B pass','genmove W','quit'].map((s,i)=>(i+1)+' '+s).join('\n')+'\n');
    if (process.env.KATAGO_B18 && process.env.KATAGO_HUMAN) {
      const q=fixtures.d128[3];
      const human=process.env.KATAGO_HUMAN;
      const b18=process.env.KATAGO_B18;
      save('human.sha256',digest(human)+'  human.bin.gz\n');
      compare('human',[{...q, maxVisits:6, includeMovesOwnership:true, overrideSettings:{
        ...q.overrideSettings,humanSLProfile:'rank_5k',humanSLRootExploreProbWeightless:0.8,
      }}],b18,false,false,human);
      compare('human-game',['name','boardsize 9','clear_board','kata-set-rules japanese',
        'kata-set-rule whiteHandicapBonus 0','komi 6.5','kata-time_settings none',
        'kata-set-params '+JSON.stringify({maxVisits:4,maxTime:60,humanSLProfile:'rank_5k',
          humanSLRootExploreProbWeightless:0.8,humanSLChosenMoveProp:1,humanSLChosenMovePiklLambda:0.08,
          humanSLChosenMoveIgnorePass:true,humanSLCpuctExploration:0.5,humanSLCpuctPermanent:2,
          chosenMoveTemperature:0.25,chosenMoveTemperatureEarly:0.7,chosenMoveTemperatureHalflife:30,
          chosenMoveTemperatureOnlyBelowProb:1}),
        'genmove B','kata-set-params {"genmoveAntiMirror":true,"playoutDoublingAdvantage":0.5,"playoutDoublingAdvantagePla":"BLACK"}',
        'genmove W','quit'].map((s,i)=>(i+1)+' '+s).join('\n')+'\n', b18,false,false,human);
    }
    compare('rules',full ? fixtures.d128 : fixtures.d128.slice(0,7));
    compare('cleanup',fixtures.encore,model,true);
    if (full) {
      compare('deep',fixtures.d512);
      compare('long',fixtures.long);
      compare('endgames',fixtures.endgames);
      compare('passes',fixtures.passes);
      compare('game',game);
      compare('cached',game,model,false,true);
      const base=path.join(process.env.KATAGO_SRC || '.external/native/KataGo','cpp/tests/models');
      const v17=path.join(base,'b7c96h3tfrs-test5-cnorm.bin.gz');
      compare('b10',fixtures.d64,path.join(base,'g170e-b10c128-s1141046784-d204142634.bin.gz'));
      compare('transformer',fixtures.d64,v17);
      const raw=gunzipSync(fs.readFileSync(v17));
      const header=[...raw.subarray(0,2048).toString('latin1').matchAll(/\S+/g)];
      assert.equal(header[1][0],'17');
      assert.equal(header[12][0],'0');
      compare('flag0',fixtures.flags,v17);
      compare('after-pass',fixtures.afterpasson,v17);
      raw[header[12].index]=49;
      const flagged=path.join(scratch,'flag1.bin.gz');
      fs.writeFileSync(flagged,gzipSync(raw));
      compare('flag1',fixtures.flags,flagged);
    }
    console.log('All first moves, first-move visits and PVs matched.',summary.reduce((n,r)=>n+r.matched,0),'searches.');
    save('summary.json',JSON.stringify(summary,null,2)+'\n');
  } finally { fs.rmSync(scratch,{recursive:true,force:true}); }
}
