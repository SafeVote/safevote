import { buildOffline } from "../offline-build.ts";

export async function buildOpening(): Promise<void> {
  await buildOffline({
    page: "opening",
    module: "format2",
    required: ["verify_opening"],
    title: "Check opening evidence",
    fallback: "Enable JavaScript to check opening evidence offline.",
  });
}

if (import.meta.main) await buildOpening();
