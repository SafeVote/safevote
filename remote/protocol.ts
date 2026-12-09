/* Shared browser and Node primitives. Only private status proofs read the wall clock. */
const implementation = (() => {
  "use strict";
  const W = SafeVoteWeb;
  const {
    P,
    Q,
    G,
    num,
    hex,
    raw,
    cat,
    point,
    word,
    scalar,
    group,
    pow,
    coin,
    sha,
    arr,
    count,
    rsaBytes,
    member,
    pair,
    commit,
    signed,
    cipher,
  } = W;
  const need = (ok, message = "invalid-record") => {
    if (!ok) throw Error(message);
  };
  const utf8 = (s) => new TextEncoder().encode(s);
  const json = (j) => utf8(JSON.stringify(j));
  const hash = (tag, ...fields) => sha(cat(utf8("SafeVote/box-1/" + tag + "\0"), ...fields));
  const challenge = async (tag: string, ...fields: Uint8Array[]) =>
    num(await hash(tag, ...fields)) % Q;
  const number = (s) => count(s, 0xffffffff);
  const random = (size) => crypto.getRandomValues(new Uint8Array(size));
  const pinFor = async (cfg) => hex(await hash("config", json(cfg)));
  const empty = () => hash("roll");
  const addKey = (previous, key) => hash("key", previous, rsaBytes(key));
  const response = (c: bigint, w: bigint, secret: bigint) => [
    scalar(c),
    scalar((w + Q - ((c * secret) % Q)) % Q),
  ];
  const product = (cts: bigint[][]) =>
    cts.reduce(([a, b], [x, y]) => [(a * x) % P, (b * y) % P], [1n, 1n]);
  function text(h) {
    need(typeof h === "string" && h.length <= 616 && h.length % 2 === 0);
    const s = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      raw(h, h.length / 2),
    );
    need(/^[ -~]+$/.test(s) && s.trim() === s, "invalid-label");
    return s;
  }
  const unique = (xs) => new Set(xs).size === xs.length;
  const shareKey = (e, i) => (e.key * pow(e.slope, BigInt(i))) % P;
  async function election(pin, cfg) {
    const [epoch, title, races, start, stop, eligible, roll, guardians, intake, witnesses] = arr(
      cfg,
      10,
    );
    need((await pinFor(cfg)) === pin, "election-pin-mismatch");
    const keys = [intake, ...arr(witnesses, 4), ...arr(guardians, 3).map((g) => arr(g, 3)[2])];
    keys.forEach(rsaBytes);
    need(unique(keys) && number(start) < number(stop) && number(eligible) > 0);
    raw(roll, 32);
    need(Array.isArray(races) && races.length >= 1 && races.length <= 16);
    const contests: { name: string; choices: string[] }[] = races.map((race) => {
      const [name, names] = arr(race, 2);
      need(Array.isArray(names) && names.length >= 2 && names.length <= 31);
      const choices = [...names.map(text), "Leave blank"];
      need(unique(choices));
      return { name: text(name), choices };
    });
    const width = contests.reduce((s, r) => s + r.choices.length, 0);
    need(width <= 128 && unique(contests.map((r) => r.name)));
    const coefficients = [1n, 1n],
      seen = new Set();
    for (const [i, guardian] of arr(guardians, 3).entries()) {
      for (const [j, coefficient] of guardian.slice(0, 2).entries()) {
        const [value, proof] = arr(coefficient, 2),
          x = group(value),
          [c, v] = pair(proof);
        need(!seen.has(x) && x !== 1n && member(x) && c < Q && v < Q, "invalid-coefficient");
        seen.add(x);
        const r = (pow(G, v) * pow(x, c)) % P;
        need(
          c ===
            (await challenge(
              "knowledge",
              raw(epoch, 32),
              word(i + 1),
              word(j),
              point(x),
              point(r),
            )),
          "invalid-knowledge-proof",
        );
        coefficients[j] = (coefficients[j] * x) % P;
      }
    }
    const [key, slope] = coefficients;
    const e = {
      pin,
      bytes: raw(pin, 32),
      title: text(title),
      contests,
      width,
      start: +start,
      stop: +stop,
      eligible: +eligible,
      roll,
      key,
      slope,
      intake,
      witnesses,
      keys,
    };
    need(key !== 1n && slope !== 1n && [1, 2, 3].every((i) => shareKey(e, i) !== 1n));
    return e;
  }

  const scheme = { name: "RSA-PSS", hash: "SHA-256" };
  const generate = () =>
    crypto.subtle.generateKey(
      { ...scheme, modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1) },
      true,
      ["sign", "verify"],
    );
  const sign = async (key, data) =>
    hex(new Uint8Array(await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, key, data)));
  const modulus = async (key) => {
    const { n } = await crypto.subtle.exportKey("jwk", key);
    return hex(
      Uint8Array.from(atob(n.replaceAll("-", "+").replaceAll("_", "/")), (v) => v.charCodeAt(0)),
    );
  };
  async function wrappingKey(password, salt) {
    need(typeof password === "string" && password.length >= 12, "passphrase-too-short");
    const secret = await crypto.subtle.importKey("raw", utf8(password), "PBKDF2", false, [
      "deriveKey",
    ]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, hash: "SHA-256", iterations: 600000 },
      secret,
      { name: "AES-GCM", length: 256 },
      false,
      ["wrapKey", "unwrapKey"],
    );
  }
  async function register(password: string): Promise<["sv-key-1", string, string, string, string]> {
    const keys = await generate(),
      voter = await modulus(keys.publicKey),
      salt = random(16),
      iv = random(12);
    const wrapped = await crypto.subtle.wrapKey(
      "pkcs8",
      keys.privateKey,
      await wrappingKey(password, salt),
      { name: "AES-GCM", iv, additionalData: rsaBytes(voter) },
    );
    return ["sv-key-1", voter, hex(salt), hex(iv), hex(new Uint8Array(wrapped))];
  }
  async function openCredential(file, password, forRewrapping) {
    const [version, voter, salt, iv, blob] = arr(file, 5);
    need(
      version === "sv-key-1" && typeof blob === "string" && blob.length <= 4096,
      "invalid-credential",
    );
    const key = await crypto.subtle.unwrapKey(
      "pkcs8",
      raw(blob, blob.length / 2),
      await wrappingKey(password, raw(salt, 16)),
      { name: "AES-GCM", iv: raw(iv, 12), additionalData: rsaBytes(voter) },
      scheme,
      forRewrapping,
      ["sign"],
    );
    const test = random(32);
    need(await signed(voter, test, await sign(key, test)), "wrong-credential");
    return { voter, key };
  }
  const unlock = (file, password) => openCredential(file, password, false);
  // Only transiently allow WebCrypto to rewrap the backup. The raw RSA
  // private key and the original passphrase never go into browser storage.
  async function protect(file, password, aes, params) {
    const { voter, key } = await openCredential(file, password, true);
    const iv = random(12);
    const wrapped = await crypto.subtle.wrapKey("pkcs8", key, aes, params);
    const publicPart = await crypto.subtle.encrypt({ ...params, iv }, aes, rsaBytes(voter));
    return { wrapped, publicPart, iv };
  }

  const statusHash = (e, voter, second, nonce) =>
    hash("status", e.bytes, rsaBytes(voter), word(second), raw(nonce, 32));
  async function statusRequest(e, { voter, key }, second = Math.floor(Date.now() / 1000)) {
    const nonce = hex(random(32));
    return [
      voter,
      String(second),
      nonce,
      await sign(key, await statusHash(e, voter, second, nonce)),
    ];
  }
  async function statusVoter(e, proof, now = Math.floor(Date.now() / 1000)) {
    const [voter, t, nonce, signature] = arr(proof, 4);
    const second = number(t);
    need(Math.abs(now - second) <= 90, "status-expired");
    need(
      await signed(voter, await statusHash(e, voter, second, nonce), signature),
      "invalid-status-proof",
    );
    return voter;
  }
  const tracker = (e, body) => hash("cast", e.bytes, json(body));
  const scope = (e, voter, revision, i) => cat(e.bytes, rsaBytes(voter), word(revision), word(i));
  const select = (ctx, j) => hash("selection", ctx, word(j));
  async function prepare(
    e: Awaited<ReturnType<typeof election>>,
    voter: string,
    revision: number,
    marks: number[],
  ) {
    need(Number.isInteger(revision) && revision > 0 && revision < 2 ** 32);
    arr(marks, e.contests.length);
    const races = [],
      openings = [];
    for (const [i, race] of e.contests.entries()) {
      const ctx = scope(e, voter, revision, i),
        bits = [],
        nonces = [];
      need(
        Number.isInteger(marks[i]) && marks[i] >= 0 && marks[i] < race.choices.length,
        "missing-choice",
      );
      for (const j of race.choices.keys()) {
        const r = coin();
        nonces.push(r);
        bits.push(
          await W.prepare(e.key, await select(ctx, j), [
            marks[i] === j ? "yes" : "no",
            scalar(r),
            scalar(coin()),
            [scalar(coin()), scalar(coin())],
          ]),
        );
      }
      const w = coin();
      const c = await challenge(
        "one",
        ctx,
        await hash("vector", json(bits)),
        point(pow(G, w)),
        point(pow(e.key, w)),
      );
      races.push([bits, response(c, w, nonces.reduce((a, b) => a + b, 0n) % Q)]);
      openings.push(nonces);
    }
    return { body: [voter, String(revision), races], openings };
  }
  async function checkBody(e, body) {
    const [voter, revision, races] = arr(body, 3),
      cts = [];
    need(number(revision) > 0);
    for (const [i, race] of arr(races, e.contests.length).entries()) {
      const [bits, proof] = arr(race, 2),
        ctx = scope(e, voter, +revision, i),
        [c, v] = pair(proof);
      need(c < Q && v < Q, "invalid-contest-proof");
      for (const [j, bit] of arr(bits, e.contests[i].choices.length).entries())
        need(await W.bitOK(await select(ctx, j), e.key, bit), "invalid-selection-proof");
      const values = bits.map((b) => cipher(b[0])),
        [a, b] = product(values);
      need(
        c ===
          (await challenge(
            "one",
            ctx,
            await hash("vector", json(bits)),
            commit(G, e.key, a, (b * pow(G, Q - 1n)) % P, c, v),
          )),
        "invalid-contest-proof",
      );
      cts.push(...values);
    }
    return cts;
  }
  async function challengeDraft(e, draft, marks) {
    const cts = await checkBody(e, draft.body);
    let k = 0;
    for (const [i, race] of e.contests.entries()) {
      for (const j of race.choices.keys()) {
        const r = draft.openings[i][j],
          [a, b] = cts[k++];
        need(
          r > 0n &&
            r < Q &&
            a === pow(G, r) &&
            b === (pow(e.key, r) * (marks[i] === j ? G : 1n)) % P,
          "opening-mismatch",
        );
      }
    }
  }
  async function authorize(e, credential, body) {
    need(credential.voter === body[0]);
    return [body, await sign(credential.key, await tracker(e, body))];
  }
  const message = (e, slot, time, id) =>
    hash("accepted", e.bytes, word(slot), word(time), raw(id, 32));
  async function receipt(e, ticket, expected?: string) {
    const [pin, slot, t, id, sig] = arr(ticket, 5),
      pos = number(slot),
      time = number(t);
    need(
      pin === e.pin &&
        (expected === undefined || expected === id) &&
        time >= e.start &&
        time < e.stop,
      "wrong-receipt",
    );
    const msg = await message(e, pos, time, id);
    need(await signed(e.intake, msg, sig), "invalid-receipt");
    return msg;
  }
  return {
    need,
    utf8,
    json,
    hash,
    challenge,
    number,
    random,
    pinFor,
    empty,
    addKey,
    response,
    product,
    election,
    shareKey,
    register,
    unlock,
    protect,
    tracker,
    statusRequest,
    statusVoter,
    prepare,
    checkBody,
    challengeDraft,
    authorize,
    message,
    receipt,
  };
})();

declare global {
  var SafeVoteBox: typeof implementation;
}
globalThis.SafeVoteBox = implementation;
export {};
