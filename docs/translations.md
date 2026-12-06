# Translations

A small message layer in `src/i18n/` with partial Simplified Chinese,
Traditional Chinese, Japanese and Korean, covering the path a newcomer walks
first. Everything else is English.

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

Translated: the welcome question (`FirstRunChooser`, `src/utils/firstRun.ts`),
the phone home screen (`MobileHome`), the guided review (`GuidedReviewCard`) and
the language pickers, with their aria-labels and titles. `data-*` hooks stay as
they are.

Still English, each a follow-up:

- the guided review's move explanations (`momentExplanation.ts`), built from
  sentence fragments; translating them needs whole-sentence templates. They are
  marked `lang="en"`;
- the engine status line outside the home screen, the mistake drill, and the
  game report (`describeGameTag(tag, locale)` is ready for it);
- the rest of Settings, the menu, the desktop dashboard and other dialogs.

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
- English ships in the main bundle; each other catalog is a ~4 KB compressed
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
  `firstRun.analysis.*`) and the drill verdicts (`drill.verdict.*`).
- **zh**: 缓手 / 失误 / 恶手 as the lower bands; 界面 for "layout"; 教练式分析;
  拍照识谱.
- **zh-TW**: 覆盤 or 復盤 for "review"; 棋士; 手把導覽; 拍照識譜.
- **ja**: 疑問手 / 悪手 / 大悪手; 対局の検討; 正確度; the badge 復習 {count};
  級位者 / 有段者.
- **ko**: 완착 / 실착 / 악수; 급수자 / 유단자; the verdict pattern "{guess} — …";
  두 집 만들기; 사진으로 바둑판 인식.
