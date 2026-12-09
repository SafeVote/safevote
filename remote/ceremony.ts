/* File exchange for independent operators. Only public.json and delivery.json
   leave an operator directory. Verify the election pin through another channel. */
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { B, W, privateKey, publicKey, read, save, verify } from "./shared.ts";
import { contribute, distribute, receive } from "./guardians.ts";
import { assemble } from "./operations.ts";
import { openIntake } from "./intake.ts";
const { need } = B;

export async function createOperator(dir, epoch, role, index) {
  W.raw(epoch, 32);
  const limit = { guardian: 3, witness: 4, intake: 1 };
  need(
    Object.hasOwn(limit, role) && Number.isInteger(index) && index > 0 && index <= limit[role],
    "invalid-role",
  );
  mkdirSync(dir, { mode: 0o700 });
  if (role === "guardian") {
    const { local, announcement } = await contribute(epoch, index);
    save(join(dir, "local.json"), { role, ...local });
    save(join(dir, "public.json"), { role, ...announcement });
  } else {
    const key = privateKey();
    save(join(dir, "local.json"), { role, epoch, i: index, key });
    save(join(dir, "public.json"), { role, epoch, i: index, modulus: publicKey(key) });
  }
}

export async function configure(out, spec, roll, announcements) {
  const { epoch, start, stop, title, contests } = spec;
  need(
    announcements.length === 8 && announcements.every((a) => a.epoch === epoch),
    "invalid-operator-set",
  );
  const get = (role, i) => {
    const matches = announcements.filter((a) => a.role === role && a.i === i);
    need(matches.length === 1, "invalid-operator-set");
    return matches[0];
  };
  const result = await assemble(
    epoch,
    { title, contests },
    start,
    stop - start,
    roll,
    [1, 2, 3].map((i) => get("guardian", i)),
    get("intake", 1).modulus,
    [1, 2, 3, 4].map((i) => get("witness", i).modulus),
  );
  mkdirSync(out, { mode: 0o700 });
  save(join(out, "election.json"), result.trust);
  save(join(out, "roll.json"), result.roll);
  return { pin: result.e.pin };
}
async function bound(dir, pin, publicDir) {
  const local = read(join(dir, "local.json")),
    trust = read(join(publicDir, "election.json"));
  need(pin === trust[0] && local.epoch === trust[1][0], "wrong-election");
  verify("box-config", trust, []);
  const e = await B.election(trust[0], trust[1]);
  const peers = trust[1][7].map(([a, b, transport], k) => ({
    i: k + 1,
    epoch: local.epoch,
    commitments: [a, b],
    transport,
  }));
  const i = local.i - 1;
  if (local.role === "guardian") {
    const own = peers[i];
    need(
      own.transport === publicKey(local.transport) &&
        own.commitments.every(
          ([value], k) => W.group(value) === W.pow(W.G, W.num(W.raw(local.secrets[k], 32))),
        ),
      "wrong-guardian-roster",
    );
  } else {
    need(
      publicKey(local.key) === (local.role === "intake" ? e.intake : e.witnesses[i]),
      "wrong-operator-key",
    );
  }
  // Never release evaluations of the same polynomial to a second roster.
  const lock = join(dir, "bound.json");
  if (!existsSync(lock)) save(lock, pin);
  need(read(lock) === pin, "operator-already-bound");
  return { local, e, trust, peers };
}
export async function deliver(dir, pin, publicDir) {
  const { local, peers } = await bound(dir, pin, publicDir);
  need(local.role === "guardian", "wrong-role");
  save(join(dir, "delivery.json"), { pin, i: local.i, values: await distribute(local, peers) });
}
export async function activate(dir, pin, publicDir, deliveries = []) {
  const { local, e, trust, peers } = await bound(dir, pin, publicDir);
  const i = local.i - 1;
  if (local.role === "guardian") {
    const rows = [...deliveries].sort((a, b) => a.i - b.i);
    need(
      rows.length === 3 &&
        rows.every((r, j) => r.pin === pin && r.i === j + 1 && r.values.length === 3),
      "invalid-delivery-set",
    );
    const share = await receive(
      local,
      peers,
      rows.map((r) => r.values[i]),
    );
    need(
      W.pow(W.G, W.num(W.raw(share.secret, 32))) === B.shareKey(e, local.i),
      "wrong-guardian-key",
    );
    save(join(dir, "guardian.json"), { pin, ...share });
  } else if (local.role === "witness") {
    save(join(dir, "witness.json"), { pin, i, key: local.key });
  } else {
    const sub = join(dir, "service");
    mkdirSync(sub, { mode: 0o700 });
    save(join(sub, "key.json"), local.key);
    save(join(sub, "election.json"), trust);
    save(join(sub, "roll.json"), read(join(publicDir, "roll.json")));
    const db = await openIntake(sub, undefined, true);
    db.close();
  }
}
