/**
 * Two ways to lay out the same app: Simple for someone still learning the
 * game, Pro for someone who wants every engine surface at hand.
 *
 * Pro is the app as it has always been laid out, and it is the default, so an
 * existing player never finds a panel gone after an update. Simple only takes
 * away, and only the densest surfaces -- each of them stays one click away
 * (a collapsed section opens, a moved button sits in the More sheet), so a
 * beginner is never stranded without a tool, just not shown all of them at
 * once. The one exception is the engine's seven ways into analysis: Simple
 * keeps "Review game" alone, and the rest are in the command palette.
 *
 * Every shell reads the same table below, so "what does Simple hide?" has one
 * answer, and the Pro row is the place to check that nothing changed for
 * everyone else.
 */

export const LAYOUT_PRESETS = ['simple', 'pro'] as const;

export type LayoutPreset = (typeof LAYOUT_PRESETS)[number];

export const DEFAULT_LAYOUT_PRESET: LayoutPreset = 'pro';

export function isLayoutPreset(value: unknown): value is LayoutPreset {
  return value === 'simple' || value === 'pro';
}

interface DashboardSectionState {
  gameinfo: boolean;
  tree: boolean;
  analysis: boolean;
  candidates: boolean;
  notes: boolean;
}

interface LayoutSurfaces {
  /** Which desktop sidebar sections start open. */
  dashboardSections: Readonly<DashboardSectionState>;
  /** Desktop navigation bar: the Back 10 and Forward 10 jumps. */
  navSkipButtons: boolean;
  /** Desktop navigation bar: Rotate board. */
  navRotate: boolean;
  /** Desktop navigation bar: the Region and Insert board-mode chips. */
  boardToolChips: boolean;
  /**
   * Phone bottom bar: Edit position and Score position as icons of their own.
   * When false they live in the More sheet, where narrow phones already put
   * them, so the bar keeps Pass, the move counter and its arrows.
   */
  inlineModeActions: boolean;
  /**
   * Phone Review tab: Candidates and Comment open as last left. When false
   * they start collapsed under their headers until opened.
   */
  reviewDetailSections: boolean;
  /**
   * The ways into analysis beside "Review game": the top bar's Analyze
   * switch, the "Turn on" of the live-analysis card, the graph's "Analyze
   * game", and Quick graph, Fast review and the report under Review game's
   * More. When false, "Review game" is the one way in; it fills the graph,
   * the report and the guided review on its own. The others stay in the
   * command palette.
   */
  analysisShortcuts: boolean;
  /**
   * The top bar's expert tools: the desktop command palette button and
   * engine pill (the palette keeps its shortcut; the pill comes back while
   * the engine loads or fails), and the phone's board-theme quick switch
   * (Settings keeps the theme). Simple and Pro had the same top bar.
   */
  headerPowerTools: boolean;
  /**
   * Analysis overlay chips beyond Dots, Top moves and Territory: Children,
   * Heatmap and Swing. One that is switched on stays shown so it can be
   * switched off.
   */
  advancedOverlayToggles: boolean;
}

const PRO_SURFACES: LayoutSurfaces = Object.freeze({
  dashboardSections: Object.freeze({
    gameinfo: false,
    tree: true,
    analysis: true,
    candidates: true,
    notes: true,
  }),
  navSkipButtons: true,
  navRotate: true,
  boardToolChips: true,
  inlineModeActions: true,
  reviewDetailSections: true,
  analysisShortcuts: true,
  headerPowerTools: true,
  advancedOverlayToggles: true,
});

/**
 * Analysis stays open: it is where the coach speaks and where "Review game"
 * lives, which is the one analysis action a beginner most needs to find. The
 * tree, the candidate table and the comment pane are the expert's reading
 * surfaces, and together they pushed the coach's own card below the fold.
 */
const SIMPLE_SURFACES: LayoutSurfaces = Object.freeze({
  dashboardSections: Object.freeze({
    gameinfo: false,
    tree: false,
    analysis: true,
    candidates: false,
    notes: false,
  }),
  navSkipButtons: false,
  navRotate: false,
  boardToolChips: false,
  inlineModeActions: false,
  reviewDetailSections: false,
  analysisShortcuts: false,
  headerPowerTools: false,
  advancedOverlayToggles: false,
});

/**
 * The surfaces a preset shows. Returns one frozen object per preset, so a
 * component can call this on every render (or from a store selector) without
 * handing React a new value each time. Anything unrecognised is Pro: a corrupt
 * setting must not quietly take tools away.
 */
export function getLayoutSurfaces(preset: unknown): LayoutSurfaces {
  return preset === 'simple' ? SIMPLE_SURFACES : PRO_SURFACES;
}
