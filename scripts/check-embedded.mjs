/** Run both compiled C++ protocols from the production worker under COOP/COEP. */
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { preview } from 'vite';
import { chromePath, chromeTarget, connectDevtools, evaluate, freePort, navigate, waitForExpression, setViewport } from './lib/browser.mjs';

const index = fs.readFileSync('dist/index.html', 'utf8');
const workerUrl = /content="([^"]*\/assets\/katago-engine-native-[\w-]+\.js)"/.exec(index)?.[1];
assert.ok(workerUrl, 'Build first with npm run build');
const base = workerUrl.slice(0, workerUrl.lastIndexOf('/assets/') + 1);
const server = await preview({ preview: { host: '127.0.0.1', port: await freePort(), strictPort: true } });
const profile = fs.mkdtempSync(path.resolve('node_modules/.test-native-'));
const port = await freePort();
const chrome = spawn(chromePath, [
  '--headless=new', '--no-first-run', '--no-default-browser-check', ...(process.env.CI ? ['--no-sandbox','--disable-dev-shm-usage'] : []),
  '--user-data-dir='+profile, '--remote-debugging-port='+port, 'about:blank',
], { stdio: 'ignore' });
async function exercise({ workerUrl, base, command, mode }) {
  if (!crossOriginIsolated) throw new Error('Page is not isolated');
  const worker = new Worker(workerUrl, { type: 'module' });
  try {
    const position = {
      boardXSize:9,boardYSize:9,initialStones:[],initialPlayer:'B',rules:'aga',komi:7.5,whiteHandicapBonus:'0',
      moves:['E4','E6','G5','C6','C5','D6','G4'].map((move,i)=>[i%2?'W':'B',move]),
      overrideSettings:{reportAnalysisWinratesAs:'BLACK',conservativePass:true,wideRootNoise:0},
      includeOwnership:true, includePolicy:true, analysisPVLen:15,
    };
    const result = await new Promise((resolve, reject) => {
      const seen = [];
      const send = (query) => worker.postMessage(JSON.stringify(query));
      const timer = setTimeout(() => reject(new Error('Timed out waiting for KataGo '+JSON.stringify(seen).slice(-250))), 60000);
      worker.onerror = (e) => reject(new Error(e.message || 'worker failed'));
      worker.onmessage = ({ data }) => {
        if (data.error) return reject(new Error(data.error));
        if (command === 'gtp') {
          if (data.line.startsWith('?')) return reject(new Error(data.line));
          if (data.line) seen.push(data.line);
          if (data.line.startsWith('=7 ')) { clearTimeout(timer); resolve(seen); }
          return;
        }
        if (!data.line) return;
        const r = JSON.parse(data.line);
        if (r.error || r.warning) return reject(new Error(r.error || r.warning));
        if (r.id === 'long' && r.isDuringSearch && !seen.includes('interrupt')) {
          seen.push('interrupt');
          send({ action:'terminate', terminateId:'long', id:'stop' });
          send({...position,id:'pos',maxVisits:128});
        } else if (r.id === 'pos') {
          clearTimeout(timer);
          resolve({seen, root:r.rootInfo,move:r.moveInfos[0].move,own:r.ownership.length});
        } else if (r.id === 'version') seen.push(r.git_hash);
        else if (r.id === 'stop') seen.push('stopped');
      };
      worker.postMessage({command,options:{model:new URL(base+'models/katago-small.bin.gz',location.origin).href,
        mode,threads:2,randomize:false,cleanup:false,overrides:''}});
      if (command === 'gtp') {
        ['name','boardsize 9','kata-set-rules japanese','komi 6.5','play B E5',
         'kata-set-params {"maxVisits":16,"maxTime":2}', 'genmove W']
          .forEach((s,i)=>worker.postMessage((i+1)+' '+s));
      } else {
        send({id:'version',action:'query_version'});
        send({...position,id:'long',maxVisits:10000,reportDuringSearchEvery:0.15});
      }
    });
    // Asked to, KataGo ends its threads itself, also in the middle of a search.
    if (command === 'analysis') worker.postMessage(JSON.stringify({...position,id:'cut short',maxVisits:1000000}));
    else ['kata-set-params {"maxVisits":1000000,"maxTime":60}', 'genmove B'].forEach((s,i)=>worker.postMessage((i+8)+' '+s));
    await new Promise(r => setTimeout(r, 300));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('KataGo did not exit')), 2500);
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        if (data.exited) { clearTimeout(timer); resolve(); }
      };
      worker.postMessage(null);
    });
    return result;
  } finally { worker.terminate(); }
}
let cdp;
try {
  cdp = connectDevtools(await chromeTarget(port));
  await cdp.ready;
  await setViewport(cdp, {width:1280,height:800,mobile:false});
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.setItem('web-katrain:settings:v3', JSON.stringify({
      katagoVisits: 16, katagoFastVisits: 16, soundEnabled:false, loadSgfFastAnalysis:false,
      aiStrategy:'default',katagoTuning:{aiGameTimeSeconds:120},embeddedMode:'reference'
    }));
    localStorage.setItem('web-katrain:library_open:v1','false');
    window.engines = [];
    window.replies = [];
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', ({data})=>{
          if (data?.line?.startsWith('{')) {
            const r=JSON.parse(data.line);
            if (r.rootInfo && !r.isDuringSearch) replies.push([r.id, r.turnNumber,r.rootInfo.visits]);
          }
        });
      }
      postMessage(data,...rest) {
        if (data?.command) engines.push(data.command);
        if (typeof data==='string' && !data.startsWith('{')) engines.push(data);
        return super.postMessage(data,...rest);
      }
    };
  ` });
  await navigate(cdp, server.resolvedUrls.local[0]);
  const wait = (expression) => waitForExpression(cdp, expression, {timeoutMs:30000,
    diagnose: () => evaluate(cdp,'[engines,document.body.innerText.slice(0,600)]')});
  const board = 'document.querySelector("[data-board-snapshot=true]")';
  await wait('!!'+board);
  for (const count of [1,2]) {
    await evaluate(cdp, `document.querySelector('button[title="AI move"]').click()`);
    await wait('Number('+board+'.dataset.boardMoveCount)==='+count);
  }
  const commands = await evaluate(cdp,'engines.slice()');
  assert.equal(commands.filter(s=>s==='gtp').length,1);
  assert.ok(commands.some(s=>s.endsWith('genmove B')));
  assert.ok(commands.some(s=>s.endsWith('genmove W')));
  assert.ok(commands.some(s=>s.includes('time_left')));
  console.log('AI move button', commands);
  await evaluate(cdp, 'document.querySelector("button.analyze-toggle").click()');
  await wait('engines.includes("analysis")');
  await wait('replies.some(r=>r[1]===2 && r[2]>=16)');
  await evaluate(cdp, 'document.querySelector("button.analyze-toggle").click()');
  for (const type of ['keyDown','keyUp']) {
    await cdp.send('Input.dispatchKeyEvent',{type,key:'F8',code:'F8',windowsVirtualKeyCode:119});
  }
  await wait('!!document.querySelector("#tab-ai")');
  await evaluate(cdp,'document.querySelector("#tab-ai").click()');
  await wait(`!!document.querySelector('[data-engine-source-option="embedded"][aria-checked="true"]')`);
  await evaluate(cdp, 'document.querySelector("#settings-search-input").focus()');
  await cdp.send('Input.insertText', { text: 'GTP' });
  await wait('!!document.querySelector("#settings-search-result-0")');
  await evaluate(cdp, 'document.querySelector("#settings-search-result-0").click()');
  await wait('document.querySelector("#settings-console").closest("details").open');
  await evaluate(cdp,`(()=>{
    const panel = document.querySelector('textarea[aria-label="KataGo JSON"]').closest('details');
    window.consolePanel = panel;
    panel.querySelector('[data-console-load]').click();
  })()`);
  await wait(`JSON.parse(consolePanel.querySelector('textarea').value).moves.length===2`);
  await evaluate(cdp,'consolePanel.querySelector("[data-console-run]").click()');
  await wait('replies.some(r=>r[0]==="board" && r[1]===2 && r[2]>=16)');
  console.log('Position loaded from editor and analyzed through both UI paths',await evaluate(cdp,'replies'));
  await evaluate(cdp,`(()=>{
    consolePanel.open=false;
    window.study = document.querySelector('[data-native-record]');
    study.open = true;
    study.querySelector('[data-native-new]').click();
  })()`);
  await wait('!!study.querySelector("rect[aria-label=J1]")');
  await evaluate(cdp, 'study.querySelector("rect[aria-label=J1]").dispatchEvent(new MouseEvent("click",{bubbles:true}))');
  await wait('study.querySelector("input[type=range]").max==="1"');
  await evaluate(cdp, 'study.querySelector("[data-native-analyze]").click()');
  await wait('!!study.querySelector("[aria-live] button") || !!study.querySelector("[role=alert]")');
  assert.equal(await evaluate(cdp,'study.querySelector("[role=alert]")?.innerText ?? ""'), '');
  await evaluate(cdp, 'study.querySelector("[aria-live] button").click()');
  await wait('study.querySelector("input[type=range]").max==="2"');
  assert.equal(await evaluate(cdp,'study.querySelectorAll("rect[aria-disabled=false]").length'),52);
  assert.equal(await evaluate(cdp, `study.querySelectorAll('[role="gridcell"][tabindex="0"]').length`), 1);
  const nextPoint = await evaluate(cdp, `(() => {
    const cells = [...study.querySelectorAll('[role=gridcell]')];
    const first = cells.find((cell,i) => i % 9 < 8 && cells[i+1].getAttribute('aria-disabled') === 'false');
    first.focus();
    return String(Number(first.dataset.point) + 1);
  })()`);
  for (const [key, code] of [['ArrowRight',39], ['Enter',13]]) {
    for (const type of ['keyDown','keyUp']) {
      await cdp.send('Input.dispatchKeyEvent', {type, key, code:key, windowsVirtualKeyCode:code});
    }
    if (key === 'ArrowRight') assert.equal(await evaluate(cdp,'document.activeElement.dataset.point'),nextPoint);
  }
  await wait('study.querySelector("input[type=range]").max==="3"');
  await evaluate(cdp, 'study.querySelector(".study-timeline button").click()');
  await wait('study.querySelector("input[type=range]").value==="2"');
  await evaluate(cdp, 'study.querySelector("[data-native-pass]").click()');
  await wait('!!study.querySelector("[data-native-restore]")');
  assert.equal(await evaluate(cdp,'study.querySelectorAll("rect[aria-disabled=true]").length'),2);
  await evaluate(cdp, 'study.querySelector("[data-native-restore]").click()');
  await wait('study.querySelector("input[type=range]").value==="2"');
  await evaluate(cdp, 'study.querySelector(".study-timeline button:last-child").click()');
  await wait('study.querySelectorAll("rect[aria-disabled=true]").length===3');
  assert.equal(await evaluate(cdp,board+'.dataset.boardMoveCount'),'2');
  console.log('Played on the 9 × 6 board, applied a suggestion, branched and restored without changing the game');
  // Analyzing a second position should keep the same loaded model.
  const workers = await evaluate(cdp, 'engines.filter(command => command === "analysis").length');
  await evaluate(cdp, 'study.querySelector("[data-native-analyze]").click()');
  await wait('!!study.querySelector(".study-results button") || !!study.querySelector("[role=alert]")');
  assert.equal(await evaluate(cdp, 'study.querySelector("[role=alert]")?.innerText ?? ""'), '');
  assert.equal(await evaluate(cdp, 'engines.filter(command => command === "analysis").length'), workers);
  console.log('Reused the study worker on the next turn');

  // Rotate and resize an open, full-size study. Only explicit zoom may
  // introduce an inner scroll region. The outer settings page still scrolls.
  const createStudy = async (width, height) => {
    await evaluate(cdp, `study.querySelectorAll('select').forEach((select,index) => {
      select.value=String(index ? ${height} : ${width});
      select.dispatchEvent(new Event('change',{bubbles:true}));
    })`);
    await evaluate(cdp, 'study.querySelector("[data-native-new]").click()');
    await wait('study.querySelectorAll("[role=gridcell]").length===' + width * height);
  };
  const toggleZoom = () => evaluate(cdp, 'study.querySelector(".study-layout [aria-pressed]").click()');
  const gridWidth = () => evaluate(cdp, 'study.querySelector(".study-grid").getBoundingClientRect().width');
  for (const [width,height] of [[2,2],[5,5],[2,19],[19,2],[19,19]]) {
    await createStudy(width,height);
    const fit = await gridWidth();
    await toggleZoom();
    assert.ok(await gridWidth() > fit, 'Zoom should enlarge ' + width + ' × ' + height);
    assert.ok(await evaluate(cdp, 'study.querySelector("[role=gridcell]").getBoundingClientRect().width') >= 44);
    await toggleZoom();
    assert.equal(await gridWidth(), fit);
  }
  console.log('Zoom enlarged small, large and rectangular studies with 44px targets');
  for (const [width,height] of [[1024,500],[844,390],[568,320],[320,480],[390,844]]) {
    await setViewport(cdp, {width,height,mobile:width < 1024});
    await wait('innerWidth===' + width + ' && innerHeight===' + height);
    await evaluate(cdp, 'study.querySelector(".study-layout").scrollIntoView({block:"start",behavior:"instant"})');
    await wait(`(() => {
      const pane = document.querySelector('.settings-modal-content');
      const view = study.querySelector('.study-scroll');
      const grid = view.querySelector('svg').getBoundingClientRect();
      return view.scrollHeight <= view.clientHeight + 1 && view.scrollWidth <= view.clientWidth + 1
        && pane.scrollWidth <= pane.clientWidth + 1 && grid.width > 100
        && grid.bottom <= pane.getBoundingClientRect().bottom + 1;
    })()`);
  }
  // Simulate a keyboard that pans and shrinks only the visual viewport.
  await evaluate(cdp, `(() => {
    consolePanel.open=true;
    consolePanel.querySelector('textarea').focus();
    Object.defineProperties(visualViewport, {
      height:{configurable:true,value:364}, offsetTop:{configurable:true,value:32}
    });
    visualViewport.dispatchEvent(new Event('resize'));
  })()`);
  await wait(`(() => {
    const dialog = document.querySelector('.settings-modal').getBoundingClientRect();
    const field = consolePanel.querySelector('textarea').getBoundingClientRect();
    const pane = document.querySelector('.settings-modal-content').getBoundingClientRect();
    return dialog.top >= 32 && dialog.bottom <= 396 && field.top >= pane.top-1 && field.bottom <= pane.bottom+1;
  })()`);
  await evaluate(cdp, `delete visualViewport.height; delete visualViewport.offsetTop;
    visualViewport.dispatchEvent(new Event('resize')); study.open=false; consolePanel.open=false;`);
  await wait('!document.querySelector("[data-dialog-keyboard]")');
  console.log('Study fit, rotation, short screens and keyboard visibility passed');
  const run = (command,mode) => evaluate(cdp, '('+exercise.toString()+')('+JSON.stringify({ command, mode, base, workerUrl })+')');
  for(const mode of ['reference','parallel']) {
    const result = await run('analysis',mode);
    console.log(mode, result);
    assert.deepEqual(result.seen,['0dc9b4d84cb0f48deac406c6cd97acc532fb0185','interrupt','stopped']);
    assert.equal(result.own,81);
    assert.ok(result.root.visits>=128);
    if (mode==='reference') {
      assert.equal(result.move,'C3');
      assert.ok(Math.abs(result.root.scoreLead+2.592504)<0.0001);
    }
  }
  const replies = await run('gtp','reference');
  console.log('GTP',replies);
  assert.match(replies[0],/^=1 KataGo/);
  assert.match(replies[6],/^=7 [A-HJ][1-9]/);
} finally {
  cdp?.close();
  // Chrome writes its profile until it has exited, which races the removal.
  if (chrome.exitCode === null && chrome.signalCode === null) {
    const exited = new Promise((resolve) => chrome.once('exit', resolve));
    chrome.kill();
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
  }
  server.httpServer.close();
  try {
    fs.rmSync(profile, { recursive:true,force:true,maxRetries:10,retryDelay:250 });
  } catch (error) {
    // Chrome's helper processes can outlive it on a busy machine. Throwing here
    // would replace the check's own result.
    console.warn('Could not remove '+profile+': '+error.message);
  }
}
