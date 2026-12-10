// Real organizer sessions and an independent voter origin. The composition
// root enrolls public keys. No origin has an HTTP signing endpoint.
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startOrganizer } from "../remote/organizer/server.ts";
import type { ManageFormat2 } from "../remote/organizer/format2.ts";
import { assignedManagement } from "../remote/organizer/assignments.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { electionService } from "../remote/format2/service.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import type { Head, Pins } from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { launchBrowser, launchChromium, type Page } from "./browser.ts";
import { fieldsOf, itemsOf, item, parse, textOf } from "./helpers.ts";
import { virtualPasskey } from "./virtual-passkey.ts";
import { voterAssets, voteTwice } from "./format2-browser-voter.ts";

async function register(page: Page, origin: string) {
  await virtualPasskey(page);
  await page.goto(origin);
  await page.bringToFront();
  await page.getByRole("button", { name: "Create account with a passkey", exact: true }).click();
  await page.getByRole("heading", { name: "Your elections", exact: true }).waitFor();
  const reply = parse(await page.evaluate(async () => (await fetch("/manage/reference")).text()));
  return textOf(fieldsOf(reply)["reference"]);
}
async function manage(
  page: Page,
  action: "replace" | "finish",
  pins: Pins,
  expected: Head,
  status = 200,
) {
  const { size, root } = expected;
  const reply = await page.evaluate(
    async ({ action: operation, pins: context, head }) => {
      const res = await fetch("/manage/api/" + operation, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...context, head }),
      });
      return { status: res.status, text: await res.text() };
    },
    { action, pins, head: { size, root } },
  );
  const data = fieldsOf(parse(reply.text));
  assert.equal(reply.status, status, action + " " + String(data["error"]));
  if (status !== 200) assert.deepEqual(Object.keys(data), ["error"]);
  return data;
}
export async function runOrigins(
  createStore: (pins: Pins, initial: Buffer) => Promise<RecordingStore>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "sv-origins-"));
  let grants: ManageFormat2 | undefined;
  const admin = await startOrganizer(dir, {
    port: 0,
    format2: async (actor, action, reference) => grants?.(actor, action, reference),
  });
  try {
    // The virtual passkey authenticator is available in Chromium. Exercise
    // the separate voter site with whichever engine this run selects.
    const organizers = await launchChromium(process.env["CHROMIUM"]);
    let closeRoll: (() => Promise<void>) | undefined;
    try {
      const registrar = await organizers.newPage();
      const operator = await organizers.newPage();
      const registerRef = await register(registrar, admin.origin);
      const closeRef = await register(operator, admin.origin);
      assert.notEqual(registerRef, closeRef);
      const proposal = freshTestProposal();
      const authorities = createTestAuthorities();
      const roll = await openTestRoll(proposal, authorities);
      closeRoll = () => roll.close();
      const election = await provisionTestElection(roll.keys, authorities, proposal);
      const { pins, operators } = election;
      await roll.bind(pins.election);
      const store = await createStore(pins, election.history);
      try {
        const service = electionService(store, async (note) => operators.witness(note));
        const initial = await store.head();
        await manage(registrar, "replace", pins, initial, 403);
        const binding = {
          issuer: admin.origin,
          pins,
          registrar: {
            reference: registerRef,
            port: {
              replace: (head: Head) =>
                service.registrar.replace(head, election.reissue, election.replacement.credential),
            },
          },
          operator: {
            reference: closeRef,
            port: { finish: (head: Head) => service.operator.finish(head, operators, "rehearsal") },
          },
        };
        assert.throws(
          () =>
            assignedManagement({
              ...binding,
              operator: { ...binding.operator, reference: registerRef },
            }),
          /invalid-assignment/,
        );
        grants = assignedManagement(binding);
        await manage(registrar, "finish", pins, initial, 403);
        await manage(operator, "replace", pins, initial, 403);
        await manage(operator, "finish", { ...pins, election: "00".repeat(32) }, initial, 409);
        const voters = await launchBrowser(process.env["CHROMIUM"]);
        try {
          const site = await startVoterServer({
            pins,
            voter: service.voter,
            assets: await voterAssets(),
          });
          try {
            assert.notEqual(new URL(site.origin).hostname, new URL(admin.origin).hostname);
            const { head, trackers } = await voteTwice(
              voters,
              site.origin,
              {
                pins,
                history: election.history,
                handle: election.primary.handle,
                credential: election.primary.credential,
              },
              (message) => roll.primary.sign(message),
              async (expected) => {
                const result = await manage(registrar, "replace", pins, expected);
                assert.deepEqual(await manage(registrar, "replace", pins, expected), result);
                return {
                  history: Buffer.from(textOf(result["history"]), "base64"),
                  credential: election.replacement.credential,
                  sign: (message) => roll.replacement.sign(message),
                };
              },
            );
            await manage(operator, "finish", pins, initial, 409);
            const result = await manage(operator, "finish", pins, head);
            assert.deepEqual(await manage(operator, "finish", pins, head), result);
            grants = undefined;
            await manage(operator, "finish", pins, head, 403);
            const tally = Buffer.from(textOf(result["tally"]), "base64");
            const verdict = runPublicVerifier(
              ".lake/build/bin/safevote",
              ["verify-disposition", "test", pins.definition, pins.election],
              tally,
              4096,
            );
            assert.equal(verdict.status, 0);
            const report = fieldsOf(parse(verdict.stdout.toString()));
            assert.equal(report["counted"], 1);
            const ballots = itemsOf(report["ballots"]);
            assert.equal(ballots.length, 2);
            assert.equal(trackers.length, 2);
            for (const [i, tracker] of trackers.entries()) {
              assert.deepEqual(item(ballots, i), {
                tracker,
                position: 7 + 2 * i,
                revision: i + 1,
                counted: i === 1,
              });
            }
            console.log(
              "Independent origins: two passkey accounts, two browser casts, approved reissue and one counted replacement matched native Lean.",
            );
          } finally {
            await site.close();
          }
        } finally {
          await voters.close();
        }
      } finally {
        store.close();
      }
    } finally {
      await Promise.all([organizers.close(), closeRoll?.()]);
    }
  } finally {
    await new Promise<void>((resolve) => admin.server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
}
