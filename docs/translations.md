# Translations

The app has a small message layer in `src/i18n/` and partial translations
into Simplified Chinese, Traditional Chinese, Japanese and Korean. They cover
the path a newcomer walks first. Everything else is still English.

## Status

Every translation here is a **draft**. It was written without a native
speaker and no native speaker has reviewed it yet. Do not describe it as
native, fluent or professional anywhere, in the app or outside it. The
Settings language row and the phone menu say "draft" next to the picker.

| Locale | Language | Status |
| --- | --- | --- |
| `en` | English | Source text |
| `zh` | 简体中文 | Draft — needs native-speaker review |
| `zh-TW` | 繁體中文 | Draft — needs native-speaker review |
| `ja` | 日本語 | Draft — needs native-speaker review |
| `ko` | 한국어 | Draft — needs native-speaker review |

When a reviewer signs off on a locale, update its row and the doc comment
at the top of its catalog file. Once every offered locale is reviewed,
remove `language.draftNote` and `language.draftShort`.

## What is translated

- **Welcome question** (`FirstRunChooser`, the option copy in
  `src/utils/firstRun.ts`, and the toast that confirms the choice).
- **Phone home screen** (`MobileHome`). This includes the quick-new-game
  warning, the practice badge and the library row details it shows.
- **Guided review** (`GuidedReviewCard`): the summary, the prompts, the
  verdicts, the engine line, the finish screen, the progress screen and
  the game tags it lists.
- **The language pickers**: the top-bar switcher, the Settings row and the
  phone menu's row.

Aria-labels and titles are translated with the visible text. The `data-*`
attributes, which tests and scripts use as hooks, stay as they are.

Go terms follow each language's usual words:

| | Go | Black | White | Ko | Points | Handicap game | Dan | Kyu | Ranks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| zh | 围棋 | 黑 | 白 | 打劫 | 目 | 让子 | 段 | 级 | 5级, 1段 |
| zh-TW | 圍棋 | 黑 | 白 | 打劫 | 目 | 讓子 | 段 | 級 | 5級, 1段 |
| ja | 囲碁 | 黒 | 白 | コウ | 目 | 置き碁 | 段 | 級 | 5級, 1段 |
| ko | 바둑 | 흑 | 백 | 패 | 집 | 접바둑 | 단 | 급 | 5급, 1단 |

### Still in English

These are left in English on purpose. Each one is a follow-up, not an
oversight:

- **The move explanations in the guided review** (`src/utils/momentExplanation.ts`).
  They are built from sentence fragments ("Black's move here lost …" plus a
  reason, plus a suggestion). Translating them means rebuilding each
  sentence from whole templates, and a half-translated sentence is worse
  than an English one. While the rest of the card is translated, the
  explanation is marked `lang="en"` so a screen reader reads it in English.
- **The engine status line** used outside the home screen
  (`engineStatusSummary`). The home screen translates the four states it
  shows itself.
- **The mistake drill** prompts and reveals outside the guided review.
- **The game report** (`GameReportModal`). It still shows the English tag
  names and descriptions. `describeGameTag(tag, locale)` is ready for it.
- **The rest of Settings, the menu, the desktop dashboard and every other
  dialog.** The Settings and menu rows that name modes ("Simple", "Pro",
  "Coach") are still English, while the welcome question translates those
  names. A reader can see both forms until those surfaces are translated.

## How it works

- `src/i18n/messages/en.ts` is the source catalog: a flat
  `key -> English string` object with `{name}` placeholders. Its keys
  define `MessageKey`. The types of the placeholders come from the English
  string, so `t('review.moveNumber')` without `{ number }` does not compile.
- `src/i18n/messages/<locale>.ts` holds a `Catalog`, which is a
  `Partial<Record<MessageKey, string>>`. Any key it leaves out falls back to
  English, one key at a time.
- `translate(locale, key, params?)` in `src/i18n/translate.ts` is pure and
  can be used outside React. A placeholder with no value stays visible as
  `{name}`, so the bug shows instead of being hidden.
- `useT()` in `src/i18n/useT.ts` reads `settings.appLocale` from the store
  and returns a translator bound to the rendered locale. It has `t(key,
  params)`, `t.plural(base, count, params)`, `t.list(items)`,
  `t.sentences(...parts)`, `t.sentenceGap` and `t.locale`.
- **Plurals** are flat key pairs, `foo.one` and `foo.other`. The form is
  chosen with `Intl.PluralRules`. Chinese, Japanese and Korean have one
  form, so their catalogs only give `.other`. If a catalog is missing the
  form its language needs, the English pair is used with English rules,
  never "1 moments".
- **Lists**: English keeps the app's own style, "41, 43 and 45", with no
  serial comma. Other languages use `Intl.ListFormat`.
- **Sentence joins**: Chinese and Japanese put no space after the period
  (`。`). Korean and English do.

### Loading

English ships in the main bundle. Each other catalog is a separate chunk
loaded with a dynamic `import()`. Each is 10 to 12 KB (about 4 KB
compressed), and a reader of one language should not download the other
three. The split costs little code: one loader per locale and a version
counter that re-renders when a catalog arrives.

