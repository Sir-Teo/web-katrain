import React, { useState } from 'react';
import { FaChevronRight } from 'react-icons/fa';
import { useT } from '../../i18n/useT';
import { mediaQueryMatches } from '../../utils/mediaQuery';

// Parse title like "Back (←)" into { label: "Back", shortcut: "←" }. Chinese
// and Japanese titles put the shortcut in full-width parentheses: "后退（←）".
function parseTitle(title: string): { label: string; shortcut?: string } {
  const match = title.match(/^(.+?)\s*(?:\(([^)]+)\)|（([^）]+)）)$/);
  if (match) {
    return { label: match[1]!.trim(), shortcut: (match[2] ?? match[3])!.trim() };
  }
  return { label: title };
}

export const Tooltip: React.FC<{
  label: string;
  shortcut?: string;
  visible: boolean;
  position?: 'top' | 'bottom';
}> = ({ label, shortcut, visible, position = 'bottom' }) => {
  const tipRef = React.useRef<HTMLDivElement>(null);
  const [shiftX, setShiftX] = useState(0);

  React.useLayoutEffect(() => {
    if (!visible) {
      setShiftX(0);
      return;
    }
    const el = tipRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    let delta = 0;
    if (rect.left < margin) delta = margin - rect.left;
    else if (rect.right > window.innerWidth - margin) delta = window.innerWidth - margin - rect.right;
    if (delta !== 0) setShiftX((prev) => prev + delta);
  }, [visible, label, shortcut]);

  if (!visible) return null;

  const positionClasses = position === 'top'
    ? 'bottom-full mb-2'
    : 'top-full mt-2';

  return (
    <div
      ref={tipRef}
      className={`absolute left-1/2 ${positionClasses} z-50 pointer-events-none`}
      style={{ transform: `translateX(calc(-50% + ${shiftX}px))` }}
      role="tooltip"
    >
      <div className="ui-panel border ui-border-strong rounded-lg px-3 py-2 shadow-xl whitespace-nowrap max-w-[calc(100vw-16px)]">
        <div className="text-sm text-[var(--ui-text)] truncate">{label}</div>
        {shortcut && (
          <div className="mt-1 flex justify-center">
            <kbd className="px-2 py-0.5 ui-surface-2 rounded text-xs font-mono text-[var(--ui-text-muted)]">
              {shortcut}
            </kbd>
          </div>
        )}
      </div>
    </div>
  );
};

export const IconButton: React.FC<{
  title: string;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onPointerDown?: React.PointerEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  className?: string;
  ariaControls?: string;
  ariaExpanded?: boolean;
  ariaHasPopup?: React.AriaAttributes['aria-haspopup'];
  buttonRef?: React.Ref<HTMLButtonElement>;
  suppressFocusTooltip?: boolean;
  children: React.ReactNode;
}> = ({
  title,
  onClick,
  onPointerDown,
  disabled,
  className,
  ariaControls,
  ariaExpanded,
  ariaHasPopup,
  buttonRef,
  suppressFocusTooltip = false,
  children,
}) => {
  const [showTooltip, setShowTooltip] = useState(false);
  const [suppressRestoredFocusRing, setSuppressRestoredFocusRing] = useState(false);
  const isCoarsePointer = mediaQueryMatches('(pointer: coarse)');
  const { label, shortcut } = parseTitle(title);

  return (
    <div className="relative">
      <button
        type="button"
        ref={buttonRef}
        aria-label={label}
        aria-controls={
          // Only advertise the popup while it exists: both callers render
          // their target conditionally, so a closed control would otherwise
          // point at a missing id. `=== false` keeps the attribute for
          // non-disclosure buttons, which pass no ariaExpanded at all.
          ariaExpanded === false ? undefined : ariaControls
        }
        aria-expanded={ariaExpanded}
        aria-haspopup={ariaHasPopup}
        onClick={onClick}
        onPointerDown={onPointerDown}
        disabled={disabled}
        onMouseEnter={(event) => {
          setShowTooltip(event.currentTarget.dataset.menuRestoredFocusOrigin !== 'pointer');
        }}
        onMouseLeave={() => setShowTooltip(false)}
        onFocus={(event) => {
          const suppressRestoredFocus = suppressFocusTooltip
            || event.currentTarget.dataset.menuRestoredFocusOrigin === 'pointer';
          setSuppressRestoredFocusRing(suppressRestoredFocus);
          setShowTooltip(!suppressRestoredFocus);
        }}
        onKeyDown={() => setSuppressRestoredFocusRing(false)}
        onBlur={() => {
          setSuppressRestoredFocusRing(false);
          setShowTooltip(false);
        }}
        className={[
          'ui-control flex items-center justify-center rounded-lg transition-colors touch-manipulation',
          disabled ? 'opacity-40 cursor-not-allowed' : 'hover:bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] active:bg-[var(--ui-surface-2)]',
          suppressRestoredFocusRing ? 'menu-drawer-pointer-focus' : '',
          className ?? '',
        ].join(' ')}
      >
        {children}
      </button>
      <Tooltip label={label} shortcut={shortcut} visible={showTooltip && !disabled && !isCoarsePointer} />
    </div>
  );
};

