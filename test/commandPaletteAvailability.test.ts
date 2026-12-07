import { describe, expect, it } from 'vitest';
import { layoutSource, storeSource } from './helpers/sourceFiles';

describe('command palette availability', () => {
  it('uses the same navigation capabilities as the visible board controls', () => {
    const source = layoutSource();

    expect(source).toContain("disabledReason: historyNavigation.back ? undefined : t('palette.reason.noPreviousMove')");
    expect(source).toContain("disabledReason: historyNavigation.forward ? undefined : t('palette.reason.noNextMove')");
    expect(source).toContain("disabledReason: branchInfo.hasBranches ? undefined : t('palette.reason.noBranch')");
    expect(source).toContain("disabledReason: mistakeNavigation.previous ? undefined : t('palette.reason.noEarlierMistake')");
    expect(source).toContain("disabledReason: mistakeNavigation.next ? undefined : t('palette.reason.noLaterMistake')");
  });

  it('offers a way to drop one pinned line without dropping the rest', () => {
    const source = layoutSource();
    const store = storeSource();

    // The palette pinned a line, recalled it, and cleared them all -- nothing
    // in between. A fifth pin you regretted cost you the four you wanted. The
    // store has had unpinVariation(id) and a test for it the whole time, and no
    // surface called it: it was one of 85 store actions and the only one no
    // component could reach that was not reached through analyzeExtra('stop').
    expect(store).toContain('unpinVariation: (id: string) =>');
    expect(source).toContain('unpinVariation: state.unpinVariation,');
    expect(source).toContain('id: `unpin-variation-${pin.id}`');
    expect(source).toContain("label: t('palette.cmd.unpin', { label: pin.label })");
    expect(source).toContain('unpinVariation(pin.id);');

    // Per pin, beside the recall the list already built for each one.
    expect(source).toContain('...pinnedVariations.flatMap((pin) => [');
    expect(source).toContain('id: `recall-variation-${pin.id}`');

    // And clearing them all is still there for when that is what you want.
    expect(source).toContain("id: 'clear-pinned-variations'");
  });

  it('does not offer a no-op finish scoring command outside scoring mode', () => {
    const source = layoutSource();

    expect(source).toContain("disabledReason: scoringMode ? undefined : t('palette.cmd.scoringNotActive')");
  });
});
