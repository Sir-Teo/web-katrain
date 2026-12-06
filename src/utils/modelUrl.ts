/**
 * A model URL as the worker should fetch it. The worker resolves relative
 * URLs against its own script, not the page, so a path typed in settings is
 * made absolute here, against the page.
 */
export const resolveModelUrlForFetch = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  if (/^(blob:|data:|https?:|file:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return trimmed;
  if (typeof window === 'undefined') return trimmed;
  // Absolute paths (starting with /) resolve against the origin
  if (trimmed.startsWith('/')) {
    return new URL(trimmed, window.location.origin).toString();
  }
  // Relative paths resolve against the current page href
  return new URL(trimmed, window.location.href).toString();
};
