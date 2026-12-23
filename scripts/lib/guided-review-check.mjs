import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { connectDevtools, evaluate, loadedModuleUrl, navigate, setViewport, waitForExpression } from './browser.mjs';

/**
 * On a phone or tablet the guided review asks about a position, so its card
 * must leave the whole board in view: while it searches, asks, and answers.
 * The board also keeps one size from question to answer, and the buttons stay
 * in reach however long the explanation is.
 */
const GAME = '(;GM[1]FF[4]SZ[19]KM[6.5]PB[Student]PW[Rival]RE[W+1.5];B[dd];W[pp];B[pc];W[cp];B[jj];W[kk];B[qj];W[cj];B[jc];W[jq];B[nn];W[ff])';
// Black's lead after each move: five points go at move 5, seven at move 8.
const LEADS = [0, 0.5, 0.5, 0.4, 0.4, -4.6, -4.6, -4.5, 2.5, 2.5, 2.4, -0.1, -0.1];

export async function assertGuidedReviewLeavesBoardVisible(devtoolsPort, appUrl, screenshotDir) {
  const version = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/version`)).json();
  const browser = connectDevtools(version.webSocketDebuggerUrl);
  await browser.ready;
  const check = async ([width, height, minBoard]) => {
    const context = (await browser.send('Target.createBrowserContext')).result.browserContextId;
    const target = (await browser.send('Target.createTarget', { url: 'about:blank', browserContextId: context })).result.targetId;
    const cdp = connectDevtools(`ws://127.0.0.1:${devtoolsPort}/devtools/page/${target}`);
    const where = `${width}x${height}`;
    const wait = expression => waitForExpression(cdp, expression, { label: `Guided review ${where}`, timeoutMs: 20_000 });
    const tap = async point => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const tapButton = async selector => tap(await wait(`(()=>{
      const e=document.querySelector(${JSON.stringify(selector)});e?.scrollIntoView({block:'center'});const r=e?.getBoundingClientRect(),x=r&&r.x+r.width/2,y=r&&r.y+r.height/2;
      return r?.width&&e.contains(document.elementFromPoint(x,y))?{x,y}:false})()`));
    const measure = async phase => {
      await evaluate(cdp, 'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
      const seen = await evaluate(cdp, `(()=>{
        const box=e=>{const r=e.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width}};
        const card=document.querySelector('[data-guided-review]');
        return {board:box(document.querySelector('[data-board-snapshot=true]')),card:box(card),phase:card.dataset.guidedReview,
          dock:(d=>d&&box(d))(document.querySelector('.mobile-bottom-dock')),
          buttons:[...card.querySelectorAll('.guided-review-actions button')].filter(b=>b.getClientRects().length).map(b=>({text:b.textContent,...box(b)}))};
      })()`);
      if (screenshotDir) {
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(screenshotDir, `guided-review-${where}-${phase}.png`), Buffer.from(shot.result.data, 'base64'));
      }
      const { board, card, dock, buttons } = seen;
      // A sideways phone has the tabs beside the board, not under it.
      const tabs = dock?.top ?? height;
      const boardFloor = dock && dock.left >= board.right ? height : tabs;
      const apart = card.top >= board.bottom - 1 || card.bottom <= board.top + 1 || card.left >= board.right - 1 || card.right <= board.left + 1;
      assert.ok(apart, `${where} ${phase}: the review card covers the board ${JSON.stringify({ board, card })}`);
      assert.ok(board.top >= 0 && board.left >= 0 && board.right <= width + 1 && board.bottom <= boardFloor + 1, `${where} ${phase}: the board is cut off ${JSON.stringify(board)}`);
      assert.ok(board.width >= minBoard, `${where} ${phase}: the board shrank to ${Math.round(board.width)}px`);
      assert.ok(card.left >= 0 && card.right <= width + 1 && card.bottom <= tabs + 1, `${where} ${phase}: the review card is cut off ${JSON.stringify(card)}`);
      for (const button of buttons) {
        assert.ok(button.top >= card.top - 1 && button.bottom <= card.bottom + 1, `${where} ${phase}: "${button.text}" is scrolled out of reach`);
      }
      if (buttons.length) {
        const words = Math.min(...buttons.map(b => b.top)) - card.top;
        assert.ok(words >= 40, `${where} ${phase}: only ${Math.round(words)}px is left for the words`);
      }
      return Math.round(board.width);
    };
    try {
      await cdp.ready;
      await cdp.send('Page.enable');
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
        performance.setResourceTimingBufferSize(5000);
        localStorage.setItem('web-katrain:mobile_home_dismissed:v1','true');
        localStorage.setItem('web-katrain:pwa-install-dismissed:v1','true');
        localStorage.setItem('web-katrain:settings:v3',JSON.stringify({soundEnabled:false}));
      ` });
      await setViewport(cdp, { width, height, mobile: true });
      await navigate(cdp, appUrl);
      await wait('!!document.querySelector("[data-board-snapshot=true]")');
      await evaluate(cdp, `(async()=>{
        const url=${loadedModuleUrl.toString()};
        const store=window.guidedReviewStore=(await import(url('/src/store/gameStore.ts'))).useGameStore;
        const {parseSgf}=await import(url('/src/utils/sgf.ts'));
        const {createGuidedReviewSession}=await import(url('/src/utils/guidedReview.ts'));
        store.getState().loadGame(parseSgf(${JSON.stringify(GAME)}));
        store.getState().dismissReviewOffer();
        const leads=${JSON.stringify(LEADS)};
        const move=(x,y,pointsLost,order)=>({x,y,order,pointsLost,winRate:.5,scoreLead:0,visits:200,prior:.1,pv:['Q16','D4','Q4']});
        let node=store.getState().rootNode;
        for(const lead of leads){
          node.analysis={rootScoreLead:lead,rootWinRate:.5+lead/20,rootVisits:200,moves:[move(15,3,0,0),move(3,15,.4,1),move(9,9,4.6,2)],
            territory:Array.from({length:19},()=>Array(19).fill(0))};
          if(!node.children[0])break;
          node=node.children[0];
        }
        store.setState({notification:null,guidedReview:createGuidedReviewSession({phase:'analyzing',player:'all',count:3,readFirstBefore:false})});
        return true;
      })()`);
      await wait('!!document.querySelector("[data-guided-review=analyzing]")');
      const sizes = [await measure('analyzing')];
      await evaluate(cdp, 'guidedReviewStore.getState().finishGuidedReviewAnalysis()');
      await tapButton('[data-guided-review-start=true]');
      await wait('!!document.querySelector("[data-guided-review=moment]")');
      sizes.push(await measure('asking'));
      // A wrong answer gets the longest card: verdict, cost and explanation.
      await evaluate(cdp, 'guidedReviewStore.getState().answerGuidedReview(9,9)');
      await wait('!!document.querySelector("[data-guided-review-cost=true]")');
      sizes.push(await measure('answered'));
      assert.equal(new Set(sizes).size, 1, `${where}: the board changed size during the review ${sizes}`);
      return `${where} board ${sizes[0]}px`;
    } finally {
      cdp.close();
      await browser.send('Target.disposeBrowserContext', { browserContextId: context });
    }
  };
  try {
    const reports = await Promise.all([
      [390, 664, 335], [390, 844, 360], [320, 568, 240], [844, 390, 360], [820, 1180, 600],
    ].map(check));
    console.log(`Guided review leaves the board visible: ${reports.join(', ')}`);
  } finally {
    browser.close();
  }
}
