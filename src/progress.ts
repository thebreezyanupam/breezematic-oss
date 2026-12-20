/**
 * How far through its step the work is, 0 to 1, for whoever is showing it.
 *
 * Only one video is made at a time, so one listener is all there is.
 */
let listener: ((value: number) => void) | null = null;

export function onProgress(listen: (value: number) => void): () => void {
  listener = listen;
  return () => { if (listener === listen) listener = null; };
}

export const reportProgress = (value: number): void => listener?.(value);
