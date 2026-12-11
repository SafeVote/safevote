// Pure controller for the phone comparison. The host supplies checked runs.
// Retain only timings, never the signing request, worker replies or raw user agent.
export type Backend = "portable" | "hacl";
export type Timing = { presentMs: number; beginMs: number; finishMs: number; totalMs: number };
interface Pair {
  order: Backend[];
  portable: Timing;
  hacl: Timing;
}
interface Identity {
  portableSha256: string;
  haclSha256: string;
  fixtureSha256: string;
}
interface Report extends Identity {
  schema: "safevote-draft-pairs-v1";
  fixture: "synthetic-draft";
  browser: { product: string; version: string | null };
  matched: true;
  samples: Pair[];
  medians: Record<Backend, Timing>;
}

function browser(agent: string) {
  // Use only recognizable, bounded version tokens. Never include a model,
  // OS build, profile name, extension, or arbitrary user-agent suffix.
  for (const product of [
    "EdgiOS",
    "EdgA",
    "Edg",
    "FxiOS",
    "Firefox",
    "CriOS",
    "HeadlessChrome",
    "Chrome",
    "Version",
    "AppleWebKit",
  ]) {
    if (product === "Version" && !agent.includes("Safari/")) continue;
    const version = new RegExp(`(?:^| )${product}/([0-9]{1,5}(?:\\.[0-9]{1,5}){0,3})(?: |$)`).exec(
      agent,
    )?.[1];
    if (version) return { product: product === "Version" ? "Safari" : product, version };
  }
  return { product: "unknown", version: null };
}

function timing({ presentMs, beginMs, finishMs, totalMs }: Timing) {
  if (![presentMs, beginMs, finishMs, totalMs].every((n) => Number.isSafeInteger(n) && n >= 0))
    throw Error("invalid-timing");
  return { presentMs, beginMs, finishMs, totalMs };
}

function medians(samples: Pair[], backend: Backend): Timing {
  function median(key: keyof Timing) {
    const values = samples.map((sample) => sample[backend][key]);
    values.sort((a, b) => a - b);
    const lo = values[values.length / 2 - 1];
    const hi = values[values.length / 2];
    if (lo === undefined || hi === undefined) throw Error("incomplete");
    return (lo + hi) / 2;
  }
  return {
    presentMs: median("presentMs"),
    beginMs: median("beginMs"),
    finishMs: median("finishMs"),
    totalMs: median("totalMs"),
  };
}

export async function runPairs(
  count: 2 | 4,
  { portableSha256, haclSha256, fixtureSha256 }: Identity,
  agent: string,
  signal: AbortSignal,
  measure: (backend: Backend, index: number) => Promise<Timing>,
): Promise<Report> {
  if (
    (count !== 2 && count !== 4) ||
    portableSha256 === haclSha256 ||
    ![portableSha256, haclSha256, fixtureSha256].every((hash) => /^[0-9a-f]{64}$/.test(hash))
  )
    throw Error("invalid-comparison");
  const samples: Pair[] = [];
  for (let i = 0; i < count; i++) {
    const first = i % 2 === 0 ? "portable" : "hacl";
    const second = first === "portable" ? "hacl" : "portable";
    signal.throwIfAborted();
    const a = timing(await measure(first, 2 * i));
    signal.throwIfAborted();
    const b = timing(await measure(second, 2 * i + 1));
    signal.throwIfAborted();
    samples.push({
      order: [first, second],
      portable: first === "portable" ? a : b,
      hacl: first === "hacl" ? a : b,
    });
  }
  return {
    schema: "safevote-draft-pairs-v1",
    fixture: "synthetic-draft",
    browser: browser(agent),
    portableSha256,
    haclSha256,
    fixtureSha256,
    matched: true,
    samples,
    medians: { portable: medians(samples, "portable"), hacl: medians(samples, "hacl") },
  };
}
