/*
 * happy-dom's window size. The app reads it for the phone or desktop shell
 * and for media queries, both when a component mounts -- so set it before
 * rendering.
 */

type HappyDomWindow = { happyDOM: { setViewport(viewport: { width: number; height: number }): void } };

export const setViewport = (width: number, height: number) => {
  (window as unknown as HappyDomWindow).happyDOM.setViewport({ width, height });
};

/** happy-dom's own default, the desktop shell. */
export const resetViewport = () => setViewport(1024, 768);
