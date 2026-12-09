// Container-only helper for the local rehearsal. SYNTHETIC DATA ONLY.
//
// The practice services listen on 127.0.0.1 unless given a TLS configuration,
// and they check the exact localhost Host header. A published container port
// arrives on the container's own interface instead. This wrapper starts the
// service, then relays TCP from that interface to the same loopback port, so a
// browser on the host can use http://localhost:PORT unchanged.
//
// It relays bytes and nothing else. Any peer on the container network can
// connect, so publish the port to the host's loopback address only and never
// use this in front of a real service.
//
//   node deploy/container/expose.ts PORT -- COMMAND [ARGUMENT...]
import { spawn } from "node:child_process";
import type { Server } from "node:net";
import { connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";

const [portText, separator, command, ...rest] = process.argv.slice(2);
const port = Number(portText);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || separator !== "--" || !command) {
  console.error("Usage: node deploy/container/expose.ts PORT -- COMMAND [ARGUMENT...]");
  process.exit(2);
}

// Loopback stays with the service. Binding the wildcard address would collide with it.
const addresses = Object.values(networkInterfaces())
  .flatMap((list) => list ?? [])
  .filter((a) => a.family === "IPv4" && !a.internal)
  .map((a) => a.address);
if (addresses.length === 0) {
  console.error("No container network interface to relay from");
  process.exit(2);
}

const child = spawn(command, rest, { stdio: "inherit" });
const servers: Server[] = addresses.map((address) =>
  createServer((inbound) => {
    const outbound = connect({ host: "127.0.0.1", port });
    const stop = (): void => {
      inbound.destroy();
      outbound.destroy();
    };
    inbound.on("error", stop);
    outbound.on("error", stop);
    inbound.pipe(outbound);
    outbound.pipe(inbound);
  })
    .on("error", () => {
      console.error("Relay could not listen");
      child.kill("SIGTERM");
    })
    .listen(port, address),
);

for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => child.kill(signal));
child.on("error", () => {
  console.error("Service could not start");
  process.exit(1);
});
child.on("exit", (code) => {
  for (const server of servers) server.close();
  process.exit(code ?? 1);
});
