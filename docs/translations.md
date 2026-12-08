# Translations

A small message layer in `src/i18n/` with partial Simplified Chinese,
Traditional Chinese, Japanese and Korean, covering the path a newcomer walks
first (choosing a level, starting a game, and reviewing it), the board screen
around it on phone and desktop, and Settings. Everything else is English.

## Status

Every translation is a **draft**, written without a native speaker and not yet
reviewed. Never call it native, fluent or professional; the language pickers say
"draft". When a reviewer signs off a locale, update its row and its catalog's
header comment; once all are reviewed, remove `language.draftNote` and
`language.draftShort`.

| Locale | Language | Status |
| --- | --- | --- |
| `en` | English | Source |
| `zh` | 简体中文 | Draft |
| `zh-TW` | 繁體中文 | Draft |
| `ja` | 日本語 | Draft |
| `ko` | 한국어 | Draft |

## Coverage

On first visit, with no stored setting, the app picks the first of
`navigator.languages` it has a catalog for (`detectBrowserLocale`); a stored
choice always wins. Settings and the language pickers say which parts are
translated (`language.coverage`) and that they are drafts.

| Surface | Where | State |
| --- | --- | --- |
| Welcome question | `FirstRunChooser`, `utils/firstRun.ts` | Translated |
| Phone home screen | `MobileHome` | Translated |
| Language pickers | `LanguageSwitcher`, Settings | Translated |
| Desktop header and its menus | `DesktopDashboard` header, File / Study / Help / View menus, engine popover; `dashboard/studyMenu.ts` | Translated |
| New game dialog | `NewGameModal`, `BotPersonaPicker` | Translated, with the AI strategies, bot cards, rule summaries and the generated-position summary; bot names stay as they are |
| Guided review | `GuidedReviewCard`, `utils/momentExplanation.ts` (whole-sentence templates per case) | Translated |
| Game report, on screen and printed | `GameReportModal`, `utils/gameReport.ts` | Translated; the report guide's long definitions and the time-pressure notes are English, marked `lang="en"` |
| Mistake drill | the chip and board marks in `GoBoard`, `utils/mistakeDrill.ts` | Translated |
| Engine status | the pill, the state · backend chip and its tooltip (`utils/engineStatusSummary.ts`), the status text in `Layout` | Translated; backend and model names and the worker's own fallback note stay as reported |
| Settings | `SettingsModal` and the panels it renders (`LocalEngineSettings`, `ModelTierPicker`, `AnalysisModelNotice`, `ShortcutSettingsPanel`); theme names; `utils/settingsSearch.ts`; command names and categories in `utils/shortcuts.ts` | Translated; search matches the English labels as well as the shown language. Model, backend and file names, and the model upload, download and bridge errors from `utils/`, stay English |
| Desktop board column | `DesktopDashboard` below the header: game strip, navigation bar, analysis sidebar, start strip; the swing summary (`utils/territorySwing.ts`) | Translated; the sidebar's game info, move tree, graph, candidate list, notes and timer panels are English |
| Analysis sidebar controls, both shells | `AnalysisExperienceToggle`, `ReviewGameEntry`, `TenukiRow` (`utils/tenukiValue.ts`), `RememberPositionButton` | Translated; an engine error in the play-elsewhere row is shown as reported |
| Phone and tablet top bar, menu and tabs | `TopControlBar` and its Tools sheet, `MenuDrawer`, `MobileTabBar` | Translated |

Still English, each a follow-up:

- the phone and tablet bottom control bar (`BottomControlBar`): pass,
  navigation, branch and mistake buttons and its More menu;
- the analysis sidebar's panels: game info (`GameInfoPanel`), move tree
  (`MoveTree`), graph (`ScoreWinrateGraph`), candidate list
  (`CandidateMoveList`), notes (`NotesPanel`) and timer (`Timer`), which both
  shells share;
- command names in the command palette and keyboard help, which can show
  `shortcutLabel()` from `utils/shortcuts.ts` as the Settings shortcut list does;
- `selectSwingSummary` in `store/derivedSelectors.ts`, which still builds the
  English swing summary; the dashboard uses `summarizeSwing` from
  `utils/territorySwing.ts` instead;
