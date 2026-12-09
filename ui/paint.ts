// Checking a ballot or a record keeps the page’s one thread busy. A message
// set just before such work is not drawn until the work ends, unless the
// browser is given a frame first.

/**
 * Resolves once the browser has had the chance to draw what the page just
 * changed. Await it between showing a progress message and starting the work
 * the message describes.
 */
export function painted(): Promise<void> {
  return new Promise((resolve) => {
    // A hidden page gets no animation frame, and nobody is reading it.
    if (document.visibilityState === "hidden") {
      setTimeout(resolve, 0);
      return;
    }
    // A busy device can take a while to give a visible page its frame. The
    // timer only keeps the work moving if no frame comes at all.
    const stalled = setTimeout(resolve, 500);
    requestAnimationFrame(() => {
      // A frame callback runs before the paint. A task queued from it runs after.
      setTimeout(() => {
        clearTimeout(stalled);
        resolve();
      }, 0);
    });
  });
}
