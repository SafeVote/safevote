// Only synthetic, public fixture bytes. Feed the same packet to both simulator processes.
import { draftFixture } from "../draft-fixture.ts";

const f = draftFixture();
for (const field of [
  f.pin,
  f.code,
  f.handle,
  f.credential,
  f.seed,
  f.selection,
  f.evidence,
  f.signature,
  f.presentation,
  f.review,
  f.submission,
  f.staleSelection,
]) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(field.length);
  process.stdout.write(size);
  process.stdout.write(field);
}
