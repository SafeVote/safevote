// The host receives one length-delimited stream of synthetic, independently signed fixtures.
import { amendmentPractice, draftFixture, reissuePractice } from "../draft-fixture.ts";
const f = draftFixture();
const a = amendmentPractice();
const r = reissuePractice();
for (const field of [
  f.pin,
  f.code,
  f.handle,
  f.credential,
  f.seed,
  f.choices,
  f.evidence,
  f.signature,
  f.review,
  f.submission,
  f.changedEvidence,
  f.presentation,
  f.selection,
  f.staleSelection,
  a.handle,
  a.credential,
  a.evidence,
  a.next,
  r.pin,
  r.code,
  r.handle,
  r.oldCredential,
  r.newCredential,
  r.evidence,
  r.nextEvidence,
]) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(field.length);
  process.stdout.write(length);
  process.stdout.write(field);
}
