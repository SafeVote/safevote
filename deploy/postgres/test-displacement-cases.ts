import { replayDisplacementCases } from "../../specs/mbt/displacement-cases.ts";
import { grantFormat2 } from "./format2.ts";
import { connect, install } from "./transfer-fixture.ts";

const owner = connect("sv_owner");
try {
  await install(owner);
  await owner.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  await replayDisplacementCases(async (writer) => {
    await owner.query("CREATE ROLE " + writer + " LOGIN");
    await grantFormat2(owner, writer, "guarded");
    return connect(writer);
  });
} finally {
  await owner.end();
}
