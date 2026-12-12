// One authenticated loopback delivery of the custodian's public observer bundle.
// The voter checks its attestation and history with a separately obtained trust code.
import { observerLimit } from "../../clients/typescript/observer-input.ts";
import {
  connectHolder,
  listenHolder,
  type HolderChannel,
  type HolderIdentity,
} from "./holder-channel.ts";

const request = Buffer.from("safevote/observer/request/v1");
const response = Buffer.from("safevote/observer/report/v1");
const bundleMagic = Buffer.from("SVJ1");

async function expectMarker(channel: HolderChannel, expected: Buffer): Promise<void> {
  const frame = await channel.receive(expected.length);
  if (!frame.equals(expected)) throw Error("observer-protocol");
}

function checkBundle(bytes: Uint8Array): void {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 10 ||
    bytes.byteLength > observerLimit ||
    !bundleMagic.equals(bytes.subarray(0, bundleMagic.length))
  )
    throw Error("observer-bundle");
}

interface ObserverListener {
  readonly port: number;
  serve(): Promise<void>;
  close(): void;
}

export async function serveObserver(
  identity: HolderIdentity,
  report: Uint8Array,
  signal: AbortSignal,
): Promise<ObserverListener> {
  signal.throwIfAborted();
  checkBundle(report);
  const bundle = Buffer.from(report);
  const listener = await listenHolder(identity, signal);
  let claimed = false;
  return {
    port: listener.port,
    close: () => listener.close(),
    async serve() {
      if (claimed) throw Error("observer-used");
      claimed = true;
      try {
        const channel = await listener.accept();
        await expectMarker(channel, request);
        await channel.send(response);
        await channel.send(bundle);
        signal.throwIfAborted();
      } finally {
        listener.close();
      }
    },
  };
}

export async function fetchObserver(
  identity: HolderIdentity,
  port: number,
  signal: AbortSignal,
): Promise<Buffer> {
  const channel = await connectHolder(port, identity, signal);
  try {
    // This is the only application frame the voter sends.
    await channel.send(request);
    await expectMarker(channel, response);
    const bytes = await channel.receive(observerLimit);
    signal.throwIfAborted();
    checkBundle(bytes);
    return bytes;
  } finally {
    channel.close();
  }
}
