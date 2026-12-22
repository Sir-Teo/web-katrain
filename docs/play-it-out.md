# Play it out

Open a finished game and choose **I played Black**, **I played White** or **Just studying** beside **Review game**. A saved choice for this game wins over a Playing Level entry, a matching OGS username or a previously identified name. Unknown games default to study. The Black, White and Both controls in the summary only change the review view.

Choose **Play it out** in the summary or at a particular moment. Try a move, look at the reply and play again. Use **Compare lines** to switch between the recorded move, your attempt, an engine example and an example following the reply you actually faced. The arrows step through the position. An orange ring and a short description mark a capture or atari when the board establishes one. Only the first move under **In the game** is from the game. Following moves in that view are examples.

**Practice tomorrow** schedules the position for the next local calendar day. This is an explicit save even when studying someone else's game. **Done** exits without changing the schedule. In Practice you can answer a single move as before or choose **Play it out**. Rate a completed exercise **Again** or **Good**. Use **More** to manage cards.

## What counts

- A finished personal review checks up to two promising positions in the background. A time-limited review can finish its queue even when it misses a visit target. The exercise checks actual visits on a fresh search before the move and, for a mistake, after the recorded move. It needs a legal alternative, an agreed answer and a loss at least as large as the current mistake threshold. An only-move success requires two distinct inferior alternatives.
- The search uses the selected engine and model with up to 100 visits, capped by the analysis setting. Each background search is capped at 4.5 seconds of engine time and 6 seconds including the queue. The reply and follow-up search together get 3 seconds after a tap. A failed, shallow or interrupted search gives no grade. A disputed automatic answer is set aside until a later verification. The first review summary remains available during background checks.
- A legal move within one point of the preferred move can solve the exercise. A move outside the candidate list is evaluated on its own continuation. A later attempt can receive another visited reply within one point of the preferred one. Passes and illegal continuations stop replay.
- Progress reports first moves, follow-ups and follow-ups against a different reply as counts of unassisted successes over attempts. It counts completed exercises saved for tomorrow or rated in Practice. Reveals and retries within an exercise do not add independent attempts. A different reply counts only if the first move matches the last counted attempt on the same card. These figures describe performance on those positions. They cannot establish rank improvement.
- The standard daily set has five places. When due reviews would fill it, one place can go to a fresh personal mistake. A custom topic or game still uses its original ordering.

## Storage and corrections

Open **Progress → Edit my side in reviewed games** to correct a game. Move statistics are already available for both sides. For games closed since review, the correction clears puzzle counts until the next review. Off-side automatic cards are hidden and retain their schedule. Manually remembered positions are independent of the game's side.

The deck is local to this browser. Existing cards still support one-move practice. Older automatic cards without evidence use a neutral source label. The position key is recomputed on load and includes setup and move history so positions with different ko rights stay separate. A newer verified answer can replace the key on a card while preserving its ID, schedule and attempts. A changed engine or model setting prompts a fresh check in Practice. A model fingerprint represents the configured source and model URL. It cannot detect different weights served under an unchanged URL.

Practice JSON and whole-library ZIP backups include the evidence, schedule, suspension status and counts. The per-game side preference stays on this device. No new account is required.

## Validation before a broad rollout

Use a permissioned set of 30 amateur games across 9×9, 13×13 and 19×19. Compare three cold runs with deeper checks and have a Go player adjudicate disagreements. Record confirmed exercises per eligible game, verdict stability, excluded positions and summary latency for each device and model. Include an offline phone and hardware WebGPU.

Observe ten kyu players importing a game, choosing a side, completing a reply and finding it the next day; [Player test](player-test.md) has the script and the result sheet. Compare unassisted follow-ups after two to seven days with a one-move practice group. Separate timeouts and reveals from misses. The app sends no pilot analytics.