- other dialogs (library, photo board, paste, keyboard help, about), toasts and
  the command palette.

Go terms:

| | Go | Black | White | Ko | Points | Handicap game | Dan | Kyu | Ranks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| zh | 围棋 | 黑 | 白 | 打劫 | 目 | 让子 | 段 | 级 | 5级, 1段 |
| zh-TW | 圍棋 | 黑 | 白 | 打劫 | 目 | 讓子 | 段 | 級 | 5級, 1段 |
| ja | 囲碁 | 黒 | 白 | コウ | 目 | 置き碁 | 段 | 級 | 5級, 1段 |
| ko | 바둑 | 흑 | 백 | 패 | 집 | 접바둑 | 단 | 급 | 5급, 1단 |

## How it works

- `messages/en.ts` is the source: flat `key → string` with `{name}`
  placeholders. Its keys define `MessageKey`, and placeholders are typed from the
  English string.
- `messages/<locale>.ts` is a partial `Catalog`; a missing key falls back to
  English.
- `translate(locale, key, params?)` is pure. `useT()` binds it to the rendered
  locale and adds `t.plural`, `t.list`, `t.sentences` and `t.sentenceGap`. An
  unfilled placeholder stays visible as `{name}`.
- Plurals are `foo.one` / `foo.other`, chosen with `Intl.PluralRules`; zh, ja and
  ko give only `.other`. English lists keep the app's "41, 43 and 45"; others use
  `Intl.ListFormat`. Chinese and Japanese join sentences without a space.
- English ships in the main bundle; each other catalog is a ~27 KB compressed
  chunk, requested by `main.tsx` before the first render. Until it arrives the
  app renders English, and `<html lang>` follows what is on screen. A failed
  load is retried on the next pick or visit.
- A stored language with no catalog (older versions offered thirteen) is kept,
  and the app says it is shown in English. The pickers offer only
  `SWITCHER_LOCALE_OPTIONS`.

## Adding a string

1. Add the key and English text to `messages/en.ts`, named by surface and role
   (`home.action.library`).
2. Add it to every catalog with the same placeholders; `test/i18nCatalogs.test.ts`
   checks keys, placeholders and coverage.
3. Use `const t = useT()` in components, or pass the locale to `translate`.
4. Counts: `your.key.one` and `.other` in English, `.other` only for zh, zh-TW, ja
   and ko; call `t.plural`.
5. Keep whole sentences in one string; never assemble a sentence from
   translated pieces. In Korean, avoid a particle right after a placeholder.

English copy keeps the app's rules: American spelling (`test/copyDialect.test.ts`)
and toast punctuation (`test/notificationCopy.test.ts`).

## Adding a locale

1. Create `messages/<locale>.ts` exporting a `Catalog`, headed with a draft
   notice.
2. Add it to `TranslatedLocaleId` and `CATALOG_LOADERS` in `translate.ts`; it
   must already be an `AppLocaleId` with an `APP_LOCALE_OPTIONS` entry.
3. Add `language.name.<locale>` to every catalog.
4. Register it in `test/i18nCatalogs.test.ts`, add a surface test in
   `test/i18nSurfaces.test.tsx`, and update the locale lists in the switcher
   tests and `scripts/check-viewports.mjs`.
5. Add a status row.

## For reviewers

- **All**: the move-quality ladder (`moveQuality.label.*`,
  `moveQuality.heading.*`), the mode names (`firstRun.layout.*`,
  `firstRun.analysis.*`), the drill verdicts (`drill.verdict.*`), the report's
  phase names and legend (`report.phase.*`, `report.legend.*`) and the engine
  reasons (`engine.reason.*`).
- **zh**: 缓手 / 失误 / 恶手 as the lower bands; 界面 for "layout"; 教练式分析;
  拍照识谱.
- **zh-TW**: 覆盤 or 復盤 for "review"; 棋士; 手把導覽; 拍照識譜.
- **ja**: 疑問手 / 悪手 / 大悪手; 対局の検討; 正確度; the badge 復習 {count};
  級位者 / 有段者.
- **ko**: 완착 / 실착 / 악수; 급수자 / 유단자; the verdict pattern "{guess} — …";
  두 집 만들기; 사진으로 바둑판 인식.
