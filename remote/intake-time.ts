// Advisory only. A proxy can replace HTTP Date. Keep the intake's effective
// clock outside the pinned configuration, which is identical for every reader.
export const intakeTimeHeader = "SafeVote-Intake-Time";

export function servedMillis(headers: Headers): number | null {
  const value = headers.get(intakeTimeHeader);
  if (value === null) {
    // Compatibility with older deployments.
    const date = Date.parse(headers.get("date") ?? "");
    return Number.isFinite(date) ? date : null;
  }
  if (!/^(0|[1-9][0-9]{0,12})$/.test(value)) return null;
  const ms = Number(value) * 1000;
  return ms <= 8_640_000_000_000_000 ? ms : null;
}
