import React from 'react';
import { BOT_PERSONAS, type BotPersona, type BotPersonaTraits } from '../data/botPersonas';
import { en } from '../i18n/messages/en';
import type { PlainMessageKey, Translator } from '../i18n/translate';
import { useT } from '../i18n/useT';

interface BotPersonaPickerProps {
  selectedId: string | null;
  onSelect: (persona: BotPersona) => void;
}

const TRAIT_KEYS: ReadonlyArray<keyof BotPersonaTraits> = ['reading', 'fighting', 'territory', 'risk'];

/**
 * A persona's text from the catalog, or the persona's own English for one
 * added without a key: a missing translation must not blank the card.
 */
const personaText = (t: Translator, key: string, english: string): string =>
  Object.prototype.hasOwnProperty.call(en, key) ? t(key as PlainMessageKey) : english;

/** The rank chip: 15k / 1d in English, 15级 / 1段 and so on elsewhere. */
const formatPersonaRank = (t: Translator, rankKyu: number): string => {
  const rounded = Math.round(rankKyu);
  return rounded >= 1 ? t('level.kyuShort', { count: rounded }) : t('level.danShort', { count: 1 - rounded });
};

const TraitBar: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="flex items-center gap-2">
    <span className="w-16 shrink-0 text-[0.625rem] uppercase tracking-wide text-[var(--ui-text-faint)]">{label}</span>
    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--ui-surface-2)]">
      <span
        className="block h-full rounded-full bg-[var(--ui-accent)]"
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </span>
  </div>
);

export const BotPersonaPicker: React.FC<BotPersonaPickerProps> = ({ selectedId, onSelect }) => {
  const t = useT();
  /**
   * Weakest first. The list was in declaration order, which ran 15k, 7k, 1d,
   * then 9d -- so the strongest bot in the app sat fourth, and 3k bots came
   * after 3d ones. Someone choosing an opponent is scanning for a rank near
   * their own, and that only works if the ranks are in order.
   *
   * The sort is stable, so bots that share a rank keep the order they are
   * declared in.
   */
  const ordered = React.useMemo(
    () => [...BOT_PERSONAS].sort((a, b) => b.rankKyu - a.rankKyu),
    []
  );
  const selected = ordered.findIndex(persona => persona.id === selectedId);
  const onArrowKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown': next = (index + 1) % ordered.length; break;
      case 'ArrowLeft':
      case 'ArrowUp': next = (index + ordered.length - 1) % ordered.length; break;
      case 'Home': next = 0; break;
      case 'End': next = ordered.length - 1; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    buttons?.[next]?.focus();
    onSelect(ordered[next]!);
  };
  return (
    <div className="grid grid-cols-2 gap-2 bot-roster" role="radiogroup" aria-label={t('newGame.chooseBot')}>
      {ordered.map((persona, index) => {
        const active = index === selected;
        const styleLabel = persona.styleTags.map((tag) => personaText(t, `bot.tag.${tag}`, tag)).join(' · ');
        return (
          <button
            key={persona.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-describedby={active ? 'selected-persona-detail' : undefined}
            tabIndex={index === Math.max(0, selected) ? 0 : -1}
            onKeyDown={event => onArrowKey(event, index)}
            onClick={() => onSelect(persona)}
            className={[
              'min-h-16 min-w-0 rounded-lg border p-2 text-left transition-colors',
              active
                ? 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]'
                : 'border-[var(--ui-border)] bg-[var(--ui-surface)] hover:bg-[var(--ui-surface-2)]',
            ].join(' ')}
          >
            <span className="flex min-w-0 items-baseline justify-between gap-1">
              <span className="truncate font-semibold text-[var(--ui-text)]">{persona.name}</span>
              <span className="shrink-0 rounded-full border border-[var(--ui-border)] px-2 py-0.5 font-mono text-[0.6875rem] text-[var(--ui-text-muted)]">
                {formatPersonaRank(t, persona.rankKyu)}
              </span>
            </span>
            <span
              className="mt-1 block truncate text-[0.6875rem] text-[var(--ui-text-muted)]"
              title={styleLabel}
            >
              {styleLabel}
            </span>
          </button>
        );
      })}
      {ordered[selected] && (
        <div
          className="col-span-2 rounded-lg bg-[var(--ui-accent-soft)] p-3"
          id="selected-persona-detail"
          style={{ gridRow: Math.floor(selected / 2) + 2 }}
        >
          <p className="text-xs leading-5 text-[var(--ui-text-muted)]">
            {personaText(t, `bot.blurb.${ordered[selected].id}`, ordered[selected].blurb)}
          </p>
          <div className="mt-2 grid gap-1">
            {TRAIT_KEYS.map((key) => (
              <TraitBar key={key} label={t(`bot.trait.${key}`)} value={ordered[selected]!.traits[key]} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
