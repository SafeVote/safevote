// Both developer pages use the installed reactors' 64 KiB pages and 256 MiB cap.
function capacity(bytes: unknown): bytes is number {
  return (
    typeof bytes === "number" && bytes > 0 && bytes <= 256 * 1024 * 1024 && bytes % 65536 === 0
  );
}

export function sampleMemory(data: unknown): { initial: number; linear: number } | undefined {
  if (
    data &&
    typeof data === "object" &&
    "initial" in data &&
    "linear" in data &&
    capacity(data.initial) &&
    capacity(data.linear) &&
    data.linear >= data.initial
  )
    return { initial: data.initial, linear: data.linear };
  return undefined;
}
