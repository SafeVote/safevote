// The reserved test RP runs the shipping voter bundle. Forward real HTTP
// requests to the existing local voter host while preserving its response and CSP.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Page } from "playwright-core";
import { privateAssignment, privatePlatformAssignment } from "../scripts/dev/assignment.ts";
import { fieldsOf, parse, textOf } from "./helpers.ts";
import { platformRp, type PlatformAuthenticator } from "./platform-authenticator.ts";
import type { PlatformSession } from "./platform-session.ts";

async function serveVoter(page: Page, backend: string, privateIds: Buffer[]) {
  const origin = "https://" + platformRp;
  assert.equal(new URL(backend).hostname, "127.0.0.1");
  await page.unrouteAll();
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || url.search || url.hash) {
      await route.abort();
      return;
    }
    // The loopback listener independently checks its local origin on writes.
    // Use that origin only after checking the browser's actual secure origin.
    const post = request.method() === "POST";
    if (post) {
      assert.equal(await request.headerValue("origin"), origin);
      const body = request.postDataBuffer();
      assert(body);
      const fields = fieldsOf(parse(body.toString()));
      const submission =
        url.pathname === "/api/cast"
          ? Buffer.from(textOf(fields["submission"]), "base64")
          : undefined;
      for (const id of privateIds) {
        assert(!body.includes(id.toString("base64url")));
        assert(!body.includes(id.toString("base64")));
        assert(!submission?.includes(id));
      }
    }
    const response = await route.fetch({
      url: backend + url.pathname,
      headers: post ? { Origin: backend, "Content-Type": "application/json" } : {},
      maxRedirects: 0,
    });
    try {
      await route.fulfill({ response });
    } finally {
      await response.dispose();
    }
  });
  const loaded = await page.goto(origin);
  assert(loaded && loaded.ok());
  assert.match((await loaded.headerValue("content-security-policy")) ?? "", /script-src 'self'/);
}

const handoff = (bytes: Buffer) => ({ bytes, code: hash("sha256", bytes) });

export async function castPlatformOnPage(
  device: PlatformAuthenticator,
  session: PlatformSession,
  backend: string,
  updated: Buffer,
): Promise<{ tracker: Buffer; receipt: Buffer }> {
  const pins = { definition: session.pin.toString("hex"), election: session.code.toString("hex") };
  const original = { credential: session.originalCredential, history: session.history };
  const replaced = { credential: session.credential, history: updated };
  const assignment = (id: number[]) =>
    privatePlatformAssignment(pins, session.handle, replaced, original, Uint8Array.from(id));
  return voteWithPlatformAssignment(device, backend, pins, (id) => handoff(assignment(id)), [
    handoff(privateAssignment(pins, session.handle, original)),
    handoff(privateAssignment(pins, session.handle, replaced, original)),
  ]);
}

interface Handoff {
  bytes: Buffer;
  code: string;
}

export async function voteWithPlatformAssignment(
  device: PlatformAuthenticator,
  backend: string,
  pins: { definition: string; election: string },
  assignment: (id: number[]) => Handoff,
  refused: readonly Handoff[],
): Promise<{ tracker: Buffer; receipt: Buffer }> {
  const page = device.page;
  const other = await device.register();
  assert.notDeepEqual(other.pk, device.pk);
  const active = assignment(device.id);
  const field = (name: string) => page.getByTestId(name);
  const phase = (name: string) => page.locator('main[data-phase="' + name + '"]').waitFor();
  page.setDefaultTimeout(60000);
  let casts = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/cast") casts++;
  });
  await serveVoter(page, backend, [Buffer.from(device.id), Buffer.from(other.id)]);
  assert.equal(await page.evaluate(() => location.origin), "https://" + platformRp);
  async function open({ bytes, code }: Handoff) {
    await phase("start");
    await field("assignment-code").fill(code);
    await field("assignment").setInputFiles({
      name: "assignment.json",
      mimeType: "application/json",
      buffer: bytes,
    });
  }
  for (const invalid of refused) {
    await open(invalid);
    await phase("error");
    assert.equal(await field("sign-passkey").count(), 0);
    assert.equal(casts, 0);
    await field("reset").click();
  }
  async function review(file: Handoff) {
    await open(file);
    await phase("choose");
    await field("yes").check();
    await field("review").click();
    await phase("review");
    await field("prepare").click();
    await phase("sealed");
    const tracker = await field("draft-tracker").innerText();
    assert.match(tracker, /^[0-9a-f]{64}$/);
    await field("proceed").click();
    await phase("sign");
    assert.equal(await field("request").count(), 0);
    assert.equal(await field("signature").count(), 0);
    return tracker;
  }

  // A valid credential ID from the same authenticator points to a different
  // signing key. Its fresh assertion must be refused before the HTTP cast.
  const before = device.assertions(device.id);
  assert.equal(device.assertions(other.id), 0);
  await review(assignment(other.id));
  await field("sign-passkey").click();
  await phase("error");
  assert.equal(device.assertions(other.id), 1);
  assert.equal(device.assertions(device.id), before);
  assert.equal(await field("receipt").count(), 0);
  assert.equal(casts, 0);
  await field("reset").click();

  const abandoned = await review(active);
  await device.automaticPresence(false);
  try {
    await field("sign-passkey").click();
    await field("cancel-passkey").click();
    await phase("start");
    assert.equal(casts, 0);
  } finally {
    await device.automaticPresence(true);
  }
  assert.equal(device.assertions(device.id), before);
  const tracker = await review(active);
  assert.notEqual(tracker, abandoned);
  await field("sign-passkey").click();
  await phase("recorded");
  assert.equal(casts, 1);
  assert.equal(device.assertions(device.id), before + 1);
  assert.equal(await field("tracker").innerText(), tracker);
  const event = page.waitForEvent("download");
  await field("receipt").click();
  const saved = await event;
  assert.equal(saved.suggestedFilename(), "receipt-1.json");
  const receipt = await readFile(await saved.path());
  assert.deepEqual(parse(receipt.toString()), {
    pin: pins.definition,
    code: pins.election,
    tracker,
    revision: 1,
  });
  return { tracker: Buffer.from(tracker, "hex"), receipt };
}
