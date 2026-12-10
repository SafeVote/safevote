// Hosts must also clear their own views and discard any copies of a draft.
// A browser or OS can terminate a process without dispatching these events.
export function onBackground(discard: () => void): () => void {
  function visibility() {
    if (document.hidden) discard();
  }
  document.addEventListener("visibilitychange", visibility);
  document.addEventListener("freeze", discard);
  window.addEventListener("pagehide", discard);
  return () => {
    document.removeEventListener("visibilitychange", visibility);
    document.removeEventListener("freeze", discard);
    window.removeEventListener("pagehide", discard);
  };
}
