/**
 * Run state that more than one slice reads or bumps.
 *
 * A long-running job captures a token when it starts and checks it against
 * the current one before it writes anything. Stop, a newer request, an edit
 * that swaps the tree or a settings change bumps the token, and whatever was
 * in flight under the old one lands nowhere.
 */

export const runTokens = {
  /** The continuous-analysis loop. */
  continuous: 0,
  /** Play-to-end. */
  selfplay: 0,
  /** Whole-game analysis: quick, fast, "Review game" and full. */
  gameAnalysis: 0,
  /** Bumped per play-elsewhere request; see `analyzeTenuki`. */
  tenuki: 0,
  /**
   * Bumped whenever stored evaluations stop counting: a model, engine or
   * rules change, or an explicit cache clear. Edit history and the AI's move
   * compare it with the value they captured.
   */
  analysisRevision: 0,
};

export const playerMove = {
  // The node the player created with their last move or pass. Teach-mode undo
  // only ever judges that node: stepping through a loaded game, or navigating
  // while an analysis is in flight, must not undo anything.
  lastPlayedNodeId: null as string | null,
};

const scheduledAnalysisTimers = new Set<ReturnType<typeof setTimeout>>();

// Moves and setup edits defer analysis until after their state update. Stop
// must cancel these callbacks too: they have not entered analysisQueue yet.
export const scheduleAnalysis = (run: () => void, delayMs: number): void => {
  const timer = setTimeout(() => {
    scheduledAnalysisTimers.delete(timer);
    run();
  }, delayMs);
  scheduledAnalysisTimers.add(timer);
};

export const cancelScheduledAnalysis = (): void => {
  for (const timer of scheduledAnalysisTimers) clearTimeout(timer);
  scheduledAnalysisTimers.clear();
};
