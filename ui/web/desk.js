(() => {
  "use strict";
  const desk = SafeVoteDesk,
    example = SafeVoteExample,
    view = document.querySelector("#view");
  const live = document.querySelector("#live");
  let page = "ballot",
    session,
    stage = "mark",
    selected,
    receipt,
    result,
    imported,
    error,
    busy = false;
  function el(tag, attrs, ...contents) {
    const e = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs ?? {})) {
      if (key.startsWith("on")) e.addEventListener(key.slice(2), value);
      else if (value !== false && value != null) e.setAttribute(key, value === true ? "" : value);
    }
    for (const c of contents.flat()) if (c != null) e.append(c);
    return e;
  }
  const para = (text, cls) => el("p", { class: cls }, text);
  const actions = (...children) => el("div", { class: "actions" }, ...children);
  const button = (text, fn, cls = "primary", disabled = false) =>
    el("button", { type: "button", class: cls, disabled, onclick: fn }, text);
  const heading = (section, title, description) =>
    section.append(
      para(page === "ballot" ? "Reading Room Association" : "Public election evidence", "kicker"),
      el("h1", { tabindex: "-1" }, title),
      para(description, "lead"),
    );
  function notice(title, text) {
    return el("section", { class: "notice" }, el("h2", {}, title), para(text));
  }
  function navigate(to) {
    if (!busy) {
      page = to;
      error = null;
      imported = null;
      live.textContent = "";
      render(true);
    }
  }
  async function run(message, operation) {
    if (busy) return;
    busy = true;
    error = null;
    live.textContent = message;
    view.setAttribute("aria-busy", "true");
    document.querySelectorAll("button, input").forEach((e) => (e.disabled = true));
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await operation();
      live.textContent = "";
    } catch (e) {
      error = e.message;
      live.textContent = "Could not complete the check.";
    } finally {
      busy = false;
      view.removeAttribute("aria-busy");
      render(true);
    }
  }
  const messages = {
    "election-pin-mismatch":
      "The evidence belongs to a different election fingerprint. Check the fingerprint you obtained separately.",
    "inclusion-proof-needed":
      "The signed receipt needs a path to the published entry. Obtain a complete copy from an independent archive and check again.",
    "invalid-inclusion-proof":
      "The supplied path does not lead to the signed record. Keep the receipt and try another copy.",
    "invalid-intake-receipt":
      "The intake signature could not be verified. Keep the original file and request a new copy.",
    "checkpoint-quorum": "The record lacks three valid, distinct witness signatures.",
    "result-quorum": "The result lacks three valid, distinct audit signatures.",
    "invalid-tally-decryption": "The decryption proof failed. The totals in this file cannot be verified.",
    "wrong-evidence": "Choose a SafeVote public file for this screen.",
    "wrong-history": "Choose a SafeVote closing history for this election.",
    "close-required": "This history needs a signed closing record.",
    "inconsistent-history":
      "The history does not match the signed records. Keep both files for the election reviewer.",
    oversize: "Choose an evidence file of at most 1 MiB.",
    "invalid-pin": "Enter the 64 hexadecimal characters supplied for this election.",
    "practice-closed": "This practice election is closed. Start a new practice election to cast again.",
    "prepare-again": "Prepare and review a new ballot before casting.",
  };
  function evidenceInfo(title, pin) {
    const dl = el("dl", {});
    const fields = [
      ["Election", title],
      ["If you vote again", "Your latest authorized ballot counts"],
      ["Verifier", desk.nativeKind() === "web" ? "Local web verifier" : "Local Lean 4 verifier"],
    ];
    for (const [k, v] of fields) dl.append(el("dt", {}, k), el("dd", {}, v));
    const aside = el("aside", { "aria-label": "Election details" }, el("h2", {}, "Election details"), dl);
    if (pin)
      aside.append(
        el("details", { class: "detail" }, el("summary", {}, "Election fingerprint"), el("code", {}, pin)),
      );
    return aside;
  }
  function resetPractice() {
    session = null;
    receipt = null;
    result = null;
    selected = null;
    stage = "mark";
    navigate("ballot");
  }
  async function checkCast() {
    const req = await session.cast();
    receipt = { req, verified: await desk.evaluate(req), source: "practice" };
    stage = "mark";
    selected = null;
    result = null;
    page = "receipt";
  }
  function ballotScreen(s) {
    if (session?.sealed) {
      heading(
        s,
        "Practice voting closed",
        "Voting has ended in this session. Go to Result to complete or check the count.",
      );
      s.append(
        actions(
          button("View result", () => navigate("result")),
          button("New practice election", resetPractice, "secondary"),
        ),
      );
    } else if (stage === "review" && session?.lastIssued && !session.prepared) {
      heading(
        s,
        "Check your signed receipt",
        "Your device saved a signed receipt. Check it again to confirm admission.",
      );
      s.append(actions(button("Check my signed receipt", () => run("Checking your receipt…", checkCast))));
    } else if (stage === "review" && session?.prepared) {
      heading(
        s,
        "Review your ballot",
        "Check your selection before casting it in this on-device practice election.",
      );
      s.append(
        el(
          "section",
          { class: "card" },
          el("h2", {}, "Open the reading room on Sundays?"),
          el("strong", {}, selected === "yes" ? "Yes" : "No"),
        ),
      );
      s.append(
        actions(
          button("Cast practice ballot", () => run("Recording your practice ballot…", checkCast)),
          button(
            "Change selection",
            () => {
              session.discard();
              stage = "mark";
              render(true);
            },
            "secondary",
          ),
        ),
      );
      s.append(
        el(
          "details",
          { class: "detail" },
          el("summary", {}, "Check and discard this preparation"),
          para(
            "This opens the practice encryption to check the choice. You can then prepare a fresh ballot.",
          ),
          button(
            "Check this preparation",
            () =>
              run("Checking the private opening…", async () => {
                await session.challenge();
                stage = "challenged";
              }),
            "text-button",
          ),
        ),
      );
    } else {
      heading(s, "Your ballot", "This practice election runs on your device. Use a fictional choice.");
      if (stage === "challenged")
        s.append(
          notice(
            "Preparation checked and discarded",
            "The opening matched your selection. Prepare a fresh ballot to cast.",
          ),
        );
      const field = el("fieldset", {}, el("legend", {}, "Open the reading room on Sundays?"));
      for (const [value, name] of [
        ["yes", "Yes"],
        ["no", "No"],
      ]) {
        const radio = el("input", {
          type: "radio",
          name: "choice",
          value,
          checked: selected === value,
          onchange: () => {
            selected = value;
            document.querySelector("#review").disabled = false;
          },
        });
        field.append(el("label", { class: "option" }, radio, name));
      }
      const review = button(
        "Review selection",
        () =>
          run("Preparing your encrypted ballot…", async () => {
            session ??= await desk.Practice.create();
            await session.prepare(selected);
            stage = "review";
          }),
        "primary",
        !selected,
      );
      review.id = "review";
      s.append(field, actions(review));
      if (session?.receipts.length)
        s.append(para("Casting again replaces your earlier practice ballot.", "help"));
    }
  }
  const receiptText = {
    "in-snapshot": [
      "Recorded in the open log",
      "The intake signature and the entry at this position both check out. Check again after the election closes.",
    ],
    "in-close": [
      "Recorded in the closed log",
      "The entry matches your receipt in the witnessed closing record. This confirms admission. The tally audit checks which ballot survived a replacement.",
    ],
    "awaiting-publication": [
      "Awaiting publication",
      "Your receipt is signed. This snapshot ends before your assigned position. Keep the receipt and obtain a newer snapshot.",
    ],
    "outside-close": [
      "Receipt extends beyond the close",
      "The signed closing record ends before the position on this signed receipt. Keep both records and present them to the election reviewer.",
    ],
    "slot-conflict": [
      "Two records disagree",
      "The signed receipt and the proven entry at its position identify different submissions. Keep this evidence for the election reviewer.",
    ],
  };
  async function showRequest(req, source) {
    const verified = await desk.evaluate(req);
    if (page === "receipt") receipt = { req, verified, source };
    else result = { req, verified, source };
    imported = null;
  }
  function exampleButton() {
    return button(
      page === "receipt" ? "Check example receipt" : "Check example result",
      () =>
        run("Checking public evidence…", async () => {
          clearEvidence();
          await showRequest(["safevote-1", "remote-" + page, example.trust, example[page]], "example");
        }),
      "secondary",
    );
  }
  function clearEvidence() {
    if (page === "receipt") receipt = null;
    else result = null;
    imported = null;
  }
  function fileButton(label, accessibleLabel, readFile) {
    return el(
      "label",
      { class: "file-button" },
      label,
      el("input", {
        type: "file",
        accept: ".json,application/json",
        "aria-label": accessibleLabel,
        onchange: (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          run("Reading evidence on this device…", async () => {
            await readFile(file);
          });
        },
      }),
    );
  }
  async function readJSON(file) {
    if (file.size > 1048576) throw new Error("oversize");
    return JSON.parse(await file.text());
  }
  function importEvidence() {
    return fileButton("Import " + page, "Import public evidence", async (file) => {
      clearEvidence();
      const req = await readJSON(file);
      if (
        !Array.isArray(req) ||
        req.length !== 4 ||
        req[0] !== "safevote-1" ||
        req[1] !== "remote-" + page ||
        !Array.isArray(req[2]) ||
        req[2].length !== 2 ||
        typeof req[2][0] !== "string" ||
        !/^[0-9a-f]{64}$/.test(req[2][0])
      )
        throw new Error("wrong-evidence");
      const pin = req[2][0];
      const trusted = [example.trust[0], session?.trust[0]].find((x) => x === pin);
      if (!trusted) {
        imported = req;
        return;
      }
      await showRequest([req[0], req[1], [trusted, req[2][1]], req[3]], "import");
    });
  }
  function trustPrompt(s) {
    if (!imported) return;
    const input = el("input", {
      class: "pin-input",
      id: "expected-pin",
      maxlength: "64",
      autocapitalize: "off",
      spellcheck: "false",
    });
    s.append(
      el(
        "section",
        { class: "card" },
        el("h2", {}, "Identify the election"),
        para("Enter the fingerprint you obtained separately from the election organizer."),
        el("label", { for: "expected-pin" }, "Trusted election fingerprint"),
        input,
        actions(
          button("Verify this file", () =>
            run("Checking the fingerprint and evidence…", async () => {
              const pin = input.value.trim().toLowerCase();
              if (!/^[a-f0-9]{64}$/.test(pin)) throw new Error("invalid-pin");
              const req = imported;
              if (pin !== req[2][0]) throw new Error("election-pin-mismatch");
              await showRequest([req[0], req[1], [pin, req[2][1]], req[3]], "import");
            }),
          ),
        ),
      ),
    );
  }
  function receiptScreen(s) {
    heading(s, "Check a receipt", "Verify the signed position of a submission without opening the ballot.");
    if (receipt) {
      const v = receipt.verified,
        [title, description] = receiptText[v.status];
      s.append(
        el(
          "section",
          {
            class: ["outside-close", "slot-conflict"].includes(v.status) ? "notice" : "card receipt-card",
          },
          el("h2", {}, title),
          para(description),
          para("Log position " + v.position + " · Positions start at zero.", "help"),
          receipt.source === "practice"
            ? para(
                "Keep the election fingerprint separately if you want to check this receipt after closing the app.",
                "help",
              )
            : null,
        ),
      );
      s.append(
        actions(
          button("Save receipt", () =>
            run("Preparing your receipt file…", () => desk.saveEvidence(receipt.req)),
          ),
          ...(receipt.source === "practice" && !session?.closed
            ? [button("Cast a replacement", () => navigate("ballot"), "secondary")]
            : []),
        ),
      );
      if (["in-snapshot", "awaiting-publication"].includes(v.status)) {
        const applyHistory = async (history) => {
          const checked = await desk.updateReceipt(receipt.req, history);
          receipt = { ...checked, source: receipt.source };
        };
        s.append(
          actions(
            fileButton("Add closing history", "Add closing history", async (file) =>
              applyHistory(await readJSON(file)),
            ),
            session?.closed && session.trust[0] === v.electionPin
              ? button(
                  "Check against this close",
                  () =>
                    run("Checking this receipt against the close…", () =>
                      applyHistory(session.closingHistory()),
                    ),
                  "secondary",
                )
              : null,
          ),
        );
      }
    }
    const current = session?.receipts.length
      ? button(
          "Check my current receipt",
          () =>
            run("Checking your receipt…", async () => {
              clearEvidence();
              await showRequest(await session.currentReceipt(), "practice");
            }),
          "secondary",
        )
      : null;
    s.append(actions(importEvidence(), exampleButton(), current));
    trustPrompt(s);
  }
  function resultScreen(s) {
    heading(
      s,
      "Election result",
      "Check the witnesses’ signatures and the proof that the encrypted total was decrypted correctly.",
    );
    if (result) {
      const v = result.verified;
      s.append(
        el(
          "section",
          { class: "card receipt-card" },
          el("h2", {}, "Witnessed count"),
          el(
            "div",
            { class: "score" },
            ...[
              ["Yes", v.yes],
              ["No", v.no],
            ].map(([k, n]) => el("div", {}, k, el("strong", {}, String(n)))),
          ),
          para(
            v.turnout +
              " effective ballot" +
              (v.turnout === 1 ? "" : "s") +
              ". The audit witnesses attest that replacements were handled correctly.",
          ),
          result.source === "practice"
            ? para("Your device simulated the election witnesses for this practice count.", "help")
            : null,
        ),
      );
    }
    if (session && !session.closed)
      s.append(
        el(
          "section",
          { class: "card" },
          el("h2", {}, "Finish your practice count"),
          para("Closing ends voting on this device and creates a result you can check."),
          actions(
            button("Close and check result", () =>
              run("Reconciling ballots and checking the count…", async () => {
                clearEvidence();
                await showRequest(await session.close(), "practice");
              }),
            ),
          ),
        ),
      );
    else if (session?.closed)
      s.append(
        actions(
          ...(result?.source === "practice"
            ? [
                button(
                  "Save closing history",
                  () =>
                    run("Preparing the closing history…", async () => {
                      const history = session.closingHistory();
                      await desk.evaluate(history);
                      await desk.saveEvidence(history);
                    }),
                  "secondary",
                ),
              ]
            : []),
          button(
            "Check my practice result",
            () =>
              run("Checking the closed count…", async () => {
                clearEvidence();
                await showRequest(session.closed.request, "practice");
              }),
            "secondary",
          ),
        ),
      );
    s.append(actions(importEvidence(), exampleButton()));
    trustPrompt(s);
  }
  function render(focus = false) {
    const s = el("section", {});
    ({ ballot: ballotScreen, receipt: receiptScreen, result: resultScreen })[page](s);
    if (error)
      s.append(
        notice(
          "Verification incomplete",
          messages[error] ?? "Keep the original evidence. Check the file and try again.",
        ),
      );
    const shown = page === "receipt" ? receipt : page === "result" ? result : null;
    const pin = shown?.verified.electionPin ?? session?.trust[0] ?? example.trust[0];
    const title =
      pin === example.trust[0]
        ? "Bundled research example"
        : pin === session?.trust[0]
          ? "Your on-device practice"
          : "Imported binary election";
    if (page === "ballot" && !session)
      view.replaceChildren(el("div", { class: "layout" }, s, evidenceInfo("On-device practice", null)));
    else if (imported)
      view.replaceChildren(el("div", { class: "layout" }, s, evidenceInfo("Awaiting identification", null)));
    else view.replaceChildren(el("div", { class: "layout" }, s, evidenceInfo(title, pin)));
    for (const n of document.querySelectorAll("[data-page]")) {
      n.disabled = busy;
      if (n.dataset.page === page) n.setAttribute("aria-current", "page");
      else n.removeAttribute("aria-current");
    }
    document.title = { ballot: "Ballot", receipt: "Receipt", result: "Result" }[page] + " · SafeVote";
    if (focus) s.querySelector("h1").focus();
  }
  for (const n of document.querySelectorAll("[data-page]"))
    n.addEventListener("click", () => navigate(n.dataset.page));
  render();
})();
