/* Local voter state. The server receives a public key lookup and signed ciphertexts. */
(() => {
  "use strict";
  const B = SafeVoteBox,
    C = SafeVoteCount,
    W = SafeVoteWeb;
  const el = (id) => document.getElementById(id),
    desk = el("desk");
  const offline = location.protocol === "file:";
  let fingerprint = "",
    e,
    credential,
    revision,
    marks,
    draft,
    ticket,
    busy = false;
  function node(tag, text, parent = desk, cls = "") {
    const n = document.createElement(tag);
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    parent.append(n);
    return n;
  }
  const messages = {
    "election-pin-mismatch":
      "The election fingerprint does not match. Check the independent copy before continuing.",
    "unknown-key": "This key is absent from the election roll. Check your key file.",
    "outside-window":
      "The return window is closed. Keep any earlier receipt and check it against the final record.",
    "revision-conflict":
      "Another return already occupies this revision. Reopen your ballot to check its status.",
    unavailable: "The result is unavailable. Try again after the count or open an archived record.",
    "missing-choice": "Choose an option or mark Leave blank for each contest.",
    "passphrase-too-short": "Use at least 12 characters for your passphrase.",
    busy: "Intake is busy. Retry the same return in a moment.",
  };
  async function run(message, fn) {
    if (busy) return;
    busy = true;
    el("progress").textContent = message;
    el("error").textContent = "";
    document.querySelectorAll("button,input,textarea").forEach((b) => (b.disabled = true));
    try {
      await fn();
    } catch (err) {
      el("error").textContent =
        messages[err.message] ||
        (err.name === "OperationError"
          ? "Unable to unlock the key. Check the file and passphrase."
          : err.message);
      el("error").scrollIntoView({ block: "nearest" });
    } finally {
      el("progress").textContent = "";
      busy = false;
      document.querySelectorAll("button,input,textarea").forEach((b) => (b.disabled = false));
    }
  }
  function screen(tab, title, description) {
    desk.replaceChildren();
    el("error").textContent = "";
    document.querySelectorAll("nav button").forEach((b) => {
      if (b.id === tab) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    const h = node("h1", title);
    h.id = "heading";
    h.tabIndex = -1;
    node("p", description);
    h.focus();
    window.scrollTo(0, 0);
  }
  function field(name, id, type) {
    const label = node("label", name);
    const input = node(type === "textarea" ? "textarea" : "input", undefined, label);
    input.id = id;
    if (type === "textarea") {
      input.rows = 3;
      input.spellcheck = false;
    } else input.type = type;
    input.autocomplete = "off";
    return input;
  }
  const actions = () => node("div", undefined, desk, "actions");
  function button(group, title, message, action, secondary = false) {
    const b = node("button", title, group, secondary ? "secondary" : "");
    b.type = "button";
    b.onclick = () => run(message, action);
  }
  function pinField() {
    field("Election fingerprint", "pin", "textarea").value = fingerprint;
    node("p", "Paste the 64 characters from an independent election notice.", desk, "small");
  }
  function pin() {
    const s = el("pin").value.trim().toLowerCase();
    B.need(/^[a-f0-9]{64}$/.test(s), "Enter all 64 characters of the fingerprint.");
    return s;
  }
  async function load(id) {
    const f = el(id).files[0];
    B.need(f && f.size < 16384, "Choose a small JSON file.");
    return JSON.parse(await f.text());
  }
  async function request(path, data) {
    const r = await fetch(
      path,
      data === undefined
        ? { cache: "no-store" }
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          },
    );
    const out = await r.json();
    if (!r.ok) throw Error(out.error);
    return out;
  }
  function save(name, obj) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: "application/json" }));
    link.download = name + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  function clear() {
    credential = null;
    draft = null;
    marks = null;
  }
  const key = () => "sv.pending." + e.pin + "." + credential.voter;
  function start() {
    clear();
    ticket = null;
    screen(
      "vote",
      "Open your ballot",
      "Use your election key to vote from this device. Your choices are encrypted here before you send them.",
    );
    if (offline) {
      node(
        "p",
        "Open the election service to cast. This local copy can verify a saved record or create a key.",
      );
      return;
    }
    pinField();
    field("Your encrypted key file", "key", "file");
    field("Key passphrase", "pass", "password");
    button(actions(), "Open ballot", "Checking election and key…", async () => {
      fingerprint = pin();
      const [provided, cfg] = await request("/election");
      B.need(provided === fingerprint, "election-pin-mismatch");
      e = await B.election(fingerprint, cfg);
      credential = await B.unlock(await load("key"), el("pass").value);
      el("pass").value = "";
      const last = await request("/status", credential.voter);
      revision = 1;
      if (last) {
        const [[body, sig], r] = last,
          id = await B.tracker(e, body);
        B.need(
          body[0] === credential.voter && (await W.signed(credential.voter, id, sig)),
          "Invalid earlier return.",
        );
        await B.receipt(e, r, W.hex(id));
        ticket = r;
        revision = B.number(body[1]) + 1;
      }
      const pending = localStorage.getItem(key());
      if (pending) {
        const packet = JSON.parse(pending);
        B.need(
          packet[0][0] === credential.voter &&
            (await W.signed(credential.voter, await B.tracker(e, packet[0]), packet[1])),
          "The saved return has been altered.",
        );
        return retry(packet);
      }
      marks = e.contests.map(() => -1);
      mark();
    });
  }
  function mark() {
    draft = null;
    screen(
      "vote",
      e.title,
      revision === 1
        ? "Mark one option per contest. You can review before sending."
        : "You already have a return on file. Casting this ballot will replace your previous one.",
    );
    node("p", "Closes " + new Date(e.stop * 1000).toLocaleString(), desk, "small");
    if (ticket)
      button(
        actions(),
        "Save previous receipt",
        "",
        () => save("safevote-receipt-" + ticket[3].slice(0, 8), ticket),
        true,
      );
    for (const [i, race] of e.contests.entries()) {
      const box = node("fieldset", undefined);
      node("legend", race.name, box);
      race.choices.forEach((name, j) => {
        const label = node("label", undefined, box, "choice");
        const input = node("input", undefined, label);
        input.type = "radio";
        input.name = "race" + i;
        input.checked = marks[i] === j;
        input.onchange = () => {
          marks[i] = j;
        };
        node("span", name, label);
      });
    }
    button(actions(), "Review ballot", "Encrypting selections on this device…", async () => {
      draft = await B.prepare(e, credential.voter, revision, marks);
      await B.checkBody(e, draft.body);
      review();
    });
  }
  function review() {
    screen("vote", "Review your choices", e.title);
    e.contests.forEach((race, i) => {
      node("h2", race.name);
      node("p", race.choices[marks[i]]);
    });
    node(
      "p",
      "A check opens and discards this draft on your device. You will get a fresh encryption to cast.",
      desk,
      "small",
    );
    const g = actions();
    button(
      g,
      revision > 1 ? "Cast replacement" : "Cast ballot",
      "Signing and returning your ballot…",
      async () => {
        const packet = await B.authorize(e, credential, draft.body);
        localStorage.setItem(key(), JSON.stringify(packet));
        draft = null;
        marks = null;
        retry(packet);
        await send(packet);
      },
    );
    button(g, "Edit choices", "", mark, true);
    button(
      g,
      "Check and discard draft",
      "Checking every encryption…",
      async () => {
        const old = draft;
        draft = null;
        mark();
        await B.challengeDraft(e, old, marks);
        node(
          "p",
          "The draft matched your selections and was discarded. Review again to encrypt a new ballot.",
          desk,
          "small",
        );
      },
      true,
    );
  }
  function retry(packet) {
    screen(
      "vote",
      "Confirm your return",
      "This device saved a signed, encrypted ballot. Retrying sends the same return and cannot create another vote.",
    );
    const g = actions();
    button(g, "Retry return", "Checking the original return…", () => send(packet));
    button(
      g,
      "Forget saved return",
      "",
      () => {
        if (confirm("This only clears the local retry. An accepted vote stays on file. Continue?")) {
          localStorage.removeItem(key());
          start();
        }
      },
      true,
    );
  }
  async function send(packet) {
    const id = W.hex(await B.tracker(e, packet[0]));
    const r = await request("/cast", packet);
    await B.receipt(e, r, id);
    ticket = r;
    localStorage.removeItem(key());
    clear();
    screen(
      "vote",
      "Return accepted",
      "The intake signature matches your encrypted ballot. Save the receipt now. After the count, check whether this ballot was included or replaced.",
    );
    node("h2", "Ballot tracker");
    node("code", r[3]);
    node("p", "Accepted " + new Date(+r[2] * 1000).toLocaleString(), desk, "small");
    const g = actions();
    button(g, "Save receipt", "", () => save("safevote-receipt-" + r[3].slice(0, 8), r));
    button(g, "Verify a result", "", verify, true);
    button(
      g,
      "Finish",
      "",
      () => {
        ticket = null;
        fingerprint = "";
        start();
      },
      true,
    );
  }
  function verify() {
    clear();
    screen(
      "verify",
      "Verify a result",
      "Check signatures, every ballot and the count on this device. A receipt also tells you what happened to your return.",
    );
    pinField();
    field(
      ticket ? "Receipt file · optional, current receipt selected" : "Receipt file · optional",
      "receipt",
      "file",
    );
    field(
      offline ? "Election record" : "Election record · optional, defaults to the published record",
      "record",
      "file",
    );
    button(actions(), "Check result", "Recounting the record. Keep this page open…", async () => {
      const expected = pin();
      const r = el("receipt").files.length ? await load("receipt") : ticket;
      const f = el("record").files[0];
      if (offline && !f) throw Error("Choose an election record.");
      const res = f ? null : await fetch("/record", { cache: "no-store" });
      if (res && !res.ok) throw Error("unavailable");
      const reader = (f ? f.stream() : res.body)
        .pipeThrough(new TextDecoderStream("utf-8", { fatal: true, ignoreBOM: true }))
        .getReader();
      let config;
      async function* chunks() {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            yield value;
          }
        } finally {
          await reader.cancel();
        }
      }
      async function* lines() {
        for await (const line of C.lines(chunks())) {
          if (config === undefined) config = JSON.parse(line)[1];
          yield line;
        }
      }
      const result = await C.recount(expected, lines(), r);
      const ballot = await B.election(expected, config);
      const summary = {
        counted: "Your ballot counted",
        superseded: "A later ballot replaced this return",
        "outside-close": "Your receipt is missing from the close",
        "slot-conflict": "Another return occupies your receipt’s position",
        "not-requested": "Recount verified",
      };
      const problem = ["outside-close", "slot-conflict"].includes(result.receipt);
      screen(
        "verify",
        summary[result.receipt],
        problem
          ? "Keep your signed receipt and the election record. Report this discrepancy to the election administrator."
          : ballot.title +
              " · " +
              result.turnout +
              (result.turnout === 1 ? " voter" : " voters") +
              " · " +
              result.admissions +
              (result.admissions === 1 ? " accepted return" : " accepted returns"),
      );
      let k = 0;
      for (const race of ballot.contests) {
        node("h2", race.name);
        for (const name of race.choices) {
          const row = node("div", undefined, desk, "summary");
          node("span", name, row);
          node("strong", String(result.totals[k++]), row);
        }
      }
      if (!f && !offline) {
        const link = node("a", "Download the election record");
        link.href = "/record";
        link.download = "safevote-record.ndjson";
      }
      node("h2", "Verified closing digest");
      node("code", result.close);
      button(
        actions(),
        "Check another record",
        "",
        () => {
          ticket = null;
          verify();
        },
        true,
      );
    });
  }
  function enroll() {
    clear();
    screen(
      "enroll",
      "Create an election key",
      "Create a new key before enrollment. Give the registrar only the public key. Your encrypted key file and passphrase let you vote on another device.",
    );
    field("New passphrase · at least 12 characters", "newpass", "password");
    field("Confirm passphrase", "repeat", "password");
    button(actions(), "Create key", "Creating your key locally…", async () => {
      const pass = el("newpass").value;
      B.need(pass === el("repeat").value, "The passphrases differ.");
      const file = await B.register(pass);
      screen(
        "enroll",
        "Save your key",
        "Keep the encrypted file and passphrase separately. Share only the public key below for registration.",
      );
      button(actions(), "Save encrypted key", "", () => save("safevote-key", file));
      node("h2", "Public key");
      node("code", file[1]);
      button(actions(), "Save public key", "", () => save("safevote-public", file[1]), true);
    });
  }
  el("vote").onclick = start;
  el("verify").onclick = verify;
  el("enroll").onclick = enroll;
  if (offline) verify();
  else start();
})();
