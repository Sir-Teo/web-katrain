// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackDialog } from '../src/components/FeedbackDialog';
import { feedbackIssueUrl, formatFeedback } from '../src/utils/feedback';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('feedback', () => {
  it('shows what goes along, and leaves it out when asked', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Test/1', clipboard: { writeText } });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    render(<FeedbackDialog onClose={() => undefined} />);

    const copy = screen.getByRole('button', { name: 'Copy text' });
    expect((copy as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.change(screen.getByLabelText('What got in the way, or felt wrong?'), { target: { value: 'The card hid the board.' } });
    expect(document.querySelector('[data-feedback-details]')!.textContent).toContain('Test/1');
    fireEvent.click(copy);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Copied.'));
    expect(writeText.mock.calls[0]![0]).toMatch(/^What got in the way:\nThe card hid the board\.\n\nDetails:\nApp: /);

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText.mock.calls[1]![0]).toBe('What got in the way:\nThe card hid the board.');
    const href = new URL((screen.getByRole('link') as HTMLAnchorElement).href);
    expect([href.hostname, href.searchParams.get('body')]).toEqual(['github.com', 'What got in the way:\nThe card hid the board.']);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps a long report within what GitHub accepts', () => {
    const text = formatFeedback({ doing: 'x'.repeat(20_000), problem: '' }, null);
    expect(new URL(feedbackIssueUrl(text)).searchParams.get('body')).toHaveLength(4000);
  });
});