- `main.tsx` starts downloading the stored locale's catalog before the
  first render, so a returning reader's language usually arrives with the
  app. Nothing waits on it.
- Until the catalog arrives, the app renders English.
  `resolveRenderedLocale(stored)` returns the locale actually on screen, and
  `<html lang>` and `data-locale` are set from it. The page never claims a
  language that it is not showing.
- A failed load (for example, offline before the chunk was ever cached) is
  logged and not remembered. The next pick in a switcher, or the next
  visit, tries again. The service worker caches the chunk once it has been
  used, like any other bundle.

### A stored language with no translation

Earlier versions offered thirteen languages in the switcher. Choosing one
only set `<html lang>`. A stored value such as `fr` or `de` is still
accepted:

- It loads without error and is **kept** in settings, not rewritten to
  `en`. When a French catalog ships, that reader gets it with no action.
- The app renders English, and `<html lang>` and `data-locale` say `en`.
- Every switcher shows **English** as the selected language. It does not
  pretend French is active.
- The top-bar switcher's tooltip, the Settings note and the phone menu say
  so: "French has no translation yet, so the app is shown in English."
- Picking any offered language replaces the stored value.

The switchers offer only `SWITCHER_LOCALE_OPTIONS` (en, zh, zh-TW, ja, ko,
from `src/utils/locales.ts`). `APP_LOCALE_OPTIONS` is still the list of
values a stored setting may hold.

## Adding a string

1. Add the key and its English text to `src/i18n/messages/en.ts`. Use
   `{name}` for anything filled in at runtime. Name keys after the surface
   and role, for example `home.action.library` or `review.prompt`.
2. Add the same key to every catalog in `src/i18n/messages/`, with exactly
   the same placeholders. The catalog test fails if a covered surface is
   missing a key or a placeholder does not match.
3. In a component, call `const t = useT()`, then `t('your.key', { name })`.
   Outside React, pass the locale through and call `translate(locale, key,
   params)`. Shared helpers here take an optional `locale` that defaults to
   `'en'`, so existing callers keep their English output.
4. For a count, add `your.key.one` and `your.key.other` to English and only
   the forms each language needs to the others (`.other` for zh, zh-TW, ja
   and ko). Call `t.plural('your.key', count, { count })`.
5. If you hold a key in a variable of type `MessageKey`, `t` cannot check
   its placeholders. Type the variable `PlainMessageKey` (keys with no
   placeholders) or pass the parameters at the call site.
6. Keep whole sentences in one string. Never build a translated sentence
   from separately translated pieces. Word order differs, and Korean
   particles depend on the word before them. In Korean, avoid putting a
   particle right after a placeholder that may end in either a vowel or a
   consonant.

English copy still follows the app's rules: American spelling (checked by
`test/copyDialect.test.ts`) and toast punctuation (checked by
`test/notificationCopy.test.ts`).

## Adding a locale

1. Create `src/i18n/messages/<locale>.ts` exporting a `Catalog` as its
   default. Start the file with a comment saying the translation is a draft
   until a native speaker has reviewed it.
2. Add the locale to `TranslatedLocaleId` and a loader to `CATALOG_LOADERS`
   in `src/i18n/translate.ts`. The id must already be an `AppLocaleId` in
   `src/types.ts`, with an entry in `APP_LOCALE_OPTIONS`.
3. Add `language.name.<locale>` to English and to every catalog, so each
   picker can name the new language in the current UI language.
4. Add the catalog to `CATALOGS` in `test/i18nCatalogs.test.ts`. Its tests
   then check keys, placeholders and coverage. Add a rendered-surface test
   in `test/i18nSurfaces.test.tsx`, and update the locale lists the
   switcher tests and `scripts/check-viewports.mjs` expect.
5. Add a row to the status table above, marked as a draft.

## For reviewers

Useful places to start, by locale. The keys are in the catalog files.

- **All**: the move-quality scale (`moveQuality.label.*` and
  `moveQuality.heading.*`). It should read as a natural ladder from best to
  worst. Also check the mode names in `firstRun.layout.*` and
  `firstRun.analysis.*`, and the engine verdicts in `drill.verdict.*`.
- **zh**: 缓手 / 失误 / 恶手 as the three lower bands; 界面 for "layout";
  教练式分析 for "coach analysis"; 拍照识谱 for "Photo Board".
- **zh-TW**: 覆盤 versus 復盤 for "review"; 棋士 for "player"; 手把導覽 for
  gamepad navigation; 拍照識譜.
- **ja**: 疑問手 / 悪手 / 大悪手 as the three lower bands; 対局の検討 for
  "Game review"; 正確度 for "accuracy"; the badge 復習 {count}; 級位者 /
  有段者 in the welcome question.
- **ko**: 완착 / 실착 / 악수 as the three lower bands; 급수자 / 유단자; the
  verdict pattern "{guess} — …", which avoids a particle after a move
  name; 두 집 만들기 for "making eyes"; 사진으로 바둑판 인식 for
  "Photo Board".
