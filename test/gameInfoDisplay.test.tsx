// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GameInfoPanel } from '../src/components/GameInfoPanel';
import { useGameStore } from '../src/store/gameStore';
import { parseSgf } from '../src/utils/sgf';
import { DESKTOP, PHONE, PHONE_LANDSCAPE, appStylesheet } from './helpers/appStylesheet';
import {
  formatGameInfoPlayer,
  formatGameInfoTitle,
  formatKomiLabel,
  getFirstGameInfoLink,
  getVisibleGameInfoDetails,
  hasGameInfoMetadata,
  readRootInfoValue,
} from '../src/utils/gameInfoDisplay';

describe('game info display helpers', () => {
  it('trims SGF root values and hides empty optional details', () => {
    const details = getVisibleGameInfoDetails({
      EV: ['  Club league  '],
      DT: [''],
      PC: ['   '],
      RE: ['B+R'],
      TM: ['10m + byo-yomi'],
    });

    expect(details).toEqual([
      { key: 'EV', label: 'Event', value: 'Club league' },
      { key: 'RE', label: 'Result', value: 'B+R' },
      { key: 'TM', label: 'Time', value: '10m + byo-yomi' },
    ]);
  });

  it('shows the round and the overtime the file carried', () => {
    // Both survive an export -- the panel simply never rendered them, so a
    // game could be edited and re-saved with a round and a byo-yomi setting
    // its owner never saw. OT sat directly beside a TM that was on screen.
    const details = getVisibleGameInfoDetails({
      EV: ['Difference Engine Cup'],
      RO: ['Final'],
      TM: ['3600'],
      OT: ['5x30 byo-yomi'],
    });

    expect(details.map((detail) => detail.key)).toEqual(['EV', 'RO', 'TM', 'OT']);
    expect(details).toContainEqual({ key: 'RO', label: 'Round', value: 'Final' });
    expect(details).toContainEqual({ key: 'OT', label: 'Overtime', value: '5x30 byo-yomi' });
  });

  it('counts a file that carries only a round as having metadata', () => {
    expect(hasGameInfoMetadata({ RO: ['Semi-final'] })).toBe(true);
    expect(hasGameInfoMetadata({ OT: ['3x30 byo-yomi'] })).toBe(true);
    expect(hasGameInfoMetadata({})).toBe(false);
  });

  it('formats players with rank fallback', () => {
    expect(formatGameInfoPlayer(' Lee Sedol ', ' 9p ', 'Black')).toBe('Lee Sedol (9p)');
    expect(formatGameInfoPlayer('', '1d', 'White')).toBe('White (1d)');
    expect(formatGameInfoPlayer('', '', 'Black')).toBe('Black');
  });

  it('derives a useful title when the SGF has no explicit game name', () => {
    expect(formatGameInfoTitle({ GN: ['  Teaching game  '], PB: ['Black'], PW: ['White'] })).toBe('Teaching game');
    expect(formatGameInfoTitle({ PB: ['Gu Li'], PW: ['Lee Sedol'], EV: ['LG Cup'] })).toBe('Gu Li vs Lee Sedol');
    expect(formatGameInfoTitle({ PB: ['Gu Li'] })).toBe('Gu Li vs White');
    expect(formatGameInfoTitle({ EV: ['Club league'] })).toBe('Club league');
    expect(formatGameInfoTitle({})).toBe('Untitled game');
  });

  it('keeps the mobile edit completion action available while the long form scrolls', async () => {
    const sheet = await appStylesheet();
    useGameStore.getState().loadGame(parseSgf('(;GM[1]SZ[19]PB[Gu Li]PW[Lee Sedol]EV[LG Cup])'));
    render(<GameInfoPanel />);
    try {
      // Reading, there is no header: the section is labelled and the title is
      // the next line.
      expect(screen.queryByText('Editing game info')).toBeNull();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
      });
      const header = screen.getByText('Editing game info').closest<HTMLElement>('.game-info-edit-header')!;
      expect(within(header).getByRole('button', { name: 'Done' })).toBeTruthy();

      // Pinned to the top of the scrolling form wherever the phone shell is
      // up -- a phone upright or on its side, or a window too short for the
      // desktop shell -- so Done is always in reach; in the desktop shell it
      // scrolls with the form.
      const shortWindow = { ...DESKTOP, width: 1280, height: 460 };
      for (const media of [PHONE, PHONE_LANDSCAPE, shortWindow]) {
        expect(sheet.value(header, 'position', media)).toBe('sticky');
        expect(sheet.value(header, 'top', media)).toBe('0');
      }
      expect(sheet.value(header, 'position', DESKTOP)).not.toBe('sticky');
    } finally {
      cleanup();
      useGameStore.getState().resetGame();
    }
  });

  it('detects meaningful metadata beyond default rules', () => {
    expect(hasGameInfoMetadata({ PB: ['  '], PW: [''] })).toBe(false);
    expect(hasGameInfoMetadata({ GN: ['Teaching game'] })).toBe(true);
    expect(hasGameInfoMetadata({ DT: ['2026-05-31'] })).toBe(true);
    expect(hasGameInfoMetadata({ HA: ['2'] })).toBe(true);
  });

  it('normalizes direct root reads and komi display', () => {
    expect(readRootInfoValue({ GN: ['  Title  '] }, 'GN')).toBe('Title');
    expect(readRootInfoValue({}, 'GN')).toBe('');
    expect(formatKomiLabel(6.5001)).toBe('6.5');
    expect(formatKomiLabel(Number.NaN)).toBe('6.5');
  });

  it('extracts safe source links from visible SGF metadata', () => {
    expect(getFirstGameInfoLink({
      PC: ['OGS: https://online-go.com/game/81344851).'],
    })).toEqual({
      href: 'https://online-go.com/game/81344851',
      sourceKey: 'PC',
      sourceLabel: 'Place',
    });

    expect(getFirstGameInfoLink({
      EV: ['https://example.com/event'],
      PC: ['https://online-go.com/game/81344851'],
    })).toEqual({
      href: 'https://example.com/event',
      sourceKey: 'EV',
      sourceLabel: 'Event',
    });

    expect(getFirstGameInfoLink({ PC: ['ftp://example.com/game.sgf'] })).toBeNull();
    expect(getFirstGameInfoLink({ PC: ['not a url'] })).toBeNull();
  });
});
