#!/usr/bin/env node
/**
 * A stand-in for `katago analysis` that the bridge tests can spawn anywhere.
 * It answers on the same JSON lines as KataGo: queries get one progress report
 * (when asked for) and a final result; ids containing "hold" wait until they
 * are terminated, which then yields KataGo's noResults reply; "crash" exits.
 * Every line it receives is echoed on stderr so tests can see what reached it.
 */
import { createInterface } from 'node:readline';

const held = new Map();
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

// The real AppImage build prints this kind of launcher notice on stdout.
process.stdout.write('Launcher notice that is not JSON\n');
process.stderr.write(`args ${JSON.stringify(process.argv.slice(2))}\n`);
process.stderr.write('Started, ready to begin handling requests\n');

const result = (query, isDuringSearch) => ({
  id: query.id,
  isDuringSearch,
  turnNumber: (query.moves ?? []).length,
  moveInfos: [
    {
      move: 'Q16', visits: 10, winrate: 0.6, scoreLead: 2.5, scoreMean: 2.5, scoreSelfplay: 2.7,
      scoreStdev: 20, utility: 0.2, lcb: 0.55, utilityLcb: 0.15, prior: 0.3, order: 0, pv: ['Q16', 'D4'],
    },
  ],
  rootInfo: {
    currentPlayer: 'B', visits: 11, winrate: 0.58, scoreLead: 2.4, scoreSelfplay: 2.6, scoreStdev: 20,
    utility: 0.18, rawWinrate: 0.57, rawLead: 2.2, rawScoreSelfplay: 2.3, rawScoreSelfplayStdev: 19,
    rawNoResultProb: 0, rawStWrError: 0.1, rawStScoreError: 1, rawVarTimeLeft: 5,
  },
});

createInterface({ input: process.stdin }).on('line', (line) => {
  process.stderr.write(`got ${line}\n`);
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    write({ error: 'Could not parse input line as json request' });
    return;
  }
  const { id } = message;
  if (String(id).includes('crash')) {
    process.stderr.write('Simulated crash\n');
    process.exit(3);
  }
  if (message.action === 'query_version') {
    write({ id, action: 'query_version', version: '1.16.4', git_hash: 'fake' });
    return;
  }
  if (message.action === 'query_models') {
    write({
      id,
      action: 'query_models',
      models: [{ name: 'fake.bin.gz', internalName: 'fake-b6c96', maxBatchSize: 8, usesHumanSLProfile: false, version: 15 }],
    });
    return;
  }
  if (message.action === 'terminate') {
    const target = held.get(message.terminateId);
    write({ id, action: 'terminate', terminateId: message.terminateId, turnNumbers: target ? [target.turnNumber] : [] });
    if (target) {
      held.delete(message.terminateId);
      write({ id: message.terminateId, isDuringSearch: false, noResults: true, turnNumber: target.turnNumber });
    }
    return;
  }
  if (message.action !== undefined) {
    write({ id, error: 'unknown action', field: 'action' });
    return;
  }
  if (message.boardXSize === 7) {
    write({ id, error: 'Board size not supported', field: 'boardXSize' });
    return;
  }
  if (String(id).includes('hold')) {
    held.set(id, { turnNumber: (message.moves ?? []).length });
    if (message.reportDuringSearchEvery) write(result(message, true));
    return;
  }
  if (message.reportDuringSearchEvery) write(result(message, true));
  write(result(message, false));
});
