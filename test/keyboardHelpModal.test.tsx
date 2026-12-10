// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { KeyboardHelpModal } from '../src/components/KeyboardHelpModal';
import { filterKeyboardReferenceItems } from '../src/utils/keyboardHelp';
import { applyAppStylesheets } from './helpers/happyDomStylesheets';
import { resetViewport, setViewport } from './helpers/viewport';
import { declaredValue } from './helpers/stylesheetRules';

let removeStylesheets: () => void;
beforeAll(() => {
  removeStylesheets = applyAppStylesheets();
});
afterAll(() => removeStylesheets());
afterEach(() => {
  cleanup();
  resetViewport();
});

describe('KeyboardHelpModal', () => {
  it('leads with the input every user has, not the one almost none do', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal onClose={() => undefined} />);

    // These two stack on a phone, so ordering decided what a touch user saw
    // first — and it was gamepad bindings. Everyone has a pointer or a touch
    // screen; almost nobody has a controller plugged in.
    expect(html.indexOf('data-keyboard-help-pointer="true"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-keyboard-help-pointer="true"')).toBeLessThan(
      html.indexOf('data-keyboard-help-gamepad="true"')
    );
  });

  it('hides the keys-only close hint where there are no keys', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal onClose={() => undefined} />);

    // The footer names two keys a touch device does not have; the X beside the
    // title is the way out there. mobile-shortcut-hint is how the rest of the
    // app already drops keyboard hints on mobile.
    expect(html).toMatch(/class="mobile-shortcut-hint[^"]*"[^>]*>\s*<span[^>]*>\s*Press/);
  });

  it('includes gamepad controls alongside keyboard shortcuts', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal onClose={() => undefined} />);

    expect(html).toContain('data-keyboard-help-gamepad="true"');
    expect(html).toContain('Gamepad');
    // The D-pad and both sticks share one row: getGamepadNavigationInput maps all
    // three to the same back/forward/branchPrev/branchNext commands.
    expect(html).toContain('D-pad / either stick');
    expect(html).not.toContain('Right stick');
    expect(html).toContain('Back/forward 10 moves');
    expect(html).toContain('Select / Start');
  });

  it('documents board and move-tree wheel navigation', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal onClose={() => undefined} />);

    expect(html).toContain('data-keyboard-help-pointer="true"');
    expect(html).toContain('Touch / Trackpad / Mouse');
    expect(html).toContain('Pinch');
    expect(html).toContain('Zoom the board on touch screens');
    expect(html).toContain('Previous/next move over the board or move tree');
    expect(html).toContain('Shift + wheel');
    expect(html).toContain('Previous/next mistake over the board or move tree');
  });

  it('filters pointer and gamepad references with the shortcut query', () => {
    const references = [
      { control: 'Pinch', action: 'Zoom the board on touch screens' },
      { control: 'Wheel', action: 'Previous/next move over the board' },
    ];

    expect(filterKeyboardReferenceItems(references, 'wheel move')).toEqual([references[1]]);
    expect(filterKeyboardReferenceItems(references, 'save')).toEqual([]);
  });

  it('uses one explicit clear action for shortcut search', () => {
    const { container } = render(<KeyboardHelpModal onClose={() => undefined} />);
    const search = container.querySelector<HTMLInputElement>('[data-keyboard-help-search="true"]')!;
    expect(screen.queryByRole('button', { name: 'Clear shortcut search' })).toBe(null);

    fireEvent.change(search, { target: { value: 'undo' } });
    const clear = screen.getAllByRole('button', { name: 'Clear shortcut search' });
    expect(clear).toHaveLength(1);
    fireEvent.click(clear[0]!);
    expect(search.value).toBe('');
  });

  it('stylesheet rule: the browser does not add a second clear button to the search', () => {
    // A search field gets the browser's own clear control in Chrome and Safari;
    // with the dialog's button beside it there were two. happy-dom applies no
    // browser pseudo-elements, so this is read off the stylesheet.
    expect(declaredValue("[data-keyboard-help-search='true']::-webkit-search-cancel-button", 'display')).toBe('none');
  });

  it('keeps the narrow-screen customize action compact and accessible', () => {
    // The label sheds across the whole phone range, not just below 360px: at
    // 375px and 390px it squeezed the dialog's own title into an ellipsis, and
    // 414px and 430px had no slack left for a longer localised title. The
    // threshold is in `em` so a reader's larger text compacts it sooner.
    const at = (width: number) => {
      cleanup();
      setViewport(width, 800);
      const { container } = render(
        <KeyboardHelpModal onClose={() => undefined} onOpenShortcutSettings={() => undefined} />,
      );
      const customize = container.querySelector<HTMLElement>('[data-keyboard-help-customize="true"]')!;
      return {
        customize,
        label: getComputedStyle(container.querySelector('.keyboard-help-customize-label')!).display,
        width: getComputedStyle(customize).width,
        title: getComputedStyle(container.querySelector('.keyboard-help-title')!).fontSize,
      };
    };

    const desktop = at(1024);
    expect(desktop.label).not.toBe('none');
    expect(desktop.customize.getAttribute('aria-label')).toBe('Customize keyboard shortcuts');

    for (const phone of [430, 414, 390, 375]) {
      const narrow = at(phone);
      expect(narrow.label, `${phone}px`).toBe('none');
      expect(narrow.width, `${phone}px`).toBe('44px');
      // Still named once the label is gone.
      expect(narrow.customize.getAttribute('aria-label')).toBe('Customize keyboard shortcuts');
      expect(narrow.title, `${phone}px`).toBe('18px');
    }
    // Below 360px the title itself steps down.
    expect(at(320).title).toBe('16px');
  });

  it('keeps its title legible when the reader enlarges their text', () => {
    // The header compacts below 360px, but a viewport threshold cannot know the
    // text is twice as large: at 200% on a 375px phone the controls held their
    // full width and squeezed the title to 7px of the 161px it needed. The
    // title takes the room left over and ellipsises; the controls keep theirs.
    const { container } = render(
      <KeyboardHelpModal onClose={() => undefined} onOpenShortcutSettings={() => undefined} />,
    );
    const title = container.querySelector('#keyboard-help-title')!;
    expect(title.classList.contains('truncate')).toBe(true);
    expect(title.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']));
    const controls = container.querySelector('[data-keyboard-help-customize="true"]')!.parentElement!;
    expect(controls.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'shrink-0']));
    expect(controls.parentElement).toBe(title.parentElement!.parentElement);
  });
});