export const EngineStatusBadge: React.FC<{
  label: string | null;
  title?: string;
  dotClass: string;
  tone?: 'default' | 'error';
  variant?: 'pill' | 'inline';
  showErrorTag?: boolean;
  className?: string;
  maxWidthClassName?: string;
}> = ({
  label,
  title,
  dotClass,
  tone = 'default',
  variant = 'pill',
  showErrorTag = false,
  className,
  maxWidthClassName,
}) => {
  const t = useT();
  if (!label) return null;
  const toneClasses = tone === 'error'
    ? 'bg-[var(--ui-danger-soft)] border-[var(--ui-danger)] text-[var(--ui-danger)]'
    : 'ui-panel border text-[var(--ui-text-muted)]';
  const baseClasses = variant === 'pill'
    ? `items-center gap-1.5 px-2.5 py-1 rounded text-xs border ${toneClasses}`
    : 'items-center gap-1.5 text-xs text-[var(--ui-text-muted)]';

  return (
    <div
      className={['flex', baseClasses, className ?? ''].join(' ')}
      title={title}
      aria-label={t('phonePanel.engineStatus', { label })}
      data-engine-status-badge="true"
    >
      <span className={['inline-block h-2 w-2 rounded-full', dotClass].join(' ')} aria-hidden="true" />
      <span className={['truncate', maxWidthClassName ?? ''].join(' ')}>
        {label}
      </span>
      {showErrorTag && <span className="text-[0.625rem] uppercase tracking-wide font-semibold">{t('phonePanel.engineErrorTag')}</span>}
    </div>
  );
};

export const PanelHeaderButton: React.FC<{
  label: string;
  colorClass: string;
  active: boolean;
  onClick: () => void;
}> = ({ label, colorClass, active, onClick }) => {
  const t = useT();
  const [showTooltip, setShowTooltip] = useState(false);
  const isCoarsePointer = mediaQueryMatches('(pointer: coarse)');
  const actionLabel = active ? t('overlay.hide', { name: label }) : t('overlay.show', { name: label });

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onClick}
        onMouseEnter={() => setShowTooltip(true)}
        onMouseLeave={() => setShowTooltip(false)}
        onFocus={() => setShowTooltip(true)}
        onBlur={() => setShowTooltip(false)}
        aria-label={actionLabel}
        aria-pressed={active}
        className={[
          'min-h-11 rounded border px-2 py-1 text-xs font-semibold touch-manipulation desktop-shell:min-h-0',
          // Every caller's colour is a 30% tint, so white read at 1.5:1 in the light
          // theme; the theme's text colour reads on it in both.
          active ? `${colorClass} border-[var(--ui-border-strong)] text-[var(--ui-text)]` : 'bg-[var(--ui-panel)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-2)]',
        ].join(' ')}
      >
        {label}
      </button>
      <Tooltip
        label={actionLabel}
        visible={showTooltip && !isCoarsePointer}
      />
    </div>
  );
};

export const SectionHeader: React.FC<{
  title: string;
  icon?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  actions?: React.ReactNode;
  className?: string;
  buttonClassName?: string;
  actionsClassName?: string;
}> = ({ title, icon, open, onToggle, actions, className, buttonClassName, actionsClassName }) => (
  <div className={['panel-section-header', className ?? ''].join(' ')}>
    <button
      type="button"
      className={[
        'panel-section-title',
        buttonClassName ?? '',
      ].join(' ')}
      // The chevron's rotation was the only thing saying whether the section is
      // open, and rotation is a CSS class. The desktop shell's identical toggle
      // has carried aria-expanded all along. No aria-controls to go with it:
      // both call sites render the body only while open, so the id would name a
      // node that is not in the document half the time.
      aria-expanded={open}
      onClick={onToggle}
    >
      <span className={['panel-collapse-icon', open ? 'open' : ''].join(' ')}>
        <FaChevronRight size={12} />
      </span>
      {icon ? <span className="opacity-70">{icon}</span> : null}
      {title}
    </button>
    {actions ? <div className={['panel-section-actions', actionsClassName ?? ''].join(' ')}>{actions}</div> : null}
  </div>
);

