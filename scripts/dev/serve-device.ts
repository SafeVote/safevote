// Install a single authorized public packet, or serve the pinned local store.
// Provisioning is a separate operator action, never an HTTP request.
import { devicePacketLimit } from "../../remote/format2/device-check.ts";
import { openDeviceStore } from "../../remote/format2/device-store.ts";
import { startDeviceServer } from "../../remote/format2/device-server.ts";

async function installBytes() {
  const packet = Buffer.alloc(devicePacketLimit);
  let length = 0;
  for await (const part of process.stdin) {
    const bytes: unknown = part;
    if (!Buffer.isBuffer(bytes) || bytes.length > packet.length - length)
      throw Error("invalid-wire");
    bytes.copy(packet, length);
    length += bytes.length;
  }
  return packet.subarray(0, length);
}

async function main() {
  const [operation, path, definition, election, ...extra] = process.argv.slice(2);
  if (
    (operation !== "install" && operation !== "serve") ||
    !path ||
    !definition ||
    !election ||
    extra.length
  )
    throw Error("invalid-arguments");
  const store = openDeviceStore(
    path,
    { definition, election },
    () => Math.floor(Date.now() / 1000),
    operation === "serve" ? "existing" : "install",
  );
  try {
    if (operation === "install") {
      const packet = await installBytes();
      try {
        await store.install(packet);
      } finally {
        packet.fill(0);
      }
      return;
    }
    const service = await startDeviceServer(store);
    try {
      await new Promise<void>((resolve) => {
        process.once("SIGINT", () => resolve());
        process.once("SIGTERM", () => resolve());
        process.stdout.write(service.origin + "\n");
      });
    } finally {
      await service.close();
    }
  } finally {
    store.close();
  }
}
main().catch(() => {
  process.stderr.write("Could not install or serve device evidence.\n");
  process.exitCode = 1;
});
