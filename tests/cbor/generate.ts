// Rebuild the public corpus from inputs alone. Keep the original vectors.txt
// independent: never read it here or overwrite answers during a test.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { answer, askLean, request, unhex, type Entry } from "./lines.ts";
import { synthetic } from "./synthetic.ts";

const notice = `# The examples of this section and what the comments say of them were taken
# from IETF RFC 8949. Please reproduce this note if possible. The answers are
# this project's own.
#
# Copyright (c) 2020 IETF Trust and the persons identified as authors of the
# code. All rights reserved.
#
# Redistribution and use in source and binary forms, with or without
# modification, is permitted pursuant to, and subject to the license terms
# contained in, the Revised BSD License set forth in Section 4.c of the IETF
# Trust's Legal Provisions Relating to IETF Documents
# (https://trustee.ietf.org/license-info).`;

// Read only the pinned text edition, whose printed line breaks and table
// borders define this extraction. Store no SafeVote results in the excerpt.
function extract(path: string): string {
  const bytes = readFileSync(path);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "f1164a5b31a39350ad46abe29b83575eb933ca6c45366989c118b6b1058a214a",
    "unexpected RFC 8949 text",
  );
  const lines = bytes.toString("utf8").split("\n");
  const rows: string[] = [];
  let diagnostic: string[] = [];
  let encoded = "";
  for (const line of lines.slice(2763, 2934)) {
    if (line.startsWith("   +")) {
      assert.match(encoded, /^0x(?:[0-9a-f]{2})+$/);
      rows.push(encoded.slice(2) + " " + diagnostic.join(" "));
      diagnostic = [];
      encoded = "";
    } else {
      const [, left, right] = line.split("|");
      assert(left && right);
      if (left.trim()) diagnostic.push(left.trim());
      encoded += right.trim();
    }
  }
  assert.equal(rows.length, 81);
  // F.1 prints several comma-separated examples per heading. The reserved
  // additional-information list ends with a comma in the original text.
  const groups = lines
    .slice(3429, 3483)
    .join("\n")
    .split("\n\n")
    .filter((group) => group.includes(":  "))
    .map((group) =>
      group
        .replace(/^\s*Subkind \d+:\n/, "")
        .trim()
        .replace(/\s+/g, " ")
        .replace(/,$/, ""),
    );
  return [notice, rows.join("\n"), groups.join("\n")].join("\n\n") + "\n";
}

const rule = "# " + "=".repeat(76);
const intro = `# Vectors for the encoding of format 2: deterministic CBOR restricted to unsigned
# integers, byte strings, text strings and arrays (docs/spec/02-encoding.md).
#
# A line that starts with \`#\` is a comment and an empty line means nothing. The
# other lines come in pairs: a request and the answer every implementation gives.
#
#   request   <entry> <depth> <size> <hex>
#   answer    accept <bytes read> <value>
#             refuse <code>
#
# A request for the empty input ends after the size.
#
# README.md beside this file explains the entries, the limits, the notation of
# the value and where the examples of RFC 8949 come from.`;

/** The ordinary test already compares both codecs. Standalone generation
 * checks native answers before writing a single byte to stdout. */
export function generate(verifyNative = false): string {
  const out = [intro];
  const requests: string[] = [];
  const answers: string[] = [];
  function section(title: string) {
    out.push([rule, title, rule].join("\n"));
  }
  function add(label: string, bytes: Uint8Array, entry: Entry = "item", depth = 16, size = 65536) {
    const limits = { depth, size };
    const line = request(entry, limits, bytes);
    const result = answer(entry, limits, bytes);
    requests.push(line);
    answers.push(result);
    out.push(["# " + label, line, result].join("\n"));
    return result;
  }
  synthetic(section, add);
  assert.equal(requests.length, 303);

  const excerpt = readFileSync(new URL("./rfc8949.txt", import.meta.url), "utf8");
  const [attribution, table, groups] = excerpt.trimEnd().split("\n\n");
  assert.equal(attribution, notice);
  assert(table && groups);
  section(`# RFC 8949, Appendix A: Examples of Encoded CBOR Data Items
# Every row of the RFC's table 6, in its order. A comment is the diagnostic
# notation the RFC gives. Where the subset has the item, the answer is that
# notation. README.md says where the text was fetched and under what terms.
#
${notice}`);
  let accepted = 0;
  for (const row of table.split("\n")) {
    const at = row.indexOf(" ");
    assert(at > 0);
    const bytes = unhex(row.slice(0, at));
    const label = row.slice(at + 1);
    const result = add(label, bytes);
    if (result.startsWith("accept ")) {
      assert.equal(result, `accept ${bytes.length} ${label}`);
      accepted++;
    }
  }
  assert.equal(accepted, 24);
  assert.equal(requests.length, 303 + 81);
  section(`# RFC 8949, Appendix F.1: Examples of CBOR Data Items That Are Not Well-Formed
# Every example of the RFC's list, under the RFC's own heading. All are refused.
# The code is the one for the first thing wrong that this decoder meets, so a
# map that is also cut short is refused as a map.
#
${notice}`);
  for (const group of groups.split("\n")) {
    const [heading, examples] = group.split(": ");
    assert(heading && examples);
    out.push("# " + "-".repeat(76) + "\n# " + heading);
    for (const example of examples.split(", ")) {
      assert.match(add(example, unhex(example.replaceAll(" ", ""))), /^refuse /);
    }
  }
  assert.equal(requests.length, 303 + 81 + 94);
  if (verifyNative) assert.deepEqual(askLean(requests), answers);
  return out.join("\n\n") + "\n";
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length === 0) process.stdout.write(generate(true));
  else if (args.length === 2 && args[0] === "--extract-rfc" && args[1])
    process.stdout.write(extract(args[1]));
  else throw Error("Usage: node tests/cbor/generate.ts [--extract-rfc rfc8949.txt]");
}
