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
    // A hidden page gets no animation frame. This timer keeps the work moving.
    const hidden = setTimeout(resolve, 120);
    requestAnimationFrame(() => {
      // A frame callback runs before the paint. A task queued from it runs after.
      setTimeout(() => {
        clearTimeout(hidden);
        resolve();
      }, 0);
    });
  });
}
