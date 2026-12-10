// The organizer's private identity store is outside the ballot database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { runOrigins } from "../../tests/format2-origins.ts";
import { grantFormat2, openPostgresRecordingStore } from "./format2.ts";

const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const connect = (user: string) =>
  new Pool({ host: socket, user, database: "postgres", port: 5432, ssl: false });
const owner = connect("sv_owner");
try {
  await owner.query(readFileSync(new URL("002_format2.sql", import.meta.url), "utf8"));
  await owner.query("CREATE ROLE sv_origins LOGIN");
  await grantFormat2(owner, "sv_origins");
} finally {
  await owner.end();
}
const writer = connect("sv_origins");
try {
  await runOrigins((pins, initial) => openPostgresRecordingStore(writer, pins, initial));
} finally {
  await writer.end();
}
