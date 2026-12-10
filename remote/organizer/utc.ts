// Require a calendar round trip so normalized dates such as February 31
// cannot change the instant the organizer asked to approve.
export function utcSeconds(text: string): number | undefined {
  const ms = Date.parse(text);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== text.replace(/Z$/, ".000Z"))
    return undefined;
  return ms / 1000;
}
