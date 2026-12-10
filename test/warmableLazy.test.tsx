// @vitest-environment happy-dom
import React, { Suspense } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import * as dialogChunks from '../src/components/layout/dialogChunks';
import { createWarmableLazy } from '../src/utils/warmableLazy';

afterEach(cleanup);

const Dialog: React.FC<{ title: string }> = ({ title }) => <div data-real="true">{title}</div>;

describe('createWarmableLazy', () => {
  it('renders without suspending once the chunk is warm', async () => {
    const chunk = createWarmableLazy(
      () => Promise.resolve({ Dialog }),
      (module) => module.Dialog,
    );

    expect(chunk.isWarm()).toBe(false);
    await chunk.warm();
    expect(chunk.isWarm()).toBe(true);

    // No Suspense boundary here on purpose. React.lazy would suspend even with
    // its module already imported -- the payload is not initialised until React
    // renders it -- and a committed fallback is what React then throttles, at a
    // measured ~300ms whether the chunk is 7KB or 94KB. Rendering the component
    // itself is what removes the wait, so this must not need a boundary.
    const markup = renderToStaticMarkup(<chunk.Component title="Settings" />);

    expect(markup).toContain('data-real="true"');
    expect(markup).toContain('Settings');
  });

  it('still works through Suspense before warming has finished', () => {
    const chunk = createWarmableLazy(
      () => Promise.resolve({ Dialog }),
      (module) => module.Dialog,
    );

    // A click can beat the warmer. That path is the ordinary lazy one, so it
    // needs a boundary and shows the fallback -- which is why LazyModalFallback
    // still exists.
    const markup = renderToStaticMarkup(
      <Suspense fallback={<div data-fallback="true">Opening…</div>}>
        <chunk.Component title="Settings" />
      </Suspense>
    );

    expect(markup).toContain('data-fallback="true"');
  });

  it('does not change component identity under a mounted dialog', async () => {
    // The choice is frozen per mount. Read at render time instead, a dialog
    // opened before warming resolved would change element type mid-life, and
    // React unmounts and remounts on a changed type -- throwing away whatever
    // someone had typed into it.
    let mounts = 0;
    const Form: React.FC<{ title: string }> = ({ title }) => {
      React.useEffect(() => {
        mounts += 1;
      }, []);
      return <input aria-label={title} defaultValue="" />;
    };
    const chunk = createWarmableLazy(
      () => Promise.resolve({ Form }),
      (module) => module.Form,
    );
    const view = (title: string) => (
      <Suspense fallback={<div>Opening…</div>}>
        <chunk.Component title={title} />
      </Suspense>
    );

    const { findByLabelText, getByLabelText, rerender } = render(view('Name'));
    fireEvent.change(await findByLabelText('Name'), { target: { value: 'half-typed' } });
    await act(async () => {
      await chunk.warm();
    });
    rerender(view('Name'));

    expect(chunk.isWarm()).toBe(true);
    expect((getByLabelText('Name') as HTMLInputElement).value).toBe('half-typed');
    expect(mounts).toBe(1);
  });
});

describe('the warm list of dialog chunks', () => {
  const warmedNames = () => dialogChunks.WARMED_DIALOG_CHUNKS.map((entry) => entry.name);

  it('covers every dialog that was made warmable', async () => {
    // A dialog wired through createWarmableLazy but left out of the list is
    // the worst of both: it still carries the wrapper, and it still opens in
    // ~300ms because nothing ever warms it. Nothing else would notice.
    const dialogs = Object.keys(dialogChunks).filter((name) => name !== 'WARMED_DIALOG_CHUNKS');
    expect(dialogs.length).toBeGreaterThan(10);
    expect([...warmedNames()].sort()).toEqual([...dialogs].sort());

    // And each warmer loads the dialog it is named for.
    for (const entry of dialogChunks.WARMED_DIALOG_CHUNKS) {
      const module = (await entry.load()) as Record<string, unknown>;
      expect(module[entry.name], entry.name).toBeTypeOf('function');
    }
    // Loading every dialog transforms most of the app the first time.
  }, 60_000);

  it('warms the cheapest chunks first', () => {
    // Idle time is not guaranteed to last. Stopping partway should leave the
    // most dialogs ready, not the most bytes fetched.
    const order = warmedNames();

    // The two ends of the range are what matter; the middle is judgement.
    expect(order[0]).toBe('TsumegoFrameModal');
    expect(order[order.length - 1]).toBe('SettingsModal');
    expect(order.indexOf('SettingsModal')).toBeGreaterThan(order.indexOf('CommandPaletteModal'));
    expect(order.indexOf('GameReportModal')).toBeGreaterThan(order.indexOf('PasteSgfModal'));
  });
});
