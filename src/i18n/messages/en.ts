/**
 * The English text of every translated surface, and the source the other
 * catalogs are checked against.
 *
 * Keys are flat and dotted by surface. `{name}` is a placeholder filled at the
 * call site; a translation must use exactly the placeholders its English
 * string does (test/i18nCatalogs.test.ts). A key ending in `.one` / `.other`
 * is a plural pair chosen by `Intl.PluralRules`: Chinese, Japanese and Korean
 * only ever ask for `.other`, so their catalogs leave `.one` out.
 *
 * Only what is listed in docs/translations.md is here. The rest of the app is
 * still written inline in English.
 */
export const en = {
  'common.black': 'Black',
  'common.white': 'White',

  'level.kyu': '{count} kyu',
  'level.dan': '{count} dan',

  // The band names in a sentence ("Mistake") and as a column heading over a
  // count ("Mistakes"). Chinese, Japanese and Korean use one word for both.
  'moveQuality.label.best': 'Best',
  'moveQuality.label.good': 'Good',
  'moveQuality.label.inaccuracy': 'Inaccuracy',
  'moveQuality.label.mistake': 'Mistake',
  'moveQuality.label.blunder': 'Blunder',
  'moveQuality.heading.best': 'Best',
  'moveQuality.heading.good': 'Good',
  'moveQuality.heading.inaccuracy': 'Inaccuracies',
  'moveQuality.heading.mistake': 'Mistakes',
  'moveQuality.heading.blunder': 'Blunders',
  'moveLabel.label.onlyMove': 'Only move',
  'moveLabel.label.miss': 'Miss',
  'moveLabel.heading.onlyMove': 'Only moves',
  'moveLabel.heading.miss': 'Misses',
  'moveLabel.help.onlyMove': 'Found the one move that held: every other move lost {points} points or more.',
  'moveLabel.help.miss': 'Let the opponent’s mistake go: gave back half or more of what it offered.',

  'firstRun.title.welcome': 'Welcome to Web KaTrain',
  'firstRun.title.reopened': 'Choose your level',
  'firstRun.closeLabel.welcome': 'Skip the welcome question',
  'firstRun.closeLabel.reopened': 'Close without changing anything',
  'firstRun.description':
    'How well do you know Go? Your answer sets how your moves are judged, how much engine detail the analysis shows, and how much of the layout is on screen.',
  'firstRun.option.new.title': 'New to Go',
  'firstRun.option.new.detail': 'Start with short lessons on capturing, eyes and the opening.',
  'firstRun.option.rules.title': 'I know the rules',
  'firstRun.option.rules.detail': 'Play a first 9×9 game against a gentle computer opponent.',
  'firstRun.option.kyu.title': 'Kyu player',
  'firstRun.option.kyu.detail': 'Plain-language reviews, judged for a kyu player.',
  'firstRun.option.dan.title': 'Dan player',
  'firstRun.option.dan.detail': 'The full layout, with every engine number on show.',
  'firstRun.footer.welcome': 'Skip keeps the full layout. You can choose later in Settings.',
  'firstRun.footer.reopened': 'Your current settings stay as they are unless you pick one.',
  'firstRun.skip': 'Skip',
  'firstRun.cancel': 'Cancel',
  'firstRun.layout.simple': 'Simple layout',
  'firstRun.layout.pro': 'Pro layout',
  'firstRun.analysis.coach': 'Coach analysis',
  'firstRun.analysis.pro': 'Pro analysis',
  'firstRun.applied': '{layout}, {analysis}, and moves judged for {level}. Change any of these in Settings.',

  'home.players': '{black} vs {white}',
  'home.gamepad.single': 'Gamepad navigation connected: {name}. Tap to disable.',
  'home.gamepad.multiple':
    'Gamepad navigation connected: {name}. {count} controllers connected; using the most recently active. Tap to disable.',
  'home.returnToBoard': 'Return to board',
  'home.stat.board': 'Board',
  'home.stat.move': 'Move',
  'home.stat.engine': 'Engine',
  'home.engine.ready': 'Ready',
  'home.engine.loading': 'Loading',
  'home.engine.error': 'Error',
  'home.engine.idle': 'Idle',
  'home.engine.fallback': '{state} fallback',
  'home.section.start': 'Start or continue',
  'home.section.manage': 'Manage game and app',
  'home.heading.recent': 'Recent',
  'home.heading.featured': 'Famous games',
  'home.recent.untitled': 'Untitled game',
  'home.heading.manage': 'Manage',
  // Action rows: the full label, then the one a narrow landscape phone shows.
  'home.action.continueBoard': 'Continue board',
  'home.action.continueBoard.short': 'Continue',
  'home.action.openBoard': 'Open board',
  'home.action.openBoard.short': 'Board',
  'home.action.quickNewGame': 'Quick new game',
  'home.action.quickNewGame.short': 'Quick game',
  'home.action.newGame': 'New game',
  'home.action.newGame.short': 'New game',
  'home.action.learnGo': 'Learn Go',
  'home.action.learnGo.short': 'Learn Go',
  'home.action.practice': 'Practice',
  'home.action.practice.short': 'Practice',
  'home.action.openGame': 'Open game',
  'home.action.openGame.short': 'Open game',
  'home.action.photoBoard': 'Board from photo',
  'home.action.photoBoard.short': 'Board from photo',
  'home.action.pasteSgf': 'Paste SGF / OGS',
  'home.action.pasteSgf.short': 'Paste SGF',
  'home.action.saveCopy': 'Save copy to library',
  'home.action.saveCopy.short': 'Save copy',
  'home.action.copySgf': 'Copy SGF',
  'home.action.copySgf.short': 'Copy SGF',
  'home.action.library': 'Game library',
  'home.action.library.short': 'Library',
  'home.action.report': 'Game report',
  'home.action.report.short': 'Report',
  'home.action.settings': 'Settings',
  'home.action.settings.short': 'Settings',
  'home.hint.quickNewGame': '{size}×{size} defaults',
  'home.hint.learnGo': 'Captures, life and openings',
  'home.hint.practiceDue': 'Positions you missed, due today',
  'home.hint.practiceNone': 'Nothing due today',
  'home.hint.photoBoard': 'Camera or image',

  'practice.dueBadge': '{count} due',
  'practice.actionLabel.one': '{label}, {count} card due',
  'practice.actionLabel.other': '{label}, {count} cards due',

  'quickNewGame.warning':
    'Quick new game ({setup}): uses your saved defaults and replaces the current game after the unsaved-changes check.',
  'quickNewGame.handicap.one': '{size}×{size}, {count} handicap stone',
  'quickNewGame.handicap.other': '{size}×{size}, {count} handicap stones',

  'library.moveCount.one': '{count} move',
  'library.moveCount.other': '{count} moves',

  'review.title': 'Game review',
  'review.close': 'Close game review',
  'review.nothingAnalyzed': 'No moves have been analyzed yet, so there is nothing to review.',
  'review.table.caption': 'Accuracy and move quality per player',
  'review.table.moveQuality': 'Move quality',
  'review.table.accuracy': 'Accuracy',
  'review.tags': 'Game tags',
  'review.partial': 'Based on {analyzed} of {total} moves; the rest were not analyzed.',
  'review.analyzeRest': 'Analyze the rest',
  'review.whoseMoves': 'Whose moves to review',
  'review.filter.both': 'Both',
  'review.momentsLabel': 'Moments',
  'review.level': 'Your level',
  'review.level.title': 'Moves are judged against what is reasonable at this level',
  'review.level.label': 'Your level, which sets how strictly moves are judged',
  'review.momentCount.one': '{count} key moment',
  'review.momentCount.other': '{count} key moments',
  'review.momentList': 'Key moments',
  'review.moveNumber': 'Move {number}',
  'review.start': 'Start review',
  'review.closeAction': 'Close',
  'review.paused': 'Review paused at key moment {index} of {total}.',
  'review.prompt': 'Key moment {index} of {total} · Move {move}, {player} to play. What would you play?',
  'review.hintsHidden': 'Engine hints are hidden until you answer.',
  'review.shownWithoutGuess': 'Shown without a guess. The engine plays {move}.',
  'review.found': 'Found it.',
  'review.notQuite': 'Not quite.',
  'review.action.finish': 'Finish',
  'review.action.next': 'Next',
  'review.action.skip': 'Skip',
  'review.action.resume': 'Resume',
  'review.action.showMe': 'Show me',
  'review.action.tryAgain': 'Try again',
  'review.action.previous': 'Previous',
  'review.line.group': 'Engine line',
  'review.line.previous': 'Previous move of the engine line',
  'review.line.next': 'Next move of the engine line',
  'review.line.position': 'Line {step}/{total}: {move}',
  'review.line.positionSpoken': 'Engine line {step}/{total}: {move}',
  'review.line.hide': 'Hide',
  'review.line.hideLabel': 'Hide engine line',
  'review.line.show': 'Show line',
  'review.line.showLabel': 'Show the engine line',
  'review.cost.one': '{player} played {move} ({band}): it gave up {points} point.',
  'review.cost.other': '{player} played {move} ({band}): it gave up {points} points.',
  'review.costWithWinRate.one': '{player} played {move} ({band}): it gave up {points} point and {winRate} win rate.',
  'review.costWithWinRate.other': '{player} played {move} ({band}): it gave up {points} points and {winRate} win rate.',
  'review.merged.one': 'The same fight also went wrong at move {moves}.',
  'review.merged.other': 'The same fight also went wrong at moves {moves}.',
  'review.finished.none': 'No key mistakes at this level. Well played.',
  'review.finished.shown.one': 'Review complete: {count} key moment shown.',
  'review.finished.shown.other': 'Review complete: {count} key moments shown.',
  'review.finished.all': 'Review complete. You found a better move at all {count} key moments.',
  'review.finished.some.one': 'Review complete. You found a better move at {solved} of {total} key moment.',
  'review.finished.some.other': 'Review complete. You found a better move at {solved} of {total} key moments.',
  'review.reviewedList': 'Key moments reviewed',
  'review.result.found': 'Found',
  'review.result.missed': 'Missed',
  'review.result.shown': 'Shown',
  'review.result.skipped': 'Skipped',
  'review.fullReport': 'Full report',
  'review.drillAll': 'Drill all mistakes',
  'review.again': 'Review again',
  'review.done': 'Done',
  'review.analyzing.waiting': 'Analyzing the game first…',
  'review.analyzing.progress': 'Analyzing the game first — {done} of {total} positions',
  'review.analyzing.bar': 'Game review analysis',
  'review.analyzing.value': '{done} of {total} positions',
  'review.analyzing.stop': 'Stop and review what is done',
  'review.analyzing.pass': 'First pass over every move — {done} of {total} positions',
  'review.analyzing.keyMoves': 'Searching the key moves deeper — {done} of {total} positions',
  'review.preliminary': 'Preliminary: some key moves have only the first pass’s quick search.',
  'review.finishKeyMoves': 'Search them deeper',
  'review.offer.title': 'Review this game?',
  'review.offer.body': 'A quick pass over every move fills the graph and the report, then the key moves are searched deeper for a guided review.',
  'review.offer.start': 'Review game',
  'review.offer.dismiss': 'Not now',

  // One sentence per case rather than a "(quick search)" fragment spliced in,
  // so a translation can put the note wherever its grammar wants it.
  'drill.verdict.best': "{guess} is the engine's own move. Solved.",
  'drill.verdict.goodNothing': '{guess} gives up nothing. The engine plays {best}.',
  'drill.verdict.goodNothingQuick': '{guess} gives up nothing (quick search). The engine plays {best}.',
  'drill.verdict.good': '{guess} gives up {lost} points — good enough. The engine plays {best}.',
  'drill.verdict.goodQuick': '{guess} gives up {lost} points (quick search) — good enough. The engine plays {best}.',
  'drill.verdict.better': '{guess} loses {lost} instead of {played} — better, but {best} is the move.',
  'drill.verdict.betterQuick': '{guess} loses {lost} (quick search) instead of {played} — better, but {best} is the move.',
  'drill.verdict.unconsidered': 'The engine did not consider {guess}. It plays {best}.',
  'drill.verdict.stillLoses': '{guess} still loses {lost}. The engine plays {best}.',
  'drill.verdict.stillLosesQuick': '{guess} still loses {lost} (quick search). The engine plays {best}.',

  'gameTag.marathon': 'Marathon',
  'gameTag.marathon.description': 'An unusually long game: {count} moves.',
  'gameTag.closeGame': 'Close game',
  'gameTag.closeGame.description.one': 'Decided by only {count} point.',
  'gameTag.closeGame.description.other': 'Decided by only {count} points.',
  'gameTag.epicComeback': 'Epic comeback',
  'gameTag.epicComeback.description': '{player} won after falling to a {percent}% win rate.',
  'gameTag.missedWin': 'Missed win',
  'gameTag.missedWin.description': '{player} let a {percent}% win rate slip away.',
  'gameTag.rollercoaster': 'Rollercoaster',
  'gameTag.rollercoaster.description': 'The lead changed hands {count} times.',
  'gameTag.perfectPlay': 'Perfect play',
  'gameTag.perfectPlay.description': '{player} played at {percent}% accuracy without a single real mistake.',

  'language.heading': 'Language',
  'language.select': 'Select language',
  // Starts with what the button shows, so a voice command naming the visible
  // code finds it (WCAG 2.5.3). Every catalog keeps {code} first.
  'language.triggerLabel': '{code}, language: {name}',
  'language.triggerTitle': 'Language: {name}',
  'language.name.en': 'English',
  'language.name.zh': 'Chinese (Simplified)',
  'language.name.zh-TW': 'Chinese (Traditional)',
  'language.name.ja': 'Japanese',
  'language.name.ko': 'Korean',
  'language.coverage':
    'Translations cover the welcome question, the phone home screen and the guided review so far. Everything else stays in English for now.',
  'language.draftNote': 'These translations are drafts that native speakers have not reviewed yet.',
  'language.draftShort': 'Draft translation',
  // Only ever shown in English: the app falls back to English exactly when
  // the stored language has no catalog.
  'language.untranslated': '{name} has no translation yet, so the app is shown in English.',
  'language.untranslatedShort': '{name} is not translated yet',

  // Why a key moment mattered (utils/momentExplanation), one whole sentence per
  // case: who plays the line (black/white), what it does (capture/atari), and
  // whether it is the first move (reply/best) or a later one (replyLine/
  // bestLine). {move} is the move played, {best} the engine's choice, {reply}
  // the move of the line that does it, {at} a stone of the group, {count} how
  // many stones and {nth} which move of the line -- words in English, numerals
  // elsewhere, so a translation writes its own counter (3颗, 3子, 3개) and
  // ordinal (第3手). `territory.<color>` is the color the points moved toward.
  'moment.reply.capture.black.one': "After {move}, Black's best reply {reply} captures the white stone at {at}.",
  'moment.reply.capture.black.other': "After {move}, Black's best reply {reply} captures {count} white stones at {at}.",
  'moment.replyLine.capture.black.one':
    "After {move}, Black's best line captures the white stone at {at} on its {nth} move, {reply}.",
  'moment.replyLine.capture.black.other':
    "After {move}, Black's best line captures {count} white stones at {at} on its {nth} move, {reply}.",
  'moment.best.capture.black.one': '{best} captures the white stone at {at} at once.',
  'moment.best.capture.black.other': '{best} captures {count} white stones at {at} at once.',
  'moment.bestLine.capture.black.one':
    "The engine's line from {best} captures the white stone at {at} on its {nth} move, {reply}.",
  'moment.bestLine.capture.black.other':
    "The engine's line from {best} captures {count} white stones at {at} on its {nth} move, {reply}.",
  'moment.reply.atari.black.one': "After {move}, Black's best reply {reply} puts the white stone at {at} in atari.",
  'moment.reply.atari.black.other':
    "After {move}, Black's best reply {reply} puts {count} white stones at {at} in atari.",
  'moment.replyLine.atari.black.one':
    "After {move}, Black's best line puts the white stone at {at} in atari on its {nth} move, {reply}.",
  'moment.replyLine.atari.black.other':
    "After {move}, Black's best line puts {count} white stones at {at} in atari on its {nth} move, {reply}.",
  'moment.best.atari.black.one': '{best} puts the white stone at {at} in atari at once.',
  'moment.best.atari.black.other': '{best} puts {count} white stones at {at} in atari at once.',
  'moment.bestLine.atari.black.one':
    "The engine's line from {best} puts the white stone at {at} in atari on its {nth} move, {reply}.",
  'moment.bestLine.atari.black.other':
    "The engine's line from {best} puts {count} white stones at {at} in atari on its {nth} move, {reply}.",
  'moment.reply.capture.white.one': "After {move}, White's best reply {reply} captures the black stone at {at}.",
  'moment.reply.capture.white.other': "After {move}, White's best reply {reply} captures {count} black stones at {at}.",
  'moment.replyLine.capture.white.one':
    "After {move}, White's best line captures the black stone at {at} on its {nth} move, {reply}.",
  'moment.replyLine.capture.white.other':
    "After {move}, White's best line captures {count} black stones at {at} on its {nth} move, {reply}.",
  'moment.best.capture.white.one': '{best} captures the black stone at {at} at once.',
  'moment.best.capture.white.other': '{best} captures {count} black stones at {at} at once.',
  'moment.bestLine.capture.white.one':
    "The engine's line from {best} captures the black stone at {at} on its {nth} move, {reply}.",
  'moment.bestLine.capture.white.other':
    "The engine's line from {best} captures {count} black stones at {at} on its {nth} move, {reply}.",
  'moment.reply.atari.white.one': "After {move}, White's best reply {reply} puts the black stone at {at} in atari.",
  'moment.reply.atari.white.other':
    "After {move}, White's best reply {reply} puts {count} black stones at {at} in atari.",
  'moment.replyLine.atari.white.one':
    "After {move}, White's best line puts the black stone at {at} in atari on its {nth} move, {reply}.",
  'moment.replyLine.atari.white.other':
    "After {move}, White's best line puts {count} black stones at {at} in atari on its {nth} move, {reply}.",
  'moment.best.atari.white.one': '{best} puts the black stone at {at} in atari at once.',
  'moment.best.atari.white.other': '{best} puts {count} black stones at {at} in atari at once.',
  'moment.bestLine.atari.white.one':
    "The engine's line from {best} puts the black stone at {at} in atari on its {nth} move, {reply}.",
  'moment.bestLine.atari.white.other':
    "The engine's line from {best} puts {count} black stones at {at} in atari on its {nth} move, {reply}.",
  'moment.territory.black.one':
    "The engine's territory estimate moved most in the {region}: about {points} point toward Black.",
  'moment.territory.black.other':
    "The engine's territory estimate moved most in the {region}: about {points} points toward Black.",
  'moment.territory.white.one':
    "The engine's territory estimate moved most in the {region}: about {points} point toward White.",
  'moment.territory.white.other':
    "The engine's territory estimate moved most in the {region}: about {points} points toward White.",
  'moment.region.upperLeft': 'upper left',
  'moment.region.top': 'top',
  'moment.region.upperRight': 'upper right',
  'moment.region.leftSide': 'left side',
  'moment.region.center': 'center',
  'moment.region.rightSide': 'right side',
  'moment.region.lowerLeft': 'lower left',
  'moment.region.bottom': 'bottom',
  'moment.region.lowerRight': 'lower right',
} as const;

export type MessageKey = keyof typeof en;

/** A translation: any subset of the English keys, each falling back to English on its own. */
export type Catalog = Partial<Record<MessageKey, string>>;
