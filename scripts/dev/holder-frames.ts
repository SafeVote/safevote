import type { HolderChannel } from "./holder-channel.ts";

const sessions = new WeakSet<HolderChannel>();

export function start(channel: HolderChannel): void {
  if (sessions.has(channel)) throw Error("enrollment-used");
  sessions.add(channel);
}

export async function fixed(channel: HolderChannel, size: number): Promise<Buffer> {
  const message = await channel.receive(size);
  if (message.length !== size) throw Error("invalid-wire");
  return message;
}
