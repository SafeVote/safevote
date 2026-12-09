/* All service-supplied labels are inserted as text. The invitation is read
   from a fragment and immediately removed from the address bar. */
(() => {
  "use strict";
  const B = SafeVoteBox,
    W = SafeVoteWeb;
  const byId = (id) => document.getElementById(id),
    root = byId("screen"),
    nav = byId("account");
  const date = (seconds) =>
    new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const registration = location.pathname === "/register";
  if (registration) byId("area").textContent = "Voter registration";
  const fragment = new URLSearchParams(location.hash.slice(1));
  const bound = fragment.has("member"),
    inviteToken = fragment.get(bound ? "member" : "join");
  const enrollment = bound ? "/manage/join/" : "/join/";
  let boundOnly = false;
  if (location.hash) history.replaceState(null, "", location.pathname);
  // Opening a newly issued invitation in this tab can be a fragment-only change.
  window.addEventListener("hashchange", () => {
    if (/^#(member|join)=/.test(location.hash)) location.reload();
  });
  function add(parent, tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    parent.append(n);
    return n;
  }
  const block = (parent, cls) => add(parent, "div", undefined, cls);
  const p = (parent, text, cls) => add(parent, "p", text, cls);
  const title = (parent, text) => add(parent, "h1", text);
  const sub = (parent, text) => add(parent, "h2", text);
  const row = (parent) => block(parent, "actions");
  const failures = {
    "invalid-reference": "Ask the voter for their account code and paste the entire code.",
    "invalid-window": "Choose a future opening time and a later closing time.",
    "invalid-title": "Use a short election title with simple English letters, numbers and punctuation.",
    "invalid-contests":
      "Each question needs a distinct title and 2 to 31 different choices. Use simple English text and leave out the automatic blank option.",
    "invalid-label": "Choose a short, unique label for this voter.",
    "duplicate-label": "That label is already on your roster. Check the existing invitation.",
    "invalid-invite": "This link has been used or withdrawn. Ask the organizer if you need a new one.",
    "invite-expired": "This invitation has expired. Ask the organizer for a new link.",
    "pending-invites": "Wait for the remaining voters to enroll or withdraw their unused invitations.",
    "stale-revision": "The roster changed. Go back and review the latest list before locking it.",
    "empty-roll": "At least one invited voter must finish setting up a key.",
    "enrollment-closed": "The enrollment period has ended.",
    "challenge-expired": "Your setup timed out. Try again with the original invitation.",
    "fresh-sign-in-required":
      "Sign out and sign in again to confirm this sensitive action. Your roster has been saved.",
    "sign-in-required": "Your session has ended. Reload the page to sign in.",
    "passphrase-too-short": "Use at least 12 characters. A few unrelated words work well.",
    "slow-down": "Please wait a minute before trying again.",
    "no-passkeys": "Open this page in a current browser that supports passkeys.",
    cancelled: "Your passkey prompt was cancelled. You can try again.",
    "no-backup": "Save your voting key before enrolling.",
    "password-mismatch": "The passphrases differ. Enter the same one twice.",
  };
  let running = false;
  async function task(fn, message = "") {
    if (running) return;
    running = true;
    byId("notice").hidden = true;
    const buttons = [...document.querySelectorAll("button:not(:disabled)")];
    for (const b of buttons) b.disabled = true;
    byId("busy").textContent = message;
    try {
      await fn();
    } catch (err) {
      const notice = byId("notice");
      const reason = err.name === "NotAllowedError" ? "cancelled" : err.message;
      notice.textContent =
        failures[reason] ||
        "We couldn’t complete that step. Please try again or return to your elections.";
      notice.hidden = false;
      notice.focus();
    } finally {
      running = false;
      for (const b of buttons) b.disabled = false;
      byId("busy").textContent = "";
    }
  }
  function button(parent, text, fn, cls = "", progress = "") {
    const b = add(parent, "button", text, cls);
    b.type = "button";
    b.onclick = () => task(fn, progress);
    return b;
  }
  function field(parent, label, type = "text", hint) {
    const l = add(parent, "label", label);
    const f = add(l, type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") f.type = type;
    f.autocomplete = "off";
    if (hint) f.placeholder = hint;
    return f;
  }
  function page(cls) {
    root.replaceChildren();
    requestAnimationFrame(() => {
      const h = root.querySelector("h1");
      if (h) {
        h.tabIndex = -1;
        h.focus();
      }
      scrollTo(0, 0);
    });
    return block(root, cls);
  }
  function download(name, value) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: "application/json" }));
    a.download = name + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  async function api(path, body) {
    const init = { cache: "no-store", credentials: "same-origin" };
    if (body !== undefined)
      Object.assign(init, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const res = await fetch(path, init);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw Error(data?.error || data?.code || "failed");
    }
    if (res.status === 204) return null;
    return res.json();
  }
  async function passkey(create) {
    const PK = globalThis.PublicKeyCredential;
    if (!PK?.parseCreationOptionsFromJSON || !PK?.parseRequestOptionsFromJSON || !PK.prototype.toJSON)
      throw Error("no-passkeys");
    const prefix = "/manage/auth/passkey/";
    const response = await api(
      prefix + (create ? "generate-register-options" : "generate-authenticate-options"),
    );
    const credential = create
      ? await navigator.credentials.create({ publicKey: PK.parseCreationOptionsFromJSON(response) })
      : await navigator.credentials.get({ publicKey: PK.parseRequestOptionsFromJSON(response) });
    const { clientExtensionResults, ...proof } = credential.toJSON();
    await api(
      prefix + (create ? "verify-registration" : "verify-authentication"),
      create ? { response: proof, createSession: true } : { response: proof },
    );
    if (bound && inviteToken) return join();
    await home();
  }
  function welcome(google) {
    const main = page("intro"),
      a = block(main);
    p(a, registration ? "For voters" : "For organizers", "eyebrow");
    title(a, registration ? "Get your account code." : "Run a vote people can check.");
    p(
      a,
      registration
        ? "Your organizer uses this code to send an invitation that only your account can open."
        : "Set up a practice election. Voters can take part from home and check their receipt after the count.",
    );
    const steps = add(a, "ol", undefined, "steps");
    for (const step of registration
      ? ["Sign in or create an account", "Share your code privately", "Wait for your invitation"]
      : ["Write the ballot", "Invite eligible voters", "Lock the list for the election team"])
      add(steps, "li", step);
    const card = block(main, "panel");
    sub(card, registration ? "Your voter account" : "Your election workspace");
    p(
      card,
      registration
        ? "Use your screen lock or security key. You’ll make a separate voting key when the invitation arrives."
        : "Use your device’s screen lock or a security key. Your organizer account stays separate from voting.",
    );
    const g = block(card, "stack");
    button(g, "Create account with a passkey", () => passkey(true));
    button(g, "Sign in with a passkey", () => passkey(false), "secondary");
    if (google)
      button(
        g,
        "Continue with Google",
        async () => {
          const r = await api("/manage/auth/sign-in/social", {
            provider: "google",
            callbackURL: location.origin + location.pathname,
          });
          const url = new URL(r.url);
          if (url.origin !== "https://accounts.google.com") throw Error("invalid-redirect");
          location.assign(url.href);
        },
        "secondary",
      );
    p(
      card,
      "Keep access to your passkey. If you lose it, this workspace has no account reset yet.",
      "muted",
    );
  }
  async function home() {
    const session = await api("/manage/session");
    nav.replaceChildren();
    boundOnly = session.boundOnly;
    if (!session.name) return welcome(session.google);
    if (!registration) button(nav, "My code", myCode, "link");
    button(
      nav,
      "Sign out",
      async () => {
        await api("/manage/auth/sign-out", {});
        await home();
      },
      "link",
    );
    if (registration) return myCode();
    await elections();
  }
  async function myCode() {
    const { reference } = await api("/manage/reference");
    const main = page("narrow");
    if (!registration) button(main, "All elections", elections, "link");
    title(main, "Your account code");
    p(
      main,
      "Share this code privately with the organizer. They can require a match to this account before you can enroll.",
    );
    const box = block(main, "panel");
    add(box, "code", reference);
    button(box, "Copy account code", async () => {
      await navigator.clipboard.writeText(reference);
      p(box, "Copied.");
    });
    p(
      box,
      "This code identifies your account here. A separate invitation and voting key are still required.",
      "muted",
    );
  }
  function badge(parent, e) {
    add(
      parent,
      "span",
      e.state === "frozen" ? "Roster locked" : "Enrolling",
      e.state === "frozen" ? "status" : "status invited",
    );
  }
  async function elections() {
    const list = await api("/manage/elections");
    const main = page(),
      strip = block(main, "strip");
    title(strip, "Your elections");
    if (list.length) button(strip, "New election", create);
    const panel = block(main, list.length ? "panel" : "panel empty");
    if (!list.length) {
      sub(panel, "Plan your first election");
      p(
        panel,
        "Start with the ballot and voting dates. You’ll add voters before you hand the election over to the people running the count.",
      );
      button(panel, "Create election", create);
    }
    for (const e of list) {
      const item = block(panel, "seat"),
        detail = block(item);
      add(detail, "strong", e.title);
      p(detail, "Opens " + date(e.start) + " · " + e.counts.enrolled + " enrolled", "muted");
      badge(item, e);
      button(item, "Open", () => view(e.id), "secondary");
    }
  }
  const localTime = (days) => {
    const now = new Date(Date.now() + days * 86400000);
    return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  function create() {
    const main = page("narrow");
    button(main, "Back to elections", elections, "link");
    title(main, "Create an election");
    p(
      main,
      "Set the ballot and the voting window. You can review everything before you start inviting people.",
    );
    const panel = block(main, "panel");
    const name = field(panel, "Election name", "text", "Cedar County practice election");
    const dates = block(panel, "dates"),
      start = field(dates, "Voting opens", "datetime-local"),
      stop = field(dates, "Voting closes", "datetime-local");
    start.value = localTime(3);
    stop.value = localTime(4);
    p(
      panel,
      "Times are shown in " +
        Intl.DateTimeFormat().resolvedOptions().timeZone +
        ". Lock the voter list before voting opens.",
      "muted",
    );
    const races = block(panel),
      questions = [];
    function question() {
      const box = add(races, "fieldset");
      add(box, "legend", "Choose one");
      const title = field(box, "Question or office", "text", "Should the library open on Sundays?");
      const names = field(box, "Choices, one per line", "textarea", "Yes\nNo");
      names.rows = 3;
      const item = { title, names };
      questions.push(item);
      if (questions.length > 1)
        button(
          box,
          "Remove question",
          () => {
            questions.splice(questions.indexOf(item), 1);
            box.remove();
          },
          "link",
        );
      return title;
    }
    question();
    p(panel, "Every question also lets a voter leave it blank.", "muted");
    button(
      panel,
      "Add another question",
      () => {
        if (questions.length >= 16) throw Error("invalid-contests");
        question().focus();
      },
      "link",
    );
    const action = row(panel);
    button(action, "Review election", () => {
      const data = {
        title: name.value.trim(),
        start: Date.parse(start.value) / 1000,
        stop: Date.parse(stop.value) / 1000,
        contests: questions.map(({ title, names }) => [
          title.value.trim(),
          names.value
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
        ]),
      };
      if (!data.title) throw Error("invalid-title");
      if (!(data.start > Date.now() / 1000 && data.stop > data.start)) throw Error("invalid-window");
      if (data.contests.some(([name, options]) => !name || options.length < 2))
        throw Error("invalid-contests");
      const review = block(main, "panel");
      panel.hidden = true;
      sub(review, data.title);
      describe(review, data);
      p(review, "This ballot and schedule will be fixed once you create the election.");
      const g = row(review);
      button(g, "Create election", async () => detail(await api("/manage/create", data)));
      button(
        g,
        "Edit",
        () => {
          review.remove();
          panel.hidden = false;
          name.focus();
        },
        "secondary",
      );
      review.scrollIntoView({ block: "start" });
    });
  }
  function describe(panel, e) {
    p(panel, "Opens " + date(e.start));
    p(panel, "Closes " + date(e.stop));
    for (const [question, choices] of e.contests) {
      add(panel, "h3", question);
      const ul = add(panel, "ul");
      for (const choice of [...choices, "Leave blank"]) add(ul, "li", choice);
    }
  }
  async function view(id, link) {
    detail(await api("/manage/view", { id }), link);
  }
  function detail(e, link) {
    const main = page(),
      id = e.id,
      editable = e.state === "draft" && e.start > Date.now() / 1000;
    button(main, "All elections", elections, "link");
    const strip = block(main, "strip");
    title(strip, e.title);
    badge(strip, e);
    const grid = block(main, "grid"),
      roster = block(grid, "panel"),
      info = block(grid);
    sub(roster, "Voter list");
    const line = block(roster, "summary");
    for (const [key, text] of [
      ["enrolled", "Enrolled"],
      ["invited", "Waiting"],
      ["withdrawn", "Withdrawn"],
    ]) {
      const n = block(line);
      add(n, "strong", String(e.counts[key]));
      add(n, "span", text);
    }
    if (link) {
      const box = block(roster, "box");
      sub(box, "Invitation ready");
      p(
        box,
        (link.bound
          ? "Only the selected account can use this link. "
          : "Send this private link directly to the intended voter. Anyone who gets it first can use it. ") +
          "It expires " +
          date(link.expires) +
          ".",
      );
      const fieldLink = field(box, "One-time invitation", "textarea");
      fieldLink.readOnly = true;
      fieldLink.value = location.origin + (link.bound ? "/#member=" : "/#join=") + link.token;
      const copy = button(
        box,
        "Copy link",
        async () => {
          try {
            await navigator.clipboard.writeText(fieldLink.value);
            copy.textContent = "Copied";
          } catch {
            fieldLink.select();
            copy.textContent = "Select and copy the link";
          }
        },
        "secondary",
      );
      p(box, "This is the only time we show the link. If it’s lost, issue a new one.", "muted");
    }
    if (editable) {
      const label = field(roster, "Voter label", "text", "For example, Member 042");
      p(
        roster,
        "Use a unique reference you can check against your list. It stays out of the public count.",
        "muted",
      );
      const ref = field(
        roster,
        boundOnly ? "Voter’s account code" : "Voter’s account code · optional on this device",
      );
      p(
        roster,
        "Send the sign-up link first. Ask the voter to share their account code privately." +
          (boundOnly ? "" : " Leave this empty only for a practice link that anyone can use."),
        "muted",
      );
      const registrationURL = location.origin + "/register";
      const copy = button(
        roster,
        "Copy voter sign-up link",
        async () => {
          try {
            await navigator.clipboard.writeText(registrationURL);
            copy.textContent = "Sign-up link copied";
          } catch {
            add(roster, "code", registrationURL);
            copy.remove();
          }
        },
        "link",
      );
      const g = row(roster);
      button(g, "Create invitation", async () =>
        view(id, await api("/manage/invite", { id, label: label.value, reference: ref.value.trim() })),
      );
      button(g, "Refresh list", () => view(id), "secondary");
    }
    for (const seat of e.seats) {
      const item = block(roster, "seat"),
        n = block(item);
      add(n, "strong", seat.label);
      const pending = seat.status === "invited";
      add(
        item,
        "span",
        pending
          ? seat.expires < Date.now() / 1000
            ? "Expired"
            : "Waiting"
          : seat.status === "enrolled"
            ? "Enrolled"
            : "Withdrawn",
        "status " + seat.status,
      );
      if (editable && seat.status !== "withdrawn") {
        const g = row(item);
        if (pending)
          button(
            g,
            "New link",
            async () => {
              if (confirm("Cancel the old invitation and create a new one?"))
                await view(id, await api("/manage/reissue", { id, seatId: seat.id }));
            },
            "secondary",
          );
        button(
          g,
          "Withdraw",
          async () => {
            if (
              confirm(
                "Remove " +
                  seat.label +
                  " from this election? Their invitation or enrolled key will stop working.",
              )
            )
              detail(await api("/manage/withdraw", { id, seatId: seat.id }));
          },
          "danger",
        );
      }
    }
    const box = block(info, "aside");
    if (e.state === "frozen") {
      sub(box, "Ready for the election team");
      p(
        box,
        "The roster is locked. Give the team the downloaded ballot and public keys. Confirm this code with them separately.",
      );
      add(box, "code", e.digest);
      button(box, "Download election package", async () =>
        download("safevote-election", await api("/manage/export", { id })),
      );
      p(
        box,
        "The team must still set up the election and distribute the voting link. This code only checks the package.",
        "muted",
      );
    } else if (editable) {
      sub(box, "Before voting opens");
      p(
        box,
        e.counts.invited
          ? "Wait for outstanding invitations or withdraw them before locking the list."
          : e.counts.enrolled
            ? "Confirm that the right people are enrolled. Locking the list ends registration."
            : "Invite at least one person and let them finish enrollment.",
      );
      if (!e.counts.invited && e.counts.enrolled)
        button(row(box), "Review and lock list", () => lock(e));
    } else {
      sub(box, "Enrollment ended");
      p(box, "This list was never locked. Create a new election with a later opening time.");
    }
    const ballot = block(info, "aside");
    sub(ballot, "Ballot preview");
    describe(ballot, e);
  }
  function lock(e) {
    const main = page("narrow");
    title(main, "Lock the voter list?");
    p(
      main,
      "You won’t be able to change the roster after this step. Check the ballot and everyone who can vote.",
    );
    const card = block(main, "panel");
    sub(card, e.title);
    describe(card, e);
    add(card, "h3", "Enrolled voters");
    const people = add(card, "ul");
    for (const s of e.seats) if (s.status === "enrolled") add(people, "li", s.label);
    const g = row(card);
    button(g, "Lock voter list", async () =>
      detail(await api("/manage/freeze", { id: e.id, revision: e.revision })),
    );
    button(g, "Back to roster", () => view(e.id), "secondary");
  }
  async function join() {
    byId("area").textContent = "Voter enrollment";
    if (bound && !(await api("/manage/session")).name) {
      const main = page("narrow");
      title(main, "Sign in to enroll");
      p(
        main,
        "Use the account whose code you gave the organizer. You’ll need both that account and this invitation.",
      );
      button(row(main), "Sign in with a passkey", () => passkey(false));
      const link = add(main, "a", "Open sign-in in another tab");
      link.href = "/register";
      link.target = "_blank";
      link.rel = "noopener";
      button(row(main), "Check sign-in", join, "secondary");
      return;
    }
    const info = await api(enrollment + "preview", { token: inviteToken });
    const main = page("narrow");
    p(main, "Invitation to vote", "eyebrow");
    title(main, info.title);
    p(main, "Voting opens " + date(info.start) + ". Set up your key by " + date(info.expires) + ".");
    const card = block(main, "panel");
    sub(card, "Make your voting key");
    p(
      card,
      "Choose a long passphrase and save the encrypted file. You’ll need both when voting opens. After that you can use a passkey on supported devices.",
    );
    const pass = field(card, "Passphrase, at least 12 characters", "password");
    const repeat = field(card, "Repeat passphrase", "password");
    button(
      row(card),
      "Create voting key",
      async () => {
        if (pass.value !== repeat.value) throw Error("password-mismatch");
        const file = await B.register(pass.value),
          credential = await B.unlock(file, pass.value);
        pass.value = repeat.value = "";
        card.replaceChildren();
        sub(card, "Keep a recovery copy");
        p(
          card,
          "Save this file somewhere private. Keep the passphrase separately. The organizer receives only your public key and proof you hold it.",
        );
        let saved = false;
        button(
          row(card),
          "Download encrypted key",
          () => {
            download("safevote-voting-key", file);
            saved = true;
          },
          "secondary",
        );
        const label = add(card, "label"),
          check = add(label, "input");
        check.type = "checkbox";
        add(label, "span", "I saved the file and can retrieve my passphrase.");
        button(row(card), "Finish enrollment", async () => {
          if (!saved || !check.checked) throw Error("no-backup");
          const proof = await api(enrollment + "challenge", {
            token: inviteToken,
            voter: credential.voter,
          });
          if (proof.title !== info.title || proof.start !== info.start || proof.stop !== info.stop)
            throw Error("invalid-invite");
          const message = W.cat(
            B.utf8("SafeVote/control-1/enrollment-proof\0"),
            W.raw(proof.challenge, 32),
          );
          const signature = W.hex(
            new Uint8Array(
              await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, credential.key, message),
            ),
          );
          await api(enrollment + "enroll", { token: inviteToken, voter: credential.voter, signature });
          card.replaceChildren();
          sub(card, "You’re on the voter list");
          p(
            card,
            "Keep your key and passphrase. The election team will provide the voting link and election code before voting opens. You haven’t cast a ballot yet.",
          );
        });
      },
      "",
      "Creating a key on this device…",
    );
  }
  task(inviteToken ? join : home, "Opening SafeVote…");
})();
