import assert from "node:assert/strict";
import type { RecordingStore, Witness } from "../remote/format2/coordinator.ts";
import type { Head, Pins } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";

interface Requests {
  head(expected: Head, history: Buffer): Promise<void>;
  cast(expected: Head, ballot: Buffer, status: number, reply: Buffer | string): Promise<void>;
}

export async function withScheduleVoter(
  pins: Pins,
  store: RecordingStore,
  witness: Witness,
  run: (requests: Requests) => Promise<void>,
): Promise<void> {
  const { voter } = electionService(store, witness);
  const server = await startVoterServer({ pins, voter });
  try {
    async function post(path: string, input: object, status: number, reply: object) {
      const response = await fetch(server.origin + path, {
        method: "POST",
        headers: { Origin: server.origin, "Content-Type": "application/json" },
        body: JSON.stringify({ ...pins, ...input }),
      });
      assert.equal(response.status, status, path);
      assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
      assert.deepEqual(await response.json(), reply);
    }
    await run({
      head: ({ size, root }, history) =>
        post("/api/head", {}, 200, { size, root, history: history.toString("base64") }),
      cast: ({ size, root }, ballot, status, reply) =>
        post(
          "/api/cast",
          { head: { size, root }, submission: ballot.toString("base64") },
          status,
          typeof reply === "string" ? { error: reply } : { history: reply.toString("base64") },
        ),
    });
  } finally {
    await server.close();
  }
}
