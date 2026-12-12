import React from 'react';
import {
  FaBook,
  FaInfoCircle,
  FaProjectDiagram,
  FaThLarge,
} from 'react-icons/fa';
import { useT } from '../../i18n/useT';
import { mobileTabId, tabPanelId, type MobileTab } from './mobileTabs';

export type { MobileTab } from './mobileTabs';

interface MobileTabBarProps {
  activeTab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
  commentBadge?: number;
  hasControlBarAbove?: boolean;
}

interface TabConfig {
  id: MobileTab;
  label: string;
  icon: React.ReactNode;
}

export const MobileTabBar: React.FC<MobileTabBarProps> = ({
  activeTab,
  onTabChange,
  commentBadge,
  hasControlBarAbove,
}) => {
  const t = useT();
  const [pointerFocusedTab, setPointerFocusedTab] = React.useState<MobileTab | null>(null);

  /**
   * Arrow keys move between tabs, Home and End jump to the ends.
   *
   * A `role="tablist"` is expected to be one stop in the tab order, with the
   * arrows moving inside it -- so the roving `tabIndex` below and this handler
   * are two halves of one pattern, and neither works alone. Without them all
   * four tabs sat in the tab sequence and the arrows did nothing, which is the
   * shape of a group of buttons wearing tab roles.
   *
   * Selection follows focus, which the practices allow when switching is cheap
   * and every panel is already mounted. Ported from web-xiangqi's
   * `handleTablistKeyDown`; the two should stay the same.
   */
  const handleTabListKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    const { key } = event;
    if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') return;
    const tabButtons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'),
    );
    const from = tabButtons.indexOf(document.activeElement as HTMLButtonElement);
    if (from === -1) return;
    const next = key === 'Home'
      ? 0
      : key === 'End'
        ? tabButtons.length - 1
        : (from + (key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length;
    event.preventDefault();
    tabButtons[next].focus();
    tabButtons[next].click();
  }, []);
  const tabs: TabConfig[] = [
    {
      id: 'board',
      label: t('mobileTab.board'),
      icon: <FaThLarge size={18} />,
    },
    {
      id: 'tree',
      label: t('mobileTab.tree'),
      icon: <FaProjectDiagram size={18} />,
    },
    {
      id: 'info',
      label: t('mobileTab.info'),
      icon: <FaInfoCircle size={18} />,
    },
  ];

  tabs.push({
    id: 'library',
    label: t('mobileTab.library'),
    icon: <FaBook size={18} />,
  });

  const columns = tabs.length;

  return (
    <nav
      className={[
        'w-full mobile-tabbar transition-colors',
        hasControlBarAbove ? 'bg-transparent' : 'ui-bar border-t border-[var(--ui-border)]'
      ].filter(Boolean).join(' ')}
      aria-label={t('mobileTab.sections')}
    >
      {/* The tablist sits inside the nav: on the nav itself the role replaced
          the navigation landmark, so the tab bar was in no landmark at all. */}
      <div
        className="grid mobile-tabbar-grid"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        role="tablist"
        aria-label={t('mobileTab.sections')}
        onKeyDown={handleTabListKeyDown}
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const badge = tab.id === 'info' && commentBadge != null && commentBadge > 0 ? commentBadge : null;
          // aria-label replaces everything inside the button, so the badge was
          // reaching nobody who could not see it. It also carries the real
          // count rather than the "9+" the 16px circle has room to print.
          const label = badge == null
            ? tab.label
            : t.plural('mobileTab.withNotes', badge, { tab: tab.label, count: badge });
          return (
            <button
              key={tab.id}
              type="button"
              onPointerDown={() => setPointerFocusedTab(tab.id)}
              onPointerCancel={() => setPointerFocusedTab(null)}
              onKeyDown={() => setPointerFocusedTab(null)}
              onBlur={() => setPointerFocusedTab((focusedTab) => focusedTab === tab.id ? null : focusedTab)}
              onClick={(event) => {
                setPointerFocusedTab(event.detail === 0 ? null : tab.id);
                onTabChange(tab.id);
              }}
              className={[
                'py-2.5 sm:py-3 px-2 flex flex-col items-center justify-center gap-1 sm:gap-1.5 text-[0.6875rem] sm:text-xs font-medium leading-tight transition-colors touch-manipulation',
                isActive
                  ? 'text-[var(--ui-accent)] border-t-2 border-[var(--ui-accent)]'
                  : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)] border-t-2 border-transparent',
                pointerFocusedTab === tab.id ? 'mobile-tab-pointer-focus' : '',
              ].join(' ')}
              role="tab"
              id={mobileTabId(tab.id)}
              aria-controls={tabPanelId(tab.id, isActive)}
              aria-selected={isActive}
              aria-label={label}
              tabIndex={isActive ? 0 : -1}
              data-mobile-tab-focus-origin={pointerFocusedTab === tab.id ? 'pointer' : 'keyboard'}
            >
              <span className="relative">
                {tab.icon}
                {badge != null && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1.5 -right-2 min-w-[16px] px-1 h-4 rounded-full text-[0.625rem] flex items-center justify-center bg-rose-500 text-white font-semibold shadow-sm"
                  >
                    {badge > 9 ? '9+' : badge}
                  </span>
                )}
              </span>
              <span className="truncate max-w-full mobile-tabbar-label">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

MobileTabBar.displayName = 'MobileTabBar';
