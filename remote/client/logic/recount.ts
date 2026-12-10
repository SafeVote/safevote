// A port may ignore its signal, or take arbitrarily long to finish a read.
// Release the form immediately and absorb late failures. The operation must
// still check its signal before publishing progress or changing the session.
export function untilStopped(signal: AbortSignal, operation: () => Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve();
    const stop = (): void => resolve();
    signal.addEventListener("abort", stop, { once: true });
    void operation()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", stop));
  });
}
