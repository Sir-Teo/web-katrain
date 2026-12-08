// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { UnsavedChangesModal } from '../src/components/UnsavedChangesModal';

const noop = () => undefined;

describe('UnsavedChangesModal', () => {
  it('labels the safe cancel dialog and focuses Cancel by default', () => {
    const html = renderToStaticMarkup(<UnsavedChangesModal onChoice={noop} saveTarget="library" />);

    expect(html).toContain('aria-labelledby="unsaved-changes-title"');
    expect(html).toContain('aria-describedby="unsaved-changes-description"');
    expect(html).toContain('id="unsaved-changes-description"');
    expect(html).toContain('Save it to Library before replacing it?');
    expect(html).toContain('aria-label="Close unsaved changes dialog"');
    expect(html).toContain('autofocus=""');
  });

  it('keeps backdrop clicks as cancel while preserving dialog clicks', () => {
    const onChoice = vi.fn();
    render(<UnsavedChangesModal onChoice={onChoice} saveTarget="library" />);
    const dialog = screen.getByRole('dialog');

    fireEvent.click(dialog);
    fireEvent.click(document.getElementById('unsaved-changes-description')!);
    expect(onChoice).not.toHaveBeenCalled();

    fireEvent.click(dialog.parentElement!);
    expect(onChoice).toHaveBeenCalledTimes(1);
    expect(onChoice).toHaveBeenCalledWith('cancel');
    cleanup();
  });
});
