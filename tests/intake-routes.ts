import assert from "node:assert/strict";

/** Both intake adapters expose the same API before publication. No static
 * voter files or organizer directory should be served from this origin. */
export async function checkUnpublishedIntake(origin: string): Promise<void> {
  for (const path of [
    "/",
    "/directory",
    "/style.css",
    "/client.js",
    "/vault.js",
    "/protocol.js",
    "/recount.js",
    "/ui/web/verifier.js",
    "/ui/web/example.js",
    "/ui/web/fonts/source-sans-3.woff2",
    "/ui/web/fonts/stix-two-text.woff2",
    "/record",
  ]) {
    const reply = await fetch(origin + path, { redirect: "manual" });
    assert.equal(reply.status, 404, path);
    assert.equal(reply.headers.get("content-type"), "application/json", path);
    assert.deepEqual(await reply.json(), { error: "unavailable" }, path);
    assert.equal(
      reply.headers.get("content-security-policy"),
      "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      path,
    );
  }
}
