// A one-peer loopback transport for the synthetic holder enrollment rehearsal.
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import type { Socket } from "node:net";
import { connect, createServer, type TLSSocket, type SecureContextOptions } from "node:tls";

export interface HolderIdentity {
  readonly cert: Buffer;
  readonly key: Buffer;
  readonly peer: Buffer;
}
export interface HolderChannel {
  send(bytes: Uint8Array): Promise<void>;
  receive(limit: number): Promise<Buffer>;
  close(): void;
}
interface HolderListener {
  port: number;
  accept(): Promise<HolderChannel>;
  close(): void;
}

const maxFrame = 46 * 1024 * 1024;
const timeout = 120_000;
const host = "127.0.0.1";
const welcome = Buffer.from("SVH1");
const failure = () => Error("Holder channel closed");
const validSize = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= maxFrame;

function options(identity: HolderIdentity, peer: X509Certificate): SecureContextOptions {
  return {
    cert: identity.cert,
    key: identity.key,
    ca: peer.toString(),
    minVersion: "TLSv1.3",
    maxVersion: "TLSv1.3",
  };
}

function channel(socket: TLSSocket, pin: Buffer, signal: AbortSignal): HolderChannel {
  const stopped = new AbortController();
  let reading = false;
  let writing = false;
  function close(): void {
    signal.removeEventListener("abort", close);
    stopped.abort();
    socket.destroy();
  }
  socket.on("error", close);
  socket.once("close", close);
  socket.once("end", close);
  socket.setTimeout(timeout, close);
  signal.addEventListener("abort", close, { once: true });
  if (signal.aborted || !socket.authorized || !socket.getPeerX509Certificate()?.raw.equals(pin)) {
    close();
    throw failure();
  }

  async function readExactly(size: number): Promise<Buffer> {
    const output = Buffer.alloc(size);
    let offset = 0;
    try {
      while (offset < size) {
        if (stopped.signal.aborted) throw failure();
        if (!socket.readableLength) {
          await once(socket, "readable", { signal: stopped.signal });
          continue;
        }
        const bytes: unknown = socket.read(Math.min(size - offset, socket.readableLength));
        if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw failure();
        offset += bytes.copy(output, offset);
        bytes.fill(0);
      }
      return output;
    } catch {
      output.fill(0);
      throw failure();
    }
  }
  return {
    close,
    async send(bytes) {
      if (writing || stopped.signal.aborted || !validSize(bytes.byteLength)) throw failure();
      writing = true;
      const deadline = setTimeout(close, timeout);
      try {
        const header = Buffer.alloc(4);
        header.writeUInt32BE(bytes.byteLength);
        socket.write(header);
        await new Promise<void>((resolve, reject) => {
          socket.write(bytes, (err) => (err ? reject(failure()) : resolve()));
        });
      } catch {
        close();
        throw failure();
      } finally {
        writing = false;
        clearTimeout(deadline);
      }
    },
    async receive(limit) {
      if (reading || stopped.signal.aborted || !validSize(limit)) throw failure();
      reading = true;
      const deadline = setTimeout(close, timeout);
      try {
        const length = (await readExactly(4)).readUInt32BE();
        if (!validSize(length) || length > limit) throw failure();
        return await readExactly(length);
      } catch {
        close();
        throw failure();
      } finally {
        reading = false;
        clearTimeout(deadline);
      }
    },
  };
}

export async function listenHolder(
  identity: HolderIdentity,
  signal: AbortSignal,
): Promise<HolderListener> {
  signal.throwIfAborted();
  const pin = new X509Certificate(identity.peer);
  const server = createServer({
    ...options(identity, pin),
    requestCert: true,
    rejectUnauthorized: true,
    handshakeTimeout: timeout,
  });
  server.maxConnections = 1;
  const listening = Promise.withResolvers<void>();
  const accepted = Promise.withResolvers<HolderChannel>();
  // The caller may start accept() after a peer disconnects.
  void accepted.promise.catch(() => {});
  let raw: Socket | undefined;
  let connected: HolderChannel | undefined;
  let claimed = false;
  let closed = false;
  const deadline = setTimeout(close, timeout);
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    signal.removeEventListener("abort", close);
    server.close();
    raw?.destroy();
    connected?.close();
    listening.reject(failure());
    accepted.reject(failure());
  }
  signal.addEventListener("abort", close, { once: true });
  server.on("error", close);
  server.on("tlsClientError", close);
  server.on("connection", (socket: Socket) => {
    raw = socket;
    socket.once("close", close);
  });
  async function admit(socket: TLSSocket): Promise<void> {
    try {
      const peer = channel(socket, pin.raw, signal);
      connected = peer;
      server.close();
      // TLS 1.3 clients learn whether their cert was accepted after secureConnect.
      await peer.send(welcome);
      clearTimeout(deadline);
      accepted.resolve(peer);
    } catch {
      close();
    }
  }
  server.on("secureConnection", (socket) => {
    void admit(socket);
  });
  server.listen({ host, port: 0, backlog: 1, signal }, listening.resolve);
  await listening.promise;
  const address = server.address();
  if (!address || typeof address === "string") {
    close();
    throw failure();
  }
  return {
    port: address.port,
    close,
    async accept() {
      if (closed || claimed) throw failure();
      claimed = true;
      return accepted.promise;
    },
  };
}

export async function connectHolder(
  port: number,
  identity: HolderIdentity,
  signal: AbortSignal,
): Promise<HolderChannel> {
  signal.throwIfAborted();
  const pin = new X509Certificate(identity.peer);
  const socket = connect({ ...options(identity, pin), host, port, rejectUnauthorized: true });
  // Bound TCP setup and TLS negotiation before receive() installs its own deadline.
  const handshake = new AbortController();
  const stop = () => handshake.abort();
  socket.once("close", stop);
  const deadline = setTimeout(stop, timeout);
  try {
    await once(socket, "secureConnect", { signal: AbortSignal.any([signal, handshake.signal]) });
    const peer = channel(socket, pin.raw, signal);
    const ack = await peer.receive(welcome.length);
    if (!ack.equals(welcome)) throw failure();
    return peer;
  } catch {
    socket.destroy();
    throw failure();
  } finally {
    clearTimeout(deadline);
    socket.removeListener("close", stop);
  }
}
