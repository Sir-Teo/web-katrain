/**
 * Thrown when an analysis is abandoned on purpose: the person pressed Stop, or a
 * newer request took the engine over. Callers treat it as silence rather than as
 * an error, so both the browser worker client and the native bridge client use
 * this one class.
 */
export class KataGoCanceledError extends Error {
  readonly canceled = true;

  constructor(message = 'Analysis canceled') {
    super(message);
    this.name = 'KataGoCanceledError';
  }
}

export const isKataGoCanceledError = (err: unknown): err is KataGoCanceledError => {
  if (!err || typeof err !== 'object') return false;
  if ((err as { canceled?: boolean }).canceled) return true;
  return err instanceof Error && err.name === 'KataGoCanceledError';
};
