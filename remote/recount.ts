/* Independent web recount. Can run on a downloaded transcript without a network. */
const implementation = (() => {
  "use strict";
  const {
    P,
    Q,
    G,
    raw,
    hex,
    cipher,
    group,
    member,
    point,
    word,
    pair,
    pow,
    commit,
    signed,
    arr,
    quorum,
  } = SafeVoteWeb;
  const B = SafeVoteBox;
  const { need, number, shareKey, challenge, hash } = B;
  // For exactly three possible pairs, interpolate f(0) from f(i) and f(j).
  function weight(i, j) {
    return (BigInt(j) * (j > i ? 1n : -1n) * (Math.abs(i - j) === 2 ? (Q + 1n) / 2n : 1n)) % Q;
  }
  async function factors(e, close, cts, share) {
    const [id, values] = arr(share, 2),
      i = number(id),
      key = shareKey(e, i),
      ds = [];
    need(i >= 1 && i <= 3);
    for (const [j, factor] of arr(values, cts.length).entries()) {
      const [value, proof] = arr(factor, 2),
        d = group(value),
        [c, v] = pair(proof),
        [a, b] = cts[j];
      need(
        member(d) &&
          c < Q &&
          v < Q &&
          c ===
            (await challenge(
              "share",
              close,
              word(i),
              word(j),
              point(key),
              point(a),
              point(b),
              point(d),
              commit(G, a, key, d, c, v),
            )),
        "invalid-share-proof",
      );
      ds.push(d);
    }
    return [i, ds];
  }
  async function combine(e, close, cts, shares) {
    const [[i, xs], [j, ys]] = await Promise.all(
      arr(shares, 2).map((s) => factors(e, close, cts, s)),
    );
    need(i !== j, "duplicate-guardian");
    const u = (weight(i, j) + Q) % Q,
      v = (weight(j, i) + Q) % Q;
    return cts.map(([, b], k) => (((b * pow(xs[k], Q - u)) % P) * pow(ys[k], Q - v)) % P);
  }
  // Only the public combiner needs a bounded discrete logarithm. Verifiers check g^count.
  async function tabulate(e, aggregate, shares) {
    const values = await combine(
      e,
      raw(aggregate.close, 32),
      aggregate.aggregate.map(cipher),
      shares,
    );
    const m = Math.ceil(Math.sqrt(aggregate.turnout + 1)),
      table = new Map();
    let p = 1n;
    for (let i = 0; i < m; i++) {
      table.set(p, i);
      p = (p * G) % P;
    }
    const step = pow(G, Q - BigInt(m));
    return values.map((value) => {
      for (let j = 0; j < m; j++) {
        if (table.has(value) && j * m + table.get(value) <= aggregate.turnout)
          return String(j * m + table.get(value));
        value = (value * step) % P;
      }
      throw Error("count-out-of-range");
    });
  }
  function decode(line) {
    need(
      line.length > 0 && line.length <= 1048576 && !/[^a-zA-Z0-9".,_[\]\-]/.test(line),
      "invalid-wire",
    );
    let depth = 0;
    for (const c of line) {
      if (c === "[") need(++depth <= 12);
      if (c === "]") need(--depth >= 0);
    }
    const obj = JSON.parse(line);
    need(JSON.stringify(obj) === line && !/"[^"]{618}/.test(line), "noncanonical-record");
    return obj;
  }
  async function recount(
    pin: string,
    lines: AsyncIterable<string> | Iterable<string>,
    ticket?: unknown,
  ) {
    let e,
      rollHash = await B.empty(),
      previous = "",
      head,
      last = 0,
      count = 0,
      match,
      close,
      totals;
    const roll = new Set(),
      effective = new Map();
    for await (const line of lines) {
      const row = decode(line);
      if (!e) {
        const [version, cfg] = arr(row, 2);
        need(version === "sv-box-1");
        e = await B.election(pin, cfg);
        if (ticket) await B.receipt(e, ticket);
        head = await hash("start", e.bytes);
      } else if (roll.size < e.eligible) {
        const [kind, voter] = arr(row, 2);
        need(kind === "key" && voter > previous && !e.keys.includes(voter), "invalid-roll");
        rollHash = await B.addKey(rollHash, voter);
        previous = voter;
        roll.add(voter);
        if (roll.size === e.eligible) need(hex(rollHash) === e.roll, "roll-mismatch");
      } else if (!close && row[0] === "cast") {
        const [, [body, sig], r] = arr(row, 3);
        arr(row[1], 2);
        const [voter, rev] = arr(body, 3),
          tracker = await B.tracker(e, body);
        need(
          roll.has(voter) &&
            number(rev) === (effective.get(voter)?.revision || 0) + 1 &&
            (await signed(voter, tracker, sig)),
          "invalid-admission",
        );
        const msg = await B.receipt(e, r, hex(tracker));
        need(+r[1] === count && +r[2] >= last && count < 0xffffffff, "invalid-order");
        last = +r[2];
        if (ticket && r[1] === ticket[1] && r[2] === ticket[2] && r[3] === ticket[3]) match = voter;
        effective.set(voter, { revision: +rev, id: r[3], cts: await B.checkBody(e, body) });
        head = await hash("link", head, msg);
        count++;
      } else if (!close) {
        const [kind, sigs] = arr(row, 2);
        need(kind === "close");
        close = await hash("close", e.bytes, word(count), head);
        await quorum(e.witnesses, close, sigs, "invalid-quorum");
      } else {
        const [kind, shares, claimed] = arr(row, 3);
        need(kind === "tally" && !totals, "unexpected-row");
        let cts = Array.from({ length: e.width }, () => [1n, 1n]);
        for (const v of effective.values()) cts = cts.map((ct, i) => B.product([ct, v.cts[i]]));
        const values = await combine(e, close, cts, shares);
        totals = arr(claimed, e.width).map(number);
        need(
          values.every((x, i) => totals[i] <= effective.size && x === pow(G, BigInt(totals[i]))),
          "wrong-total",
        );
        let k = 0;
        for (const c of e.contests)
          need(
            c.choices.reduce((sum) => sum + totals[k++], 0) === effective.size,
            "contest-total-mismatch",
          );
      }
    }
    need(totals, "incomplete-record");
    const receipt = !ticket
      ? "not-requested"
      : +ticket[1] >= count
        ? "outside-close"
        : !match
          ? "slot-conflict"
          : effective.get(match).id === ticket[3]
            ? "counted"
            : "superseded";
    return {
      check: "verified-recount",
      electionPin: pin,
      close: hex(close),
      admissions: count,
      turnout: effective.size,
      receipt,
      totals,
    };
  }
  async function* lines(chunks) {
    let pending = "";
    for await (const chunk of chunks) {
      const parts = chunk.split("\n");
      parts[0] = pending + parts[0];
      pending = parts.pop();
      need(pending.length <= 1048576, "request-limit");
      yield* parts;
    }
    need(pending === "", "truncated-record");
  }
  return { recount, tabulate, lines };
})();

declare global {
  var SafeVoteCount: typeof implementation;
}
globalThis.SafeVoteCount = implementation;
export {};
