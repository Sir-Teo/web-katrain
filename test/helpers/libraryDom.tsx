import type { ComponentProps } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { LibraryPanel } from '../../src/components/LibraryPanel';
import type { LibraryItem } from '../../src/utils/library';

/*
 * The Library panel rendered into happy-dom over a library of the test's
 * choosing. happy-dom has no IndexedDB, so the library lives where the app
 * falls back to keeping it, in localStorage; marking the bundled games as
 * already offered keeps them out, so an empty list stays empty.
 */

const LIBRARY_KEY = 'web-katrain:library:v1';
const PRELOADED_VERSION_KEY = 'web-katrain:library_preloaded_version:v1';

/** Replace the stored library before the panel loads it. */
export const storeLibrary = (items: LibraryItem[]) => {
  window.localStorage.setItem(LIBRARY_KEY, JSON.stringify(items));
  window.localStorage.setItem(PRELOADED_VERSION_KEY, '999');
};

type PanelProps = ComponentProps<typeof LibraryPanel>;

export const renderLibraryPanel = async (items: LibraryItem[], props: Partial<PanelProps> = {}) => {
  storeLibrary(items);
  const callbacks = {
    onClose: vi.fn(),
    onLoadSgf: vi.fn(() => true),
    onToast: vi.fn(),
    getCurrentSgf: () => '(;GM[1]FF[4]SZ[19])',
  };
  const all = { open: true, ...callbacks, ...props } as PanelProps;
  const view = render(<LibraryPanel {...all} />);
  await waitFor(() => {
    const busy = view.container.querySelector('[aria-busy="true"]');
    if (busy || /Loading library/i.test(view.container.textContent ?? '')) throw new Error('the library is loading');
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { ...view, ...callbacks, props: all };
};
