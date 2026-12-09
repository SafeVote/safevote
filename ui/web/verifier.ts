/* Independent offline implementation of the remote-1 wire contract. */
const implementation = (() => {
  "use strict";
  const { p, q, g } = SafeVoteExample;
  const P = BigInt("0x" + p),
    Q = BigInt("0x" + q),
    G = BigInt("0x" + g);
  const enc = new TextEncoder();
  const fail = (code) => {
    throw new Error(code);
  };
  const need = (ok, code = "invalid-wire") => {
    if (!ok) fail(code);
  };
  const arr = (x, n) => {
    need(Array.isArray(x) && x.length === n);
    return x;
  };
  const many = (x, max) => {
    need(Array.isArray(x) && x.length <= max, "collection-limit");
    return x;
  };
  const hex = (bytes: ArrayLike<number>) =>
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  function raw(s: string, n: number) {
    need(typeof s === "string" && s.length === n * 2 && !/[^0-9a-f]/.test(s), "invalid-hex");
    return Uint8Array.from(s.match(/../g), (b) => parseInt(b, 16));
  }
  const num = (bytes) => BigInt("0x" + hex(bytes));
  const fixed = (n, width) => raw(n.toString(16).padStart(2 * width, "0"), width);
  const word = (n) => fixed(n, 4);
  const point = (n) => fixed(n, 512);
  const scalar = (n) => hex(fixed(n, 32));
  const scalarValue = (s) => num(raw(s, 32));
  const chunks = (n) => [hex(point(n).slice(0, 256)), hex(point(n).slice(256))];
  const group = (v) => {
    arr(v, 2);
    return num(cat(raw(v[0], 256), raw(v[1], 256)));
  };
  function count(s, max) {
    need(
      typeof s === "string" &&
        s.length > 0 &&
        s.length <= 10 &&
        !/[^0-9]/.test(s) &&
        (s.length === 1 || s[0] !== "0"),
      "invalid-decimal",
    );
    const n = Number(s);
    need(n <= max, "range-limit");
    return n;
  }
  function cat(...parts) {
    const out = new Uint8Array(parts.reduce((sum, b) => sum + b.length, 0));
    let i = 0;
    for (const b of parts) {
      out.set(b, i);
      i += b.length;
    }
    return out;
  }
  const sha = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
  const tag = (label, ...args) =>
    sha(cat(enc.encode("SafeVote/remote-1/" + label + "\0"), ...args));
  function pow(a: bigint, n: bigint) {
    let r = 1n;
    while (n > 0n) {
      if (n & 1n) r = (r * a) % P;
      a = (a * a) % P;
      n >>= 1n;
    }
    return r;
  }
  const member = (n) => n > 0n && n < P && pow(n, Q) === 1n;
  const cipher = (v) => {
    arr(v, 2);
    return v.map(group);
  };
  const pair = (v) => {
    arr(v, 2);
    return v.map(scalarValue);
  };
  const response = (v, error) => {
    const s = pair(v);
    need(
      s.every((n) => n < Q),
      error,
    );
    return s;
  };
  const validCT = (a, b) => a !== 1n && member(a) && member(b);
  const commit = (l, r, x, y, c, v) =>
    cat(point((pow(l, v) * pow(x, c)) % P), point((pow(r, v) * pow(y, c)) % P));
  function coin() {
    let n;
    do {
      n = num(crypto.getRandomValues(new Uint8Array(32)));
    } while (!n || n >= Q);
    return n;
  }
  const eq = (a, b) => hex(a) === hex(b);
  const same = (xs, op) => new Set(xs.map(op)).size === xs.length;
  const choice = (s) => {
    need(s === "yes" || s === "no", "invalid-choice");
    return s === "yes";
  };
  const rsaBytes = (s) => {
    const b = raw(s, 256);
    need(b[0] >= 128 && b[255] & 1, "invalid-election-keys");
    return b;
  };
  async function signed(modulus, message, signature) {
    const b = rsaBytes(modulus),
      sig = raw(signature, 256);
    const n = btoa(String.fromCharCode(...b))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n, e: "AQAB" },
      { name: "RSA-PSS", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify({ name: "RSA-PSS", saltLength: 32 }, key, sig, message);
  }
  async function configPin(c) {
    const [epoch, m, roll, k, issuer, intake, ws] = arr(c, 7);
    arr(ws, 4);
    const keys = [issuer, intake, ...ws].map(rsaBytes);
    const key = group(k);
    need(same(keys, hex) && key !== 1n && member(key), "invalid-election-keys");
    return tag("config", raw(epoch, 32), raw(m, 32), raw(roll, 32), point(key), ...keys);
  }
  async function quorum(ws, message, sigs, error) {
    many(sigs, 4);
    need(sigs.length >= 3, error);
    const seen = new Set();
    for (const sig of sigs) {
      const [index, s] = arr(sig, 2);
      const i = count(index, 0xffffffff);
      need(i < ws.length && !seen.has(i) && (await signed(ws[i], message, s)), error);
      seen.add(i);
    }
  }
  async function tree(entries) {
    if (!entries.length) return sha(new Uint8Array());
    let layer = await Promise.all(entries.map((v) => sha(cat(Uint8Array.of(0), v))));
    while (layer.length > 1) {
      const row = [];
      for (let i = 0; i < layer.length; i += 2)
        row.push(
          i + 1 < layer.length
            ? await sha(cat(Uint8Array.of(1), layer[i], layer[i + 1]))
            : layer[i],
        );
      layer = row;
    }
    return layer[0];
  }
  async function checkpoint(c, pin, cp) {
    const [phase, ns, r, sigs] = arr(cp, 4),
      size = count(ns, 256),
      root = raw(r, 32);
    need(phase === "snapshot" || phase === "close", "invalid-phase");
    need(size || eq(root, await tree([])), "invalid-checkpoint");
    const digest = await tag(phase, pin, word(size), root);
    await quorum(c[6], digest, sigs, "checkpoint-quorum");
    return { phase, size, root, digest };
  }
  async function admission(c, pin, body) {
    const [receipt, header, evidence] = arr(body, 3),
      cp = await checkpoint(c, pin, header);
    const [pos, commitment, sig] = arr(receipt, 3),
      i = count(pos, 255),
      entry = raw(commitment, 32);
    need(
      await signed(c[5], await tag("receipt", pin, word(i), entry), sig),
      "invalid-intake-receipt",
    );
    let status;
    if (i >= cp.size) {
      arr(evidence, 0);
      status = cp.phase === "close" ? "outside-close" : "awaiting-publication";
    } else {
      need(Array.isArray(evidence) && evidence.length, "inclusion-proof-needed");
      const [posted, path] = arr(evidence, 2),
        actual = raw(posted, 32);
      many(path, 8);
      let index = i,
        width = cp.size,
        consumed = 0,
        hash = await sha(cat(Uint8Array.of(0), actual));
      while (width > 1) {
        if (index % 2 || index + 1 < width) {
          need(consumed < path.length, "invalid-inclusion-proof");
          const sibling = raw(path[consumed++], 32);
          hash = await sha(
            cat(Uint8Array.of(1), ...(index % 2 ? [sibling, hash] : [hash, sibling])),
          );
        }
        index = Math.floor(index / 2);
        width = Math.ceil(width / 2);
      }
      need(consumed === path.length && eq(hash, cp.root), "invalid-inclusion-proof");
      status = !eq(entry, actual)
        ? "slot-conflict"
        : cp.phase === "close"
          ? "in-close"
          : "in-snapshot";
    }
    return { status, position: i, checkpoint: hex(cp.digest) };
  }
  async function prepare(key, pin, body) {
    const [option, n, w, simulation] = arr(body, 4),
      yes = choice(option),
      r = scalarValue(n),
      u = scalarValue(w);
    const [c, v] = response(simulation, "invalid-randomness");
    need(r > 0n && r < Q && u > 0n && u < Q, "invalid-randomness");
    const a = pow(G, r),
      b = (pow(key, r) * (yes ? G : 1n)) % P;
    const actual = cat(point(pow(G, u)), point(pow(key, u)));
    const fake = commit(G, key, a, yes ? b : (b * pow(G, Q - 1n)) % P, c, v);
    const h =
      num(
        await tag(
          "bit",
          pin,
          point(key),
          point(a),
          point(b),
          ...(yes ? [fake, actual] : [actual, fake]),
        ),
      ) % Q;
    const realC = (h + Q - c) % Q,
      real = [scalar(realC), scalar((u + Q - ((realC * r) % Q)) % Q)];
    const simulated = [scalar(c), scalar(v)];
    return [[chunks(a), chunks(b)], ...(yes ? [simulated, real] : [real, simulated])];
  }
  function ballotBytes(b) {
    const [ct, z, o] = arr(b, 3);
    return cat(
      ...cipher(ct).map(point),
      ...pair(z).map((x) => fixed(x, 32)),
      ...pair(o).map((x) => fixed(x, 32)),
    );
  }
  async function bitOK(pin, key, ballot) {
    const [ct, z, o] = arr(ballot, 3),
      [a, b] = cipher(ct),
      [c0, v0] = pair(z),
      [c1, v1] = pair(o);
    if ([c0, v0, c1, v1].some((n) => n >= Q) || !validCT(a, b)) return false;
    const h = await tag(
      "bit",
      pin,
      point(key),
      point(a),
      point(b),
      commit(G, key, a, b, c0, v0),
      commit(G, key, a, (b * pow(G, Q - 1n)) % P, c1, v1),
    );
    return (c0 + c1) % Q === num(h) % Q;
  }
  async function readResult(c, pin, cpWire, data) {
    const cp = await checkpoint(c, pin, cpWire);
    need(cp.phase === "close", "close-required");
    const [n, ct, y, proof] = arr(data, 4),
      turnout = count(n, 256),
      yes = count(y, 256);
    need(yes <= turnout && turnout <= cp.size, "invalid-turnout");
    const [a, b] = cipher(ct),
      [challenge, v] = response(proof, "invalid-tally-decryption"),
      key = group(c[3]);
    const stmt = await tag("aggregate", cp.digest, word(turnout), point(a), point(b));
    const pair = commit(G, a, key, (b * pow(G, (Q - BigInt(yes)) % Q)) % P, challenge, v);
    need(
      validCT(a, b) && num(await tag("decrypt", stmt, word(yes), pair)) % Q === challenge,
      "invalid-tally-decryption",
    );
    const message = await tag("result", stmt, word(yes), fixed(challenge, 32), fixed(v, 32));
    return { cp, turnout, yes, message, a, b };
  }
  async function audit(c, pin, body) {
    const [cp, data, roll, rows, blind] = arr(body, 5),
      r = await readResult(c, pin, cp, data);
    const handles = many(roll, 256).map((h) => raw(h, 32)),
      key = group(c[3]),
      pad = scalarValue(blind);
    need(
      same(handles, hex) && eq(await tag("roll", word(handles.length), ...handles), raw(c[2], 32)),
      "roll-mismatch",
    );
    many(rows, 256);
    need(rows.length === r.cp.size, "admissions-mismatch");
    const registry = new Set(handles.map(hex)),
      ranks = new Set(),
      salts = new Set(),
      ciphertexts = new Set();
    const entries = [],
      winners = new Map();
    for (const [i, row] of rows.entries()) {
      const [h, n, salt, b, auth, receipt] = arr(row, 6),
        handle = hex(raw(h, 32)),
        rank = count(n, 0xffffffff);
      const bytes = ballotBytes(b),
        saltBytes = raw(salt, 32);
      const entry = await tag("submission", pin, saltBytes, raw(h, 32), word(rank), bytes);
      entries.push(entry);
      need(rank > 0 && registry.has(handle), "ineligible-authorization");
      const id = handle + "/" + rank,
        ctID = hex(bytes.slice(0, 1024));
      need(!ranks.has(id), "duplicate-authorization");
      ranks.add(id);
      need(!salts.has(hex(saltBytes)), "reused-salt");
      salts.add(hex(saltBytes));
      need(!ciphertexts.has(ctID), "replayed-ciphertext");
      ciphertexts.add(ctID);
      need(await signed(c[4], await tag("authorize", pin, entry), auth), "invalid-authorization");
      need(
        await signed(c[5], await tag("receipt", pin, word(i), entry), receipt),
        "invalid-intake-receipt",
      );
      need(await bitOK(pin, key, b), "invalid-binary-proof");
      if (!winners.has(handle) || winners.get(handle).rank < rank)
        winners.set(handle, { rank, ct: cipher(b[0]) });
    }
    need(eq(await tree(entries), r.cp.root), "admissions-mismatch");
    let a = pow(G, pad),
      b = pow(key, pad);
    for (const win of winners.values()) {
      a = (a * win.ct[0]) % P;
      b = (b * win.ct[1]) % P;
    }
    need(
      pad > 0n && pad < Q && winners.size === r.turnout && a === r.a && b === r.b,
      "effective-aggregate-mismatch",
    );
    return { resultMessage: hex(r.message) };
  }
  async function evaluate(req) {
    try {
      const [version, op, trust, body] = arr(req, 4);
      need(version === "safevote-1", "unknown-version");
      const [expected, c] = arr(trust, 2),
        pin = await configPin(c);
      need(eq(pin, raw(expected, 32)), "election-pin-mismatch");
      let fields;
      switch (op) {
        case "remote-receipt":
          fields = await admission(c, pin, body);
          break;
        case "remote-private-audit":
          fields = await audit(c, pin, body);
          break;
        case "remote-result": {
          const [cp, data, sigs] = arr(body, 3),
            r = await readResult(c, pin, cp, data);
          await quorum(c[6], r.message, sigs, "result-quorum");
          fields = {
            checkpoint: hex(r.cp.digest),
            turnout: r.turnout,
            yes: r.yes,
            no: r.turnout - r.yes,
          };
          break;
        }
        case "remote-prefix": {
          const [old, newer, xs] = arr(body, 3),
            a = await checkpoint(c, pin, old),
            b = await checkpoint(c, pin, newer);
          const records = many(xs, 256).map((h) => raw(h, 32));
          need(
            a.size <= b.size &&
              b.size === records.length &&
              (a.phase !== "close" || (b.phase === "close" && a.size === b.size)) &&
              eq(await tree(records.slice(0, a.size)), a.root) &&
              eq(await tree(records), b.root),
            "inconsistent-history",
          );
          fields = { from: hex(a.digest), to: hex(b.digest) };
          break;
        }
        case "remote-prepare":
          fields = { ballot: await prepare(group(c[3]), pin, body) };
          break;
        case "remote-challenge": {
          const [ballot, v, n] = arr(body, 3),
            yes = choice(v),
            nonce = scalarValue(n),
            [a, b] = cipher(ballot[0]);
          const k = group(c[3]);
          need(
            nonce > 0n &&
              nonce < Q &&
              pow(G, nonce) === a &&
              (pow(k, nonce) * (yes ? G : 1n)) % P === b &&
              (await bitOK(pin, k, ballot)),
            "opening-mismatch",
          );
          fields = { status: "challenge-matches" };
          break;
        }
        default:
          fail("unknown-operation");
      }
      return { version: 1, ok: true, result: { check: op, electionPin: hex(pin), ...fields } };
    } catch (e) {
      return { version: 1, ok: false, error: e.message };
    }
  }
  return {
    evaluate,
    arr,
    count,
    rsaBytes,
    signed,
    member,
    pair,
    commit,
    prepare,
    bitOK,
    quorum,
    configPin,
    tree,
    tag,
    sha,
    cat,
    word,
    raw,
    hex,
    point,
    scalar,
    chunks,
    group,
    num,
    coin,
    ballotBytes,
    cipher,
    pow,
    P,
    Q,
    G,
  };
})();

declare global {
  var SafeVoteWeb: typeof implementation;
}
globalThis.SafeVoteWeb = implementation;
export {};
