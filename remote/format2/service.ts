// A provisioned election supplies the store and intake witness. The host must
// authenticate each caller and pass only its permitted role, never this whole
// object. Lifecycle, keys and transport stay outside these stateless ports.
import type { OpenRecordingStore, RecordingStore, Witness } from "./coordinator.ts";
import type { Guardians, Operators, Outcome } from "./operator.ts";
import type { Head, Recording, Reissued } from "./recording.ts";

export interface ElectionService {
  readonly voter: {
    readonly head: () => Promise<Head & { history: Buffer }>;
    readonly cast: (expected: Head, submission: Uint8Array) => Promise<Recording>;
  };
  readonly registrar: {
    readonly replace: (
      expected: Head,
      body: Uint8Array,
      credential: Uint8Array,
    ) => Promise<Reissued>;
  };
  readonly operator: {
    readonly finish: (
      expected: Head,
      ops: Operators,
      guardians: Guardians | "rehearsal",
    ) => Promise<Outcome>;
  };
  readonly recovery: {
    readonly resume: () => Promise<Recording | Reissued | undefined>;
  };
}

function headOnly({ size, root }: Head): Head {
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    typeof root !== "string" ||
    !/^[0-9a-f]{64}$/.test(root)
  )
    throw Error("stale-head");
  return { size, root };
}

function snapshot(bytes: Uint8Array, limit: number): Buffer {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limit)
    throw Error("limits.exceeded");
  return Buffer.from(bytes);
}

function recordingPorts(
  store: Pick<RecordingStore, "head" | "record" | "resume">,
  witness: Witness,
): Pick<ElectionService, "voter" | "recovery"> {
  const voter = Object.freeze({
    head: () => store.head(),
    async cast(expected: Head, submission: Uint8Array) {
      return store.record(headOnly(expected), snapshot(submission, 16 * 1024 * 1024), witness);
    },
  });
  const recovery = Object.freeze({ resume: () => store.resume(witness) });
  return Object.freeze({ voter, recovery });
}

/** Open elections expose casting to the voter and pending-slot recovery to the supervisor. */
export function openTallyService(
  store: OpenRecordingStore,
  witness: Witness,
): Pick<ElectionService, "voter" | "recovery"> {
  return recordingPorts(store, witness);
}

export function electionService(store: RecordingStore, witness: Witness): ElectionService {
  const { voter, recovery } = recordingPorts(store, witness);
  const registrar = Object.freeze({
    async replace(expected: Head, body: Uint8Array, credential: Uint8Array) {
      return store.reissue(
        headOnly(expected),
        snapshot(body, 1024 * 1024),
        snapshot(credential, 1024 * 1024),
        witness,
      );
    },
  });
  const operator = Object.freeze({
    async finish(expected: Head, ops: Operators, guardians: Guardians | "rehearsal") {
      const { voting, canvass, count, witness: attest } = ops;
      return store.finalize(
        headOnly(expected),
        { voting, canvass, count, witness: attest },
        guardians,
      );
    },
  });
  return Object.freeze({ voter, registrar, operator, recovery });
}
