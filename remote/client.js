/* The voter client keeps key material, drafts and ballot openings on this device. */
(() => {
  "use strict";
  const B = SafeVoteBox,
    C = SafeVoteCount,
    W = SafeVoteWeb,
    V = globalThis.SafeVoteVault;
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
  const messages = {
    "election-pin-mismatch":
      "The election code does not match. Check the code in your original notice. If it still differs, contact the organizer before voting.",
    "unknown-key":
      "This key is missing from the voter list. Check your file or ask the organizer to confirm your registration.",
    "outside-window":
      "The service is not accepting ballots now. Check the dates in your election notice. Keep any earlier receipt.",
    "revision-conflict":
      "A different ballot has already been accepted in this place. Reopen the election and check the previous receipt before trying again.",
    unavailable: "The result is not available yet. Try after the count or open a saved election record.",
    "passphrase-too-short": "Use at least 12 characters for your passphrase.",
    "passkey-unsupported":
      "This device can’t protect a voting key with a passkey. You can still use your encrypted key file.",
    "passkey-cancelled": "The passkey prompt closed. Try again or use the key file.",
    "passkey-missing": "There is no saved voting key here. Use the original key file and passphrase.",
    "passkey-unavailable": "Your saved key could not be opened. Try again or use the original key file.",
    "passkey-mismatch": "That passkey does not match this voting key. Use your encrypted key file.",
    "invalid-receipt":
      "We couldn’t confirm this receipt. Check the election code and receipt file. Keep the original file and contact the organizer if the problem continues.",
    "wrong-receipt":
      "This receipt does not match the election or ballot. Keep the original receipt and check your election notice.",
    "bad-key": "We couldn’t open your voting key. Check the encrypted file and passphrase.",
    "bad-code":
      "Use the complete 64-character code in your election notice. You can paste it or choose the code file.",
    "invalid-draft":
      "The draft did not match your choices. It was discarded. Stop and contact the organizer before voting.",
    connection: "We couldn’t reach the election service. Check your connection and try again.",
    retry:
      "We couldn’t confirm delivery. Keep the saved ballot and retry. You won’t cast a second vote.",
    "local-storage":
      "This browser can’t save a return for retry. Allow site storage or use another browser before sending.",
    record:
      "The election record failed a check. We can’t confirm this count. Keep your receipt and the original record and contact the organizer.",
    "status-expired": "Check the time on your device, then open the ballot again.",
    "invalid-status":
      "We can’t confirm your previous return. Keep any receipt you saved and contact the organizer.",
    "key-file":
      "Choose your encrypted key file. The public registration file cannot unlock your ballot.",
    "receipt-file": "Choose the receipt file you saved after voting.",
    "record-file": "Choose the full election record from the organizer or an independent archive.",
    "different-passphrases": "The passphrases differ. Enter the same passphrase twice.",
    "short-pass": "Enter the passphrase you used when saving your voting key.",
    "missing-choice": "Choose one option or select Leave blank for each contest.",
    "corrupt-pending":
      "We couldn’t confirm the saved return on this device. Keep your receipt and contact the organizer before voting again.",
    busy: "The election service is busy. Try again in a moment.",
  };

  function node(tag, text, parent = desk, cls = "") {
    const n = document.createElement(tag);
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    parent.append(n);
    return n;
  }
  function clear() {
    credential = null;
    draft = null;
    marks = null;
  }
  function screen(tab, title, description, step = "", home = false) {
    el("intro").hidden = el("guide").hidden = !home;
    desk.replaceChildren();
    el("error").textContent = "";
    document.querySelectorAll("nav button").forEach((button) => {
      if (button.id === tab) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.title = "SafeVote · " + title;
    if (step) node("p", step, desk, "step");
    const h = node(home ? "h2" : "h1", title);
    h.id = "heading";
    h.tabIndex = -1;
    node("p", description, desk, "description");
    h.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function invalid(input, reason) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", "error");
    throw Error(reason);
  }
  async function run(message, action, fallback) {
    if (busy) return;
    busy = true;
    el("progress").textContent = message;
    el("error").textContent = "";
    desk.querySelectorAll("[aria-invalid]").forEach((field) => {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    });
    const active = document.activeElement;
    const controls = document.querySelectorAll(
      "button:not(:disabled), input:not(:disabled), textarea:not(:disabled)",
    );
    controls.forEach((n) => (n.disabled = true));
    desk.setAttribute("aria-busy", "true");
    let failed = false;
    try {
      await action();
    } catch (err) {
      failed = true;
      el("error").textContent =
        messages[err.message] ||
        messages[fallback] ||
        "We couldn’t complete this step. Try again. If the problem continues, contact the organizer.";
    } finally {
      controls.forEach((n) => (n.disabled = false));
      desk.removeAttribute("aria-busy");
      el("progress").textContent = "";
      busy = false;
      if (!failed && active?.isConnected && document.activeElement === document.body)
        active.focus({ preventScroll: true });
      if (failed) {
        const target = desk.querySelector("[aria-invalid]") || el("error");
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "center" });
      }
    }
  }
  const actions = () => node("div", undefined, desk, "actions");
  function button(parent, name, message, action, type = "primary", fallback) {
    const b = node("button", name, parent, type);
    b.type = "button";
    b.onclick = () => run(message, action, fallback);
    return b;
  }
  function field(label, id, type, group = desk) {
    const l = node("label", label, group);
    l.htmlFor = id;
    const n = node(type === "textarea" ? "textarea" : "input", undefined, group);
    n.id = id;
    n.autocomplete = "off";
    if (type === "textarea") {
      n.rows = 2;
      n.spellcheck = false;
      n.autocapitalize = "off";
    } else n.type = type;
    return n;
  }
  function submitOnEnter(input, btn) {
    input.onkeydown = (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        btn.click();
      }
    };
  }
  function disclosure(label, text, parent = desk) {
    const d = node("details", undefined, parent);
    node("summary", label, d);
    if (text) node("p", text, d);
    return d;
  }
  const codeValue = (s) => s.replace(/[\s-]+/g, "").toLowerCase();
  function pinField() {
    const input = field("Election code", "pin", "textarea");
    input.value = fingerprint;
    input.placeholder = "Paste your election code";
    const tools = node("div", undefined, desk, "code-tools");
    const select = node("button", "Choose a code file", tools, "text");
    select.type = "button";
    const file = node("input", undefined, tools);
    file.hidden = true;
    file.type = "file";
    file.id = "code-file";
    file.accept = ".txt,text/plain";
    file.setAttribute("aria-label", "Election code file");
    select.onclick = () => file.click();
    const count = node("output", undefined, tools);
    count.setAttribute("aria-live", "off");
    input.oninput = () => {
      count.textContent = codeValue(input.value).length + " of 64";
    };
    input.oninput();
    file.onchange = () =>
      run(
        "Reading the election code…",
        async () => {
          const f = file.files[0];
          if (!f) return;
          if (f.size > 512) invalid(input, "bad-code");
          const text = codeValue(await f.text());
          if (!/^[a-f0-9]{64}$/.test(text)) invalid(input, "bad-code");
          input.value = text;
          input.oninput();
        },
        "bad-code",
      );
    return input;
  }
  function pin() {
    const input = el("pin"),
      code = codeValue(input.value);
    if (!/^[a-f0-9]{64}$/.test(code)) invalid(input, "bad-code");
    return code;
  }
  function pinHelp() {
    const d = disclosure(
      "Where do I find my code?",
      "Use the code or link from a trusted election notice. It lets your device check that the names, options and voting dates match the election you intended to open.",
    );
    node(
      "p",
      "The organizer may call this code a fingerprint. Get it separately from any results file you want to check.",
      d,
    );
  }
  async function load(id, reason) {
    const input = el(id),
      f = input.files[0];
    if (!f || f.size > 16384) invalid(input, reason);
    try {
      return JSON.parse(await f.text());
    } catch {
      invalid(input, reason);
    }
  }
  const pendingArchive = Symbol("pending-archive");
  async function request(path, data) {
    let response;
    try {
      const task = new AbortController();
      const timeout = setTimeout(() => task.abort(), 60000);
      try {
        response = await fetch(path, {
          cache: "no-store",
          signal: task.signal,
          ...(data === undefined
            ? {}
            : {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(data),
              }),
        });
        const value = await response.json();
        if (response.status === 202) {
          if ((path === "/cast" || path === "/status") && value?.state === "pending")
            return pendingArchive;
          throw Error(path === "/cast" ? "retry" : "invalid-status");
        }
        if (!response.ok) throw Error(value.error);
        return value;
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      if (err.name === "AbortError" || !response) throw Error("connection");
      throw err;
    }
  }
  function save(name, obj) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: "application/json" }));
    a.download = name + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  const saveReceipt = (r) => save("safevote-receipt-" + r[3].slice(0, 8), r);
  function local(method, value, voter = credential.voter) {
    try {
      return localStorage[method]("sv.pending." + e.pin + "." + voter, value);
    } catch {
      throw Error("local-storage");
    }
  }
  function start() {
    clear();
    ticket = null;
    screen(
      "vote",
      "Find your ballot",
      "Use the code your organizer sent you to open the right election.",
      "",
      true,
    );
    if (offline) {
      node(
        "p",
        "This local copy lets you check a saved record or create a key. Use the election website to vote.",
        desk,
        "notice",
      );
      button(actions(), "Check an election record", "", verify);
      return;
    }
    const input = pinField();
    const next = button(
      actions(),
      "Find my election",
      "Checking the election code…",
      find,
      "primary",
      "election-pin-mismatch",
    );
    submitOnEnter(input, next);
    pinHelp();
  }
  async function find() {
    const expected = pin();
    const [provided, cfg] = await request("/election");
    if (provided !== expected) invalid(el("pin"), "election-pin-mismatch");
    e = await B.election(expected, cfg);
    fingerprint = expected;
    await unlock();
  }
  const closes = () =>
    new Date(e.stop * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  function vaultAvailable() {
    try {
      return !offline && Boolean(V?.available());
    } catch {
      return false;
    }
  }
  async function unlock(notice = "") {
    clear();
    let saved = false;
    if (vaultAvailable()) {
      try {
        saved = await V.has(e.pin);
      } catch {
        notice = "This browser couldn’t check for a saved key. Your key file will still work.";
      }
    }
    screen(
      "vote",
      e.title,
      "Voting opens " +
        new Date(e.start * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) +
        " and closes " +
        closes() +
        ". Use the voting key you registered for this election.",
      "Unlock your ballot",
    );
    el("guide").hidden = false;
    if (notice) node("p", notice, desk, "notice");
    let group = desk;
    if (saved) {
      node(
        "p",
        "This passkey opens the voting key saved in this browser. On a shared device, use your own key file.",
        desk,
        "help",
      );
      button(
        actions(),
        "Use passkey",
        "Waiting for your passkey…",
        async () => {
          credential = await V.unlock(e.pin);
          if (await checkReturn()) await resume();
        },
        "primary",
        "passkey-unavailable",
      );
      group = disclosure("Use a key file instead");
    } else if (vaultAvailable()) {
      node(
        "p",
        "The first time you vote, open your key file. You can then save a copy here with a passkey.",
        desk,
        "help",
      );
    }
    field("Encrypted voting key file", "key", "file", group);
    const pass = field("Key passphrase", "pass", "password", group);
    pass.autocomplete = "current-password";
    const g = node("div", undefined, group, "actions");
    const open = button(
      g,
      "Open ballot",
      "Checking your voting key…",
      async () => {
        const file = await load("key", "key-file");
        if (!Array.isArray(file) || file[0] !== "sv-key-1") invalid(el("key"), "key-file");
        if (!pass.value) invalid(pass, "short-pass");
        const phrase = pass.value;
        pass.value = "";
        try {
          credential = await B.unlock(file, phrase);
        } catch {
          invalid(pass, "bad-key");
        }
        if (!(await checkReturn())) return;
        if (vaultAvailable() && !saved && !local("getItem")) offerPasskey(file, phrase);
        else await resume();
      },
      "primary",
      "bad-key",
    );
    submitOnEnter(pass, open);
    if (saved) {
      const remove = disclosure(
        "Manage this device",
        "Removing the saved voting key clears this browser’s copy. Your passkey may remain in your password manager. You’ll need your file and passphrase to vote again.",
      );
      button(
        node("div", undefined, remove, "actions"),
        "Remove saved key",
        "Removing the saved key…",
        async () => {
          if (
            !confirm(
              "Do you have your encrypted file and passphrase? Removing this browser’s copy cannot be undone.",
            )
          )
            return;
          await V.forget(e.pin);
          await unlock("The saved key was removed from this browser.");
        },
        "secondary",
        "passkey-unavailable",
      );
    } else {
      disclosure(
        "I don’t have my key",
        "If you registered on another device, find the encrypted file and passphrase you saved. The public registration file cannot unlock a ballot. If you’ve lost your key, contact the organizer before creating another one.",
      );
    }
    button(
      actions(),
      "Use a different election code",
      "",
      () => {
        fingerprint = "";
        start();
      },
      "text",
    );
  }
  async function confirmStatus(voter, last) {
    try {
      const [[body, sig], r] = last,
        id = await B.tracker(e, body);
      B.need(body[0] === voter && (await W.signed(voter, id, sig)));
      await B.receipt(e, r, W.hex(id));
      ticket = r;
      revision = B.number(body[1]) + 1;
    } catch {
      throw Error("invalid-status");
    }
  }
  async function checkReturn() {
    const last = await request("/status", await B.statusRequest(e, credential));
    ticket = null;
    revision = 1;
    if (last === pendingArchive) {
      await resume("", true);
      return false;
    }
    if (last) await confirmStatus(credential.voter, last);
    return true;
  }
  function pendingElsewhere(access) {
    clear();
    screen(
      "vote",
      "Receipt pending",
      "An independent archive still needs to confirm it has a copy of the encrypted ballot. There is no signed receipt yet.",
      "Delivery check",
    );
    node(
      "p",
      "There’s no saved retry in this browser. Retry from the device you used to send your ballot, or check here again. If the wait continues, contact the organizer.",
      desk,
      "notice",
    );
    button(actions(), "Check again", "Checking for a signed receipt…", async () => {
      const last = await request("/status", await B.statusRequest(e, access));
      if (last === pendingArchive) return pendingElsewhere(access);
      if (!last) throw Error("invalid-status");
      await confirmStatus(access.voter, last);
      receiptPage(ticket, false);
    });
  }
  function offerPasskey(file, phrase) {
    screen(
      "vote",
      "Make it easier to return",
      "A passkey lets you unlock this election’s voting key here with your usual device unlock.",
      "Optional",
    );
    node(
      "p",
      "Use this only on a personal device. This browser keeps a protected copy. Keep your original file and passphrase somewhere safe in case you lose the device or clear your browser data.",
      desk,
      "notice",
    );
    const g = actions();
    button(
      g,
      "Save with a passkey",
      "Waiting for your passkey…",
      async () => {
        await V.save(e.pin, e.title, file, phrase);
        await resume("Your voting key is protected by a passkey in this browser.");
      },
      "primary",
      "passkey-unavailable",
    );
    button(g, "Skip for now", "", () => resume(), "secondary");
  }
  async function resume(notice = "", waiting = false) {
    const pending = local("getItem");
    if (pending) {
      let packet;
      try {
        packet = JSON.parse(pending);
        B.need(
          packet[0][0] === credential.voter &&
            (await W.signed(credential.voter, await B.tracker(e, packet[0]), packet[1])),
        );
      } catch {
        throw Error("corrupt-pending");
      }
      return retry(packet, waiting);
    }
    if (waiting) return pendingElsewhere(credential);
    marks = e.contests.map(() => -1);
    mark(notice);
  }
  function mark(notice = "", focusIndex) {
    draft = null;
    screen(
      "vote",
      e.title,
      "Choose one option for each contest. You’ll review your choices before you send them.",
      "Step 1 of 3 · Mark your ballot",
    );
    if (notice) node("p", notice, desk, "notice");
    if (ticket) {
      node(
        "p",
        "Your voting key has been used to send a ballot. Sending another will replace it. If you don’t recognize that ballot, save the receipt and contact the organizer.",
        desk,
        "warning",
      );
      button(actions(), "Save previous receipt", "", () => saveReceipt(ticket), "secondary");
    }
    node("p", "Voting closes " + closes() + ".", desk, "help");
    for (const [i, race] of e.contests.entries()) {
      const box = node("fieldset");
      box.id = "race-" + i;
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
    if (focusIndex !== undefined) {
      const box = el("race-" + focusIndex);
      box.querySelector("input:checked").focus({ preventScroll: true });
      box.scrollIntoView({ block: "center" });
    }
    button(actions(), "Review ballot", "Sealing your choices on this device…", async () => {
      const skipped = marks.indexOf(-1);
      if (skipped >= 0) invalid(el("race-" + skipped).querySelector("input"), "missing-choice");
      draft = await B.prepare(e, credential.voter, revision, marks);
      await B.checkBody(e, draft.body);
      review();
    });
  }
  function review() {
    screen("vote", "Review your choices", e.title, "Step 2 of 3 · Review");
    e.contests.forEach((race, i) => {
      const row = node("div", undefined, desk, "review-row");
      node("p", race.name, row);
      const line = node("div", undefined, row, "inline");
      node("strong", race.choices[marks[i]], line);
      const edit = button(line, "Edit", "", () => mark("", i), "text");
      edit.setAttribute("aria-label", "Edit " + race.name);
    });
    if (revision > 1)
      node(
        "p",
        "Casting this ballot replaces your earlier ballot. Only the latest accepted ballot counts.",
        desk,
        "warning",
      );
    else
      node(
        "p",
        "Your ballot is still on this device. Cast it to send your encrypted choices.",
        desk,
        "help",
      );
    button(
      actions(),
      revision > 1 ? "Cast replacement" : "Cast ballot",
      "Sending your encrypted ballot…",
      async () => {
        const packet = await B.authorize(e, credential, draft.body);
        local("setItem", JSON.stringify(packet));
        draft = null;
        marks = null;
        retry(packet);
        await send(packet);
      },
      "primary",
      "retry",
    );
    const check = disclosure(
      "How can I check the encryption?",
      "You can open this draft on your device to check it against your choices. The draft will be discarded. You’ll need to review a fresh one to cast.",
    );
    button(
      node("div", undefined, check, "actions"),
      "Check and discard draft",
      "Checking your draft…",
      async () => {
        const old = draft;
        draft = null;
        try {
          await B.challengeDraft(e, old, marks);
        } catch {
          clear();
          screen(
            "vote",
            "The draft failed its check",
            "You have not sent this draft. Contact your organizer before trying again.",
          );
          throw Error("invalid-draft");
        }
        mark(
          "The draft matched your choices and was discarded. Review again to prepare a fresh ballot.",
        );
      },
      "secondary",
    );
  }
  function retry(packet, waiting = false) {
    // Only the signed packet is needed once the voter has authorized delivery.
    clear();
    screen(
      "vote",
      waiting ? "Receipt pending" : "Confirm your return",
      waiting
        ? "An independent archive still needs to confirm it has a copy of your encrypted ballot. There is no signed receipt yet."
        : "Your device saved the encrypted ballot. Retrying sends the same ballot and asks for its original receipt.",
      "Delivery check",
    );
    const g = actions();
    if (waiting)
      node(
        "p",
        "Your saved ballot is still here. Retry to get your receipt. This won’t create a second vote.",
        desk,
        "notice",
      );
    button(g, "Retry return", "Checking the saved ballot…", () => send(packet), "primary", "retry");
    if (waiting) return;
    button(
      g,
      "Forget saved return",
      "",
      () => {
        if (
          confirm(
            "This removes the retry from this browser. It cannot cancel a ballot the service has accepted. Continue?",
          )
        ) {
          local("removeItem", undefined, packet[0][0]);
          start();
        }
      },
      "text",
    );
  }
  async function send(packet) {
    const id = W.hex(await B.tracker(e, packet[0]));
    let r;
    try {
      r = await request("/cast", packet);
    } catch (err) {
      if (err.message === "connection") throw Error("retry");
      throw err;
    }
    if (r === pendingArchive) return retry(packet, true);
    await B.receipt(e, r, id);
    ticket = r;
    let retryLeft = false;
    try {
      local("removeItem", undefined, packet[0][0]);
    } catch {
      retryLeft = true;
    }
    receiptPage(r, retryLeft);
  }
  function receiptPage(r, retryLeft) {
    clear();
    screen(
      "vote",
      "Ballot received",
      "Save your signed receipt. It confirms that the service accepted this ballot. Check it again after the count to see whether your vote counted.",
      "Step 3 of 3 · Receipt",
    );
    if (retryLeft)
      node(
        "p",
        "A retry copy remains on this device. Sending the same copy again will retrieve this receipt.",
        desk,
        "warning",
      );
    node("p", e.title + " · " + new Date(+r[2] * 1000).toLocaleString(), desk, "help");
    button(actions(), "Save receipt", "", () => saveReceipt(r));
    node(
      "p",
      "Keep the file private. It doesn’t contain your choices, but someone with it can see whether you replaced this ballot.",
      desk,
      "help",
    );
    const d = disclosure(
      "Receipt details",
      "The tracker lets you identify this encrypted ballot in the public record. Keep the full signed file for verification.",
    );
    node("code", r[3], d);
    const g = actions();
    button(g, "Check after the count", "", verify, "secondary");
    button(
      g,
      "Finish",
      "",
      () => {
        ticket = null;
        fingerprint = "";
        start();
      },
      "text",
    );
  }
  async function* textChunks(stream) {
    const reader = stream
      .pipeThrough(new TextDecoderStream("utf-8", { fatal: true, ignoreBOM: true }))
      .getReader();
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
  function verify() {
    clear();
    screen(
      "verify",
      "Check a receipt",
      "After the count, your device can check what happened to your ballot. Without a receipt you can still check the totals.",
    );
    if (offline)
      node("p", "You’re using the offline checker. Your files stay on this device.", desk, "notice");
    pinField();
    if (ticket) {
      node("p", "Your most recent receipt is selected.", desk, "notice");
      button(
        actions(),
        "Clear selected receipt",
        "",
        () => {
          fingerprint = el("pin").value;
          ticket = null;
          verify();
        },
        "text",
      );
    }
    field(ticket ? "Choose a different receipt" : "Receipt file (optional)", "receipt", "file");
    field(offline ? "Election record" : "Saved election record (optional)", "record", "file");
    node(
      "p",
      offline
        ? "Choose the full record you downloaded after the count."
        : "Leave the record empty to check the published count from this website.",
      desk,
      "help",
    );
    button(
      actions(),
      "Check result",
      "Checking each ballot and the totals on this device…",
      async () => {
        const expected = pin();
        const r = el("receipt").files.length ? await load("receipt", "receipt-file") : ticket;
        if (el("receipt").files.length && (!Array.isArray(r) || r.length !== 5))
          invalid(el("receipt"), "receipt-file");
        const file = el("record").files[0];
        if (!file && offline) invalid(el("record"), "record-file");
        const res = file ? null : await fetch("/record", { cache: "no-store" });
        if (res && !res.ok) throw Error("unavailable");
        let config;
        async function* lines() {
          let received = 0;
          for await (const line of C.lines(textChunks(file ? file.stream() : res.body))) {
            if (config === undefined) config = JSON.parse(line)[1];
            if (line.startsWith('["cast",') && ++received % 25 === 0)
              el("progress").textContent = "Checking ballot " + received + " on this device…";
            yield line;
          }
        }
        const result = await C.recount(expected, lines(), r);
        const ballot = await B.election(expected, config);
        fingerprint = expected;
        ticket = r;
        showResult(result, ballot, !!file);
      },
      "primary",
      "record",
    );
    pinHelp();
  }
  function showResult(result, ballot, fromFile) {
    const [title, explanation] = {
      counted: ["Your ballot counted", "This receipt matches a ballot included in the verified totals."],
      superseded: [
        "A later ballot replaced this one",
        "The ballot on this receipt was received. A later one from the same voting key counted instead. If you didn’t replace your ballot, contact the organizer.",
      ],
      "outside-close": [
        "Your receipt is missing from the count",
        "The service accepted this ballot, but the public record ends before it appears.",
      ],
      "slot-conflict": [
        "Your receipt conflicts with the count",
        "A different ballot appears in the place on your signed receipt.",
      ],
      "not-requested": [
        "The totals checked out",
        "The public record matches these totals. Add a signed receipt to check an individual ballot.",
      ],
    }[result.receipt];
    screen("verify", title, explanation);
    const problem = ["outside-close", "slot-conflict"].includes(result.receipt);
    if (problem) {
      node(
        "p",
        "Keep the signed receipt and election record. Contact the election organizer to report this problem. Never send your private key or passphrase.",
        desk,
        "warning",
      );
      button(actions(), "Save receipt", "", () => saveReceipt(ticket), "secondary");
    }
    const plural = (n, s) => n + " " + s + (n === 1 ? "" : "s");
    node("h2", ballot.title);
    node(
      "p",
      plural(result.turnout, "voter") + " · " + plural(result.admissions, "ballot") + " received",
      desk,
      "small",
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
    if (!fromFile && !offline) {
      const link = node("a", "Download the election record", actions());
      link.href = "/record";
      link.download = "safevote-record.ndjson";
    }
    const details = disclosure(
      "What was checked?",
      "Your device checked which voting keys were registered, the signatures and encrypted ballots, and which replacements counted. It also checked the witnesses’ closing record and the proofs for the final totals.",
    );
    node("p", "Compare this closing code with an independent copy of the record.", details);
    node("code", result.close, details);
    button(
      actions(),
      "Check another receipt",
      "",
      () => {
        ticket = null;
        verify();
      },
      "secondary",
    );
  }
  function enroll() {
    clear();
    ticket = null;
    screen(
      "enroll",
      "Set up a voting key",
      "Create a fresh key only if the organizer asked you to register. Creating a key does not add you to the voter list.",
    );
    if (!el("organizer").hidden) {
      const help = node(
        "p",
        "If you received an invitation, open it to enroll. If your organizer asked for your account code, ",
        desk,
        "notice",
      );
      const link = node("a", "get your account code", help);
      link.href = new URL("/register", el("organizer").href).href;
      link.rel = "noreferrer noopener";
      link.target = "_blank";
      help.append(" before making a key.");
    }
    const p = field("New passphrase", "newpass", "password");
    p.autocomplete = "new-password";
    node(
      "p",
      "Use at least 12 characters. Keep the passphrase in a password manager or somewhere separate from your key file.",
      desk,
      "help",
    );
    const confirm = field("Confirm passphrase", "repeat", "password");
    confirm.autocomplete = "new-password";
    const create = button(
      actions(),
      "Create key",
      "Creating your voting key on this device…",
      async () => {
        const pass = p.value;
        if (pass.length < 12) invalid(p, "passphrase-too-short");
        if (pass !== confirm.value) invalid(confirm, "different-passphrases");
        const file = await B.register(pass);
        p.value = confirm.value = "";
        screen(
          "enroll",
          "Save both files",
          "One file is private. The other is safe to send to the person registering voters.",
        );
        node("h2", "1. Keep your voting key");
        node(
          "p",
          "Save this encrypted file somewhere private. You’ll need it and your passphrase to vote on another device. No one here can recover a lost passphrase.",
        );
        const backup = button(actions(), "Save encrypted key", "", () => {
          save("safevote-key", file);
          delete backup.dataset.unsaved;
        });
        backup.dataset.unsaved = "true";
        node("h2", "2. Send your public key");
        node(
          "p",
          "Give the organizer only the public file. Wait for confirmation that you’ve been added to the election.",
        );
        const share = button(
          actions(),
          "Save public key",
          "",
          () => {
            save("safevote-public", file[1]);
            delete share.dataset.unsaved;
          },
          "secondary",
        );
        share.dataset.unsaved = "true";
        const d = disclosure("View the public key");
        node("code", file[1], d, "compact");
        if (vaultAvailable())
          node(
            "p",
            "When you open your ballot, you can use a passkey to protect a copy in this browser.",
            desk,
            "help",
          );
      },
    );
    submitOnEnter(confirm, create);
    disclosure(
      "Already have a key?",
      "Use the file and passphrase you saved for this election. A new key can’t recover or replace a registered one. If you’ve lost your original, contact the organizer.",
    );
  }
  function navigate(action) {
    if (busy) return;
    if (
      desk.querySelector("[data-unsaved]") &&
      !confirm("Have you saved both files? Leaving now clears this page’s copy.")
    )
      return;
    if (
      marks?.some((m) => m >= 0) &&
      !confirm("Leave your ballot? Your unsent choices will be cleared.")
    )
      return;
    action();
  }
  el("vote").onclick = () => navigate(start);
  el("verify").onclick = () => navigate(verify);
  el("enroll").onclick = () => navigate(enroll);
  if (offline) verify();
  else {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const code = fragment.get("pin");
    if (code && /^[a-f0-9]{64}$/i.test(code)) fingerprint = code.toLowerCase();
    start();
    if (fingerprint) void run("Checking your election link…", find, "election-pin-mismatch");
    // A trusted notice can also target an already open home screen.
    window.addEventListener("hashchange", () => {
      const link = new URLSearchParams(location.hash.slice(1)).get("pin");
      if (busy || el("intro").hidden || !link || !/^[a-f0-9]{64}$/i.test(link)) return;
      el("pin").value = link;
      el("pin").oninput();
      void run("Checking your election link…", find, "election-pin-mismatch");
    });
    request("/directory")
      .then(({ organizerUrl }) => {
        if (!organizerUrl) return;
        const url = new URL(organizerUrl);
        const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
        if (
          url.username ||
          url.password ||
          !(url.protocol === "https:" || (local && url.protocol === "http:"))
        )
          return;
        el("organizer").href = url.href;
        el("organizer").hidden = false;
      })
      .catch(() => {});
  }
})();
