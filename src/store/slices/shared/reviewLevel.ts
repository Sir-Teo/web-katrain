/**
 * Asks KataGo's human network how often players at the student's level, and
 * a stronger one, play the mistakes of a guided review, so the review can
 * put the mistakes worth learning from first (utils/levelMistakes).
 *
 * The review shows its moments before this starts and reorders them when it
 * is done: the network takes a few seconds on a GPU and longer without one.
 */
import { getBrowserKataGoEngineClient } from '../../../engine/katago/client';
import type { GameNode } from '../../../types';
import { levelProfiles, type LevelChance } from '../../../utils/levelMistakes';
import { resolveModelUrlForFetch } from '../../../utils/modelUrl';
import { scoredPositionFor } from '../../../utils/rankEstimateRun';
import type { StudentLevel } from '../../../utils/studentLevel';
import type { GameStore } from '../types';

/** Positions per request, so a review that ends does not leave a long one running. */
const POSITIONS_PER_REQUEST = 4;

/** Resolves to null when `isCurrent` turned false part-way. */
export async function askLevelChances(args: {
  settings: GameStore['settings'];
  rootNode: GameNode;
  nodes: readonly GameNode[];
  level: StudentLevel;
  isCurrent: () => boolean;
}): Promise<Record<string, LevelChance> | null> {
  const { settings, rootNode, nodes, level } = args;
  const client = getBrowserKataGoEngineClient();
  const chances: Record<string, LevelChance> = {};
  for (let i = 0; i < nodes.length; i += POSITIONS_PER_REQUEST) {
    const chunk = nodes.slice(i, i + POSITIONS_PER_REQUEST);
    const rows = await client.humanMoveLikelihoods({
      modelUrl: resolveModelUrlForFetch(settings.katagoModelUrl),
      backend: settings.katagoBackend,
      humanModelUrl: resolveModelUrlForFetch(settings.humanSlModelUrl),
      profiles: levelProfiles(level),
      positions: chunk.map((node) =>
        scoredPositionFor(node as Parameters<typeof scoredPositionFor>[0], rootNode.gameState.board, settings.gameRules)),
      rules: settings.gameRules,
      conservativePass: settings.katagoConservativePass,
    });
    if (!args.isCurrent()) return null;
    chunk.forEach((node, k) => {
      const [own, stronger] = rows[k] ?? [];
      if (own !== undefined && stronger !== undefined && Number.isFinite(own) && Number.isFinite(stronger)) {
        chances[node.id] = { own: Math.exp(own), stronger: Math.exp(stronger) };
      }
    });
  }
  return chances;
}
