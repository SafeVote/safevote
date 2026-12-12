// Verify each private selector in both browser APIs on the same offline page.
import assert from "node:assert/strict";
import { chosenEngine } from "../tests/browser.ts";
import { openReceiptCases } from "../tests/open-receipt-fixture.ts";
import { withPublicWorker } from "./test-public-worker.ts";

await withPublicWorker(async (worker, openDirect) => {
  const direct = await openDirect();
  try {
    for (const sample of openReceiptCases()) {
      const replies = await worker.evaluate(
        async (background, input) => {
          const decode = (field: "pin" | "code" | "query") =>
            Uint8Array.from(atob(input[field]), (c) => c.charCodeAt(0));
          const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
          const answers: string[] = [];
          for (const client of [input.foreground, background]) {
            const packet = decode("query");
            try {
              const pending = client.verifyOpenReceipt(
                "test",
                decode("pin"),
                decode("code"),
                packet,
              );
              packet.fill(0);
              answers.push(text.decode(await pending));
            } finally {
              packet.fill(0);
            }
          }
          return answers;
        },
        {
          foreground: direct,
          pin: Buffer.from(sample.pin, "hex").toString("base64"),
          code: Buffer.from(sample.code, "hex").toString("base64"),
          query: sample.input.toString("base64"),
        },
      );
      assert.deepEqual(replies, [sample.reply, sample.reply], sample.id);
      console.log(chosenEngine(), "open receipt", sample.id);
    }
  } finally {
    await direct.dispose();
  }
});
