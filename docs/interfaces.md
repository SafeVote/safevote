# How the interfaces are built

Keep views, session logic and platform operations separate. A screen should be possible to draw from plain data and a session should be possible to test without a browser. A host connects them to the device. The same Lean core supplies election rules and checks through WebAssembly or native bindings.

| Part | What it is | What it never does |
| --- | --- | --- |
| Logic | Everything the interface does: what the person may do next, what is sent, saved and checked, and what went wrong. Plain TypeScript. | Draw anything or hold a word a person reads. Touch the page, the network, storage, the clock or randomness except through a port. |
| View | What is on screen for one state. It sends an intent when the person acts. | Read or write anything but the state it is given. No network, storage, keys or files. |
| Host | The thin shell for one platform. It supplies the ports, starts the logic and mounts the view. | Decide anything. |

In the [developer rehearsal](../scripts/dev/app.tsx), the host reads the link, connects the journey to the service and downloads files on request. The [session](../scripts/dev/session.ts) owns progress, retry decisions and the current step. A lost reply locks the exact pending choice, including option zero. Only the session can request the next cast. The [view](../scripts/dev/view.tsx) receives display fields and sends intents. The record bytes and link stay outside the rendered state. Run `node tests/test_dev_session.ts` to exercise the transitions without a browser.

## Organizer accounts and election actions

The [account session](../remote/organizer/logic/account.ts) chooses between the welcome screen, dashboard and account code. Before creating a passkey it checks for an account already signed in from another window. After sign-in it reads the session again. Signed-in visitors to `/register` see their code. Other signed-in visitors see the dashboard. After navigation or account invalidation, the session ignores late replies and the results of superseded passkey prompts.

The [account host](../remote/organizer/account-host.ts) handles HTTP requests, WebAuthn and the optional Google redirect. It reads `/manage/reference` to check which account owns a panel. Only a request to show the code through `/manage/account-code` passes the account reference and sign-in time to the host for a possible role handover.

For account actions, `sign-in-required` clears the private screen. With `fresh-sign-in-required` the session keeps the screen while offering another sign-in. Both offer a passkey and, when configured, Google. Cancelling the passkey prompt leaves the recovery controls available. Successful recovery starts at the account’s landing screen and never repeats the failed action.

After passkey verification or sign-out, the [window events adapter](../remote/organizer/account-events.ts) sends the fixed message `invalidate` over a same-origin `BroadcastChannel`. The Google return sends the same notice once the server confirms a signed-in session with Google configured. The return flag grants no access. The notice contains no account reference or session data. It clears the other window’s dashboard or code and returns that window to welcome. Restoring a cached page does the same.

A browser can block or drop notices. A visible signed-in window also checks `/manage/reference` every five seconds, with at most one background check in flight. A changed account or confirmed sign-out clears the old screen. A connection failure leaves the check for the next interval. Browser scheduling can delay the check, so panels still check ownership around actions and the [server](../remote/organizer/server.ts) checks each protected request.

The [proposal form](../remote/organizer/logic/proposal-form.ts) starts in manual mode. Selecting [scheduled voting](organizer.md#schedule-voting-and-retention) requires four UTC times, down to the second. The [setup host](../remote/organizer/setup-host.ts) supplies a [UTC converter](../remote/organizer/utc.ts) that converts the text to Unix seconds and back so an invalid date can’t silently become a different one. Lean checks the order of the times in the election definition.

The setup session checks the account before and after requests and ignores superseded replies. It holds an immutable copy of the review. Approval sends the three codes and any selected schedule, ballot credential profile or open counting method. The reply and any restored review must match those selections. [Setup session](../remote/organizer/logic/setup.ts) · [Review fields](../remote/organizer/review-port.ts)

The host can grant the registrar permission to propose the `mixed-test` profile. Only then does the proposal view show the voting-passkey checkbox. If selected, the review displays the fixed test site, `vote.example.test`. The host carries the approved selection into enrollment, and Lean includes the allowed credential types and the test site's policy reference in the signed definition. [Registrar instructions](organizer.md#offer-voting-passkeys-in-a-test-election) · [Review view](../remote/organizer/setup-view.tsx) · [Definition builder](../SafeVote/Format2/TestDefinition.lean)

With `make review-open-election`, the host grants the assigned registrar the `allowOpenTally` capability. Selecting **Shuffle and open ballots for counting** adds `tally: "open"` to the proposal. The review and approval retain that choice through enrollment. The launcher runs Lean’s `verify-open-admissions` check against the approved election pins, saves the opening record and ends the session. [Setup instructions](organizer.md#set-up-an-election-with-an-open-count) · [Launcher](../scripts/dev/organizer-review.ts)

`make run-open-election` requires explicit approval of that same counting method. After enrollment, the terminal voter reviews the selection and tracker before authorizing the enrolled key to sign. The host saves the receipt after Lean verifies the witnessed ballot. It then closes voting, obtains the signed sum, shuffle and opening rows, and assigns the pending count to the original dashboard account and issuer. The assignment expires when the walkthrough exits. [Walkthrough](organizer.md#cast-a-ballot-and-check-an-open-count) · [Voter adapter](../scripts/dev/open-voter.ts) · [Walkthrough host](../scripts/dev/open-election.ts)

The [organizer action panel](../remote/organizer/operation.tsx) renders the assigned action, confirmation and result. Its [session](../remote/organizer/logic/operation.ts) invalidates the snapshot on account changes. Only the [host](../remote/organizer/operation-host.tsx) makes requests and downloads evidence. An early close (`still-open`) or a key replacement outside voting hours (`outside-window`) prompts the organizer to refresh and review again. A lost or unrecognized reply leaves the result unconfirmed and offers an exact retry.

Both confirmation requests use the organizer origin and reject redirects. The host sets `referrerPolicy: "strict-origin"` on these two POSTs because WebKit sent `Origin: null` under the page’s `no-referrer` policy. This lets the [portal](../remote/organizer/server.ts) require an exact origin match while keeping the page path and query out of the request’s referrer. The page default still applies to other requests.

For key replacement, `GET /manage/operation` gives the registrar the voter’s public ID, the new credential digest and the effect on earlier ballots. Confirmation sends the reviewed definition pin, election code and record head (size and root) to `POST /manage/api/replace`. The request must also carry `If-Match: "<target>.<replacement>.<effect>"` using the exact three values reviewed. A missing or mismatched header returns HTTP 409 `stale-review` before the service replaces a key. [Review fields](../remote/organizer/operation-port.ts) · [Management routes](../remote/organizer/format2.ts)

The [dashboard](../remote/organizer/organizer.tsx) still mounts the screens and panels, renders the account and proposal controls and handles copying the code. It tracks busy actions, discards stale feedback, translates error codes, presents recovery choices, announces progress and moves focus.

The [operator terminal](../scripts/dev/role-terminal.ts) parses commands, presents prompts and translates results. The [handover session](../remote/organizer/handover.ts) receives a dialog and a freshness check through ports. The [host](../scripts/dev/poll.ts) connects these to the live stores and drains the old binding before reopening. The terminal never decides whether an account may take over.

### Completed open counts

The [local launcher](../scripts/dev/open-count-review.ts) assigns a completed archive or a pending count to one recently signed-in organizer. The [server](../remote/organizer/server.ts) resolves the current issuer and account on every request. `GET /manage/open-count` returns a report, a null report for an unassigned account, or a pending definition pin, election code and SHA-256 of the count input. `GET /manage/open-count/<digest>.svu` serves the verified file while that digest remains assigned.

The [session](../remote/organizer/logic/open-count.ts) holds the reviewed values and checks account continuity around each operation. Only explicit confirmation sends those three values to `POST /manage/open-count/finish`. The [browser host](../remote/organizer/open-count-host.tsx) supplies the requests and suspends the session when hidden. The [view](../remote/organizer/open-count-view.tsx) displays the approval steps and the final column totals, write-ins and download. After an uncertain reply, a refresh reads the current state.

The [supervisor](../scripts/dev/open-count.ts) asks native Lean to check the input before displaying it. An approved request starts one [signing operation](../remote/format2/open-operator.ts) for that input. Concurrent requests share the same outcome. The service checks the account and assignment again before returning the result. The job and its outcome live in memory for the rehearsal. Production recovery needs a durable signing history across restarts.

The Chromium and WebKit walkthrough tests cast a fresh No ballot, check that reviewing the count sends no signing request, then confirm and download `record.svu`. Native Lean verifies the downloaded totals `[0, 1]` and the saved receipt against the original election pins. A separate browser test covers zero turnout and one Yes ballot. It opens the downloaded one-vote record and receipt in the offline HTML checker and obtains **Your ballot counted**. [Launcher test](../tests/test_run_open_election.ts) · [Offline browser test](../tests/test_open_setup_page.ts)

## Voter and offline tools

In a mixed test election, the signed definition permits hybrid keys and voting passkeys. The active credential in the witnessed history determines which one can sign for this voter. The guided poll starts with hybrid assignments. With `--enroll-passkey`, the registrar reviews a replacement on the dashboard. The [voter-side helper](../scripts/dev/assignment.ts) checks the handoff code and adds the authenticator ID locally. The [supervisor](../scripts/dev/platform-plan.ts) receives the public key and proof of possession. [Organizer guide](organizer.md#offer-voting-passkeys-in-a-test-election) · [Replacement service](../remote/organizer/lifecycle.ts)

The nine-field `safevote-test-assignment-1` file supports the hybrid signing flow. The ten-field `safevote-test-platform-assignment-1` file requires both the prior credential and its witnessed history. Its last field holds the authenticator’s credential ID in unpadded base64url (1–1,023 decoded bytes). The separately supplied SHA-256 digest authenticates the entire file, including this ID. The browser uses the ID locally to select a key. The signed election record identifies the voting credential by the digest of its public credential bytes. [Private writer](../scripts/dev/assignment.ts) · [File reader](../ui/format2-voter/assignment.ts) · [Integrity tests](../tests/test_assignment_code.ts)

The session checks the replacement against the Lean presentation and binds the signing request to the tracker shown at sealing. The view renders **Sign with voting passkey** and the cancel control, and forwards those actions to the session. The browser host passes the private credential ID, the 32-byte tracker and an abort signal to WebAuthn at `https://vote.example.test`. It requires user verification, checks the returned credential ID and passes the original assertion bytes to the ballot client. Lean verifies the assertion before the signed submission goes to intake. The private ID stays out of the display state, HTTP payload and election record. [Session](../ui/format2-voter/session.ts) · [View](../ui/format2-voter/view.tsx) · [Browser host](../ui/format2-voter/app.tsx) · [WebAuthn adapter](../ui/format2-voter/passkey.ts)

Run `make curve-review` for a two-contest practice ballot in the terminal. Choose a number in each contest, type `change 1` to revise the first, then `check` to verify the final choices. Use `BALLOT=typical` or `BALLOT=longest` for the [reference layouts](../ui/curve-review/ballots.ts). This local P-384 rehearsal ends at review. It uses a public test key and sends nothing to a voting service.

The [view](../ui/curve-review/view.ts) renders choices and translates text to commands. The [terminal](../ui/curve-review/app.ts) handles navigation. The [session](../ui/curve-review/session.ts) queues each contest when the voter leaves it. Changing an answer clears its previous digest and invalidates any outstanding reply for that revision. The [host](../ui/curve-review/native.ts) supplies randomness to a single [native Lean worker](../tests/CurveReview.lean). The worker checks both the public proof and the exact ordered ciphertexts for the requested choices. Review succeeds when the session has a verified digest for every current revision.

The [hosted Format 2 voter](../ui/format2-voter/README.md) keeps the current screen and choices in plain data. The voter pastes the separately supplied SHA-256 code before selecting the assignment file. The view passes both to `open(file, expected)` and clears the field. The session checks for exactly 64 lowercase hexadecimal digits. The [file reader](../ui/format2-voter/assignment.ts) hashes the complete file with Web Crypto and decodes the same bytes only if the code matches. The assignment code, file contents, retry key and pending packet stay out of the session’s display state. The session provides the request and receipt only to the download port.

After sealing, the [ballot client](../scripts/dev/ballot.ts) gives the [session](../ui/format2-voter/session.ts) a tracker and waits for one decision. The [view](../ui/format2-voter/view.tsx) presents the choice to sign or check. Only the client holds the temporary seed copy. The [private worker](../wasm/draft-thread.ts) executes the comparison in Lean. Reset invalidates any outstanding decision. The session checks the tracker again before handing off a signing request and saving a completed packet.

The [voter terminal](../scripts/dev/voter-device.ts) connects that same [session](../ui/format2-voter/session.ts) to a [text dialog](../scripts/dev/holder-terminal.ts) and [local device](../scripts/dev/holder-vote.ts). The dialog displays the authenticated labels and returns the voter’s selection and approval. The session passes the exact displayed presentation to Lean, checks the latest witnessed record before calling the key and discards the draft if the record changed. A valid extension still needs a new review. Only the browser host accepts a signature file.

The [paired terminal adapter](../scripts/dev/holder-pairing.ts) presents the enrollment request and asks for two approvals. The [organizer](../scripts/dev/holder-offer.ts) and [voter](../scripts/dev/holder-delivery.ts) run one exchange over a [mutually authenticated TLS 1.3 connection](../scripts/dev/holder-channel.ts) on loopback. Each peer checks the exact certificate pinned in its own private folder. A transport certificate identifies the endpoint for the rehearsal. Lean checks the key’s place in the approved election and the original assignment against the witnessed history.

The device sends its public key. The organizer returns the three approved pins, the digest of the exact enrollment message and the challenge with all four ordered public keys. Lean reconstructs the transcript before the voter can authorize a signature. The organizer checks all four responses before provisioning. After verification it sends the SHA-256 commitment and the exact assignment over the same authenticated connection. The voter checks the digest, rejects replacement credentials and asks for approval before binding. The terminal saves the assignment exclusively in the private voter folder and acknowledges its digest only after the write succeeds. A failed exchange ends the proposal. The [poll package](../scripts/package-poll.ts) includes the organizer and shared transport. The voter terminal, its retry store and the certificate generator stay outside that package.

Before a voter signs, the [terminal key host](../scripts/dev/holder-key.ts) can retain an enrolled key and reopen it on the next run. Both paths use an existing retry slot once the key has been saved. A separate [signer process](../remote/format2/device-retained-child.ts) owns the key material and consumes the unlock record and device record in order before dispatching either signing operation. Restarting opens a fresh review in the same voter session. The view never receives key bytes or storage paths.

For [one approved restart](organizer.md#one-approved-restart), the terminal collects the reviewer’s public key and approval. The [reviewer command](../scripts/dev/approve-restart.ts) signs the checkpoint ID in a separate process. The [storage message codec](../remote/format2/device-location.ts) distinguishes enrollment and restart. The retained signer verifies the approval, authenticates the envelope and spends the restart grant before returning a handle. The poll package contains only the shared message codec and temporary device path for these operations. Approval verification and retained storage stay on the voter side.

In keyless recovery, the [terminal host](../scripts/dev/holder-vote.ts) passes an optional custodian fetch operation to the same comparison flow used for local files. The [custodian listener](../scripts/dev/observer-custodian.ts) holds one public observer bundle. The [transport](../scripts/dev/observer-delivery.ts) checks the pinned endpoints and message framing. The shared Lean verifier checks the bundle and both histories. A verified fork saves the original pair in a single private folder. The [terminal view](../scripts/dev/holder-terminal.ts) receives the resulting paths.

The terminal and browser share the [encrypted retry format](../ui/format2-voter/retry.ts). IndexedDB and [SQLite](../scripts/dev/holder-retry.ts) implement the same single-slot operations. The terminal saves a verified receipt before clearing the matching packet. A recovery process opens only the original assignment and existing slot. It has no signing device or private draft reactor.

Two sessions can have the same pending ballot open. Each verifies the exact ballot independently. If clearing the packet returns `retry-conflict`, the [session](../ui/format2-voter/session.ts) reads the slot again. A successful read of an empty slot lets it finish with its verified receipt. A different pending packet stays untouched. A storage error keeps recovery open. The view receives only the result.

The [offline opening checker](../ui/opening/README.md) runs from a single HTML file. The [host](../ui/opening/host.tsx) reads the selected file locally and runs the public Lean verifier in a new worker. The [session](../ui/opening/session.ts) requires an explicit mode and two independent codes, clears the result on edits and ignores cancelled replies. The [view](../ui/opening/view.tsx) receives the file reference and checked display fields. The evidence bytes stay out of display state. Run `make wasm-opening-test` for the session and both browser engines.

The [offline receipt checker](../ui/receipt/README.md) accepts two trusted codes, a saved receipt and a final SVT1, SVX1 or SVU1 record. The [file host](../ui/local-files.ts) reads the first four bytes on request. For files over 16 MiB the session requires the SVU1 tag before reading the complete file, then checks its length and tag again. The upper bound for SVU1 is 82 MiB. The [session](../ui/receipt/session.ts) sends a local selector and the signed record into the verifier worker. Lean checks the record and returns the outcome for that one receipt. The session handles cancellation and stale responses. The view receives only the display fields.

The [offline comparison tool](../ui/compare/README.md) checks two signed records and can compare witness signing times against a window the reviewer supplies. It and the receipt checker each ship as one file. The [language buttons](../ui/components/language-switch.tsx) send a choice to the host, which switches between English and Spanish without reading site storage or starting a new verification. The view formats the same counts and times in the selected language. File names, source labels and signed identifiers stay unchanged.

The [Format 2 practice page](../ui/draft/README.md) uses the same session,
view and host split. It renders the authenticated presentation directly
from a local worker. The practice session keeps selections in memory,
retires the worker before editing and has no signing or submission port.
At finish, the host supplies a second bundled history to a new Lean worker.
The session compares the returned bytes with its original presentation.
Any change clears every answer and requires a new review. A failed refresh
stops practice. For a replacement credential, the session pauses with
no answers and waits for the voter to choose **Use new practice key**.
The host checks the fresh presentation against the exact bytes returned
by the Lean replacement check before showing a blank ballot. The view
never supplies the account or either history.

## Ballot numbers after a key change

A voter who replaces a key before casting a ballot still votes for the first time. The [hosted session](../ui/format2-voter/session.ts) reads the ballot number from the presentation Lean authenticates when checking the new key. It checks that number against the current ballot and the signed record. Reopening an assignment with a saved submission restores the recovery screen. The voter decides whether to check the record or resend the saved submission.

## The seam

The [hosted voter](../ui/format2-voter/session.ts) exposes typed actions and a state callback. Its `phase` field determines which actions are available. The [developer rehearsal](../scripts/dev/session.ts) uses the three functions in the [general session contract](../ui/session.ts).

- `state()` returns the state now.
- `send(intent)` takes what the person asked for. Its promise resolves with the state once everything the intent set off has finished, or once the logic has put a question to the person, whose answer is an intent of its own. It never rejects, because a failure is a state the person has to be shown. An intent that the screen in view does not offer, or that arrives while another is being carried out, changes nothing.
- `subscribe(listener)` reports every later state, including the ones in between such as "sending".

**State** is what the person can see.

1. It is plain data that survives JSON unchanged. No functions, class instances, dates, byte arrays or `undefined`. A time is a number of seconds. Bytes are text. Every field is always present, and `null` says that there is nothing.
2. The session supplies message codes. The hosted voter reports `phase: "mismatch"` and the view turns that into a sentence from the [catalogue](../ui/i18n/README.md). A count, a list and a time travel as they are, and the view writes the plural, the list and the date. A name that the election or the device supplies, such as a title, a choice or the name of a saved file, is data and travels as it is.
3. It holds only what is on screen. Keys, passphrases and the randomness of a ballot stay inside the session and never appear in a state. A sample state can therefore be kept in the repository and photographed. A screen that shows the person's choices has them in its state, so a real state stays on the person's device. It is never logged and never sent.
4. A question put to the person, progress, a problem at a field, where attention should go and whether leaving would lose something are all state. Every interface has to be able to show them, so none of them may live in one interface's code.
5. Use a closed set of screen names. The hosted voter shares one state shape across phases. The developer rehearsal uses a union tagged by `step` to distinguish the fields available before setup, during voting and after the count.

A session using the general contract can track these fields alongside the screen's own data.

- `visit` counts the screens shown. A view starts a screen afresh when it changes and forgets what it kept for itself.
- `busy` says that the controls are locked because an intent is being carried out. An intent that puts a question stays in hand until the answer arrives, so a state can be busy and hold a question. Once `send` has resolved, a state is busy only while such a question waits.
- A question is answered by one of two intents, to stay or to go ahead.
- A problem names the field it is about. When the person changes that field, the view sends an intent that says so and the logic withdraws the problem. A view never hides a problem by itself, because the screen would then disagree with the state.
- A failure that belongs to no field names the intent that failed. The view shows it beside the control that sends that intent, and at the top of the screen when that control is gone.
- Attention is a place and a turn. The turn rises with every call, so attention can be called to the same place twice.

**An intent** is what the person asked for.

1. Name the intent for the action the person wants. The rehearsal sends `{ type: "cast" }`.
2. It carries what the person typed. That can be a passphrase, so an intent is never logged. A file the person picked travels as a `Picked` reference. The host keeps the file and the logic reads it through a port.
3. Two kinds of intent come from no control. The host says that the page has opened or that the person went back or forward. The view says that a field with a problem was changed.

## Ports

Pass platform operations into the session through small typed interfaces. The [voter session](../ui/format2-voter/session.ts) asks its host to check and read the assignment, read the signature, retrieve witnessed history, run ballot operations, hash a request, save files and submit a signed ballot. The [browser host](../ui/format2-voter/app.tsx) connects these requests to workers, file readers and the network. Tests can supply fakes and inspect the order of calls.

Keep sensitive data out of the rendered state. Hiding the voter page clears the current screen. A signed ballot awaiting confirmation must survive a page reset. The [retry store](../ui/format2-voter/retry.ts) encrypts the signed submission and saves it before the network request. After a lost reply, the session offers two actions. **Check the record** sends only the public election identifiers. The [host](../scripts/dev/ballot.ts) gives the signed history and [saved packet](../ui/format2-voter/pending.ts) to Lean in a local worker. **Retry the same ballot** sends the original signed bytes again. A cast reply must end immediately after the saved position. A separate record check can verify a longer history. Both paths require an exact match at that position and successful removal of that version of the saved packet before showing the receipt.

For a single record check, [Lean](../SafeVote/Format2/Pending.lean) reports both what occupies the expected position and what the whole history establishes. For an `occupied` position, a matching tracker (`seen`), a different ballot with that account and revision (`displaced`) or a different current credential (`changed`) leads to the [review screen](../ui/format2-voter/README.md#if-your-saved-ballot-needs-review). The session stays in `retry` for an unresolved finding or a record ending at the saved head.

### Compare a second voting history

After a verified `pending` or `occupied` result the session keeps the first history, pins and finding alongside its one saved packet. It gives the verifier a temporary copy for each comparison and clears that copy when the call settles. A reset, confirmed fork or completed receipt clears the session’s packet. Only a verified recording permits removal from encrypted storage.

The view can request `compareHistory(file)` from either `retry` or `conflict`. The host reads a nonempty `.sva` file of at most 16 MiB. A [local worker](../wasm/README.md#compare-two-witnessed-histories) checks both histories against the same saved packet. The session requires the first report to match every field it kept and both reports to refer to the same position and revision.

For an observer’s signed file, the browser and voter terminal share `compareObserver(file, code)`. The [file reader](../ui/format2-voter/observer.ts) takes a separately supplied 64-character lowercase hexadecimal code and an `SVJ1` bundle. After the read, the session samples the host’s `nowSeconds()` clock. The [recency check](spec/observer-history.md#check-recency) receives the election pins, observer code, bundle and time policy. The saved ballot stays out of this check.

Both `recent` and `outside-window` authenticate the observer copy. The session compares the exact enclosed history locally and shows the time result only after that comparison succeeds. A failed import reports `unavailable` and preserves any earlier comparison. It never falls back to a plain history check.

Every successful comparison enters `conflict`, even if the second file matches exactly. This closes the retry store without deleting the ballot and offers no cast or receipt. The view gets the findings, relation and first differing position, with no packet bytes or tracker. A failed comparison restores the prior screen and any earlier comparison. Another file is compared with the original first history. A fork ends file selection and drops the comparison inputs except for the first signed history. The host can download a copy of those original bytes as `disputed-history.sva` until reset. No receipt, saved ballot or assignment data is added.

Closing the screen or hiding the page drops the in-memory comparison and invalidates late replies. Reopening the original assignment restores `retry` without sending the ballot. Starting a retry or another **Check the record** drops the old first history, even if the new request fails.

## Views

A view takes the state and the actions it can request. Text that is still being typed, an open disclosure and hover belong to the view. Anything that decides what happens next, or that must survive leaving the screen, belongs to the state.

The voter view passes an assignment file and code to `open`, a signature file to `sign` or a witnessed history file to `compareHistory`. Only the host reads the contents. An interface using `Picked` can instead pass a reference through an intent.

The logic can fill a field too, as when a code is read from a file. The state then holds the logic's text. The view takes it when the screen starts afresh and when the logic changes it, and otherwise keeps what the person typed.

Use stable test identifiers or accessible roles to find controls. Keep the test independent of copy and colour.

## Sample states and stories

Keep sample states synthetic and cover the screens and conditions worth inspecting. A story draws one sample state. A condition the view keeps for itself, such as an open disclosure or text in a field, can have a story that acts on the page after it is drawn.

The stories live in [ui/storybook](../ui/storybook/), a [Storybook](https://storybook.js.org) with its own locked packages that the shipped pages do not use. Stories whose title starts with `Components/` show one shared component. Every other story shows a whole screen.

The [voter stories](../ui/storybook/stories/voter/ballot.stories.tsx) render the same view as the hosted poll.

- Supply synthetic state and log only action names. The story never reads a file or records a choice.
- A decorator that returns markup or sets something up on the page is made with `createJSXDecorator` from `storybook-solidjs-vite`. The renderer runs such a decorator once for each time the story is put on the page. It runs any other decorator again on every update, and what that one set up is then set up twice.

## Where things live

The [Format 2 voter](../ui/format2-voter/README.md) separates the following responsibilities.

| Path | Holds |
| --- | --- |
| `ui/format2-voter/session.ts` | Display state, actions, ports and the rules for moving between screens. |
| `ui/format2-voter/view.tsx` | The controls for each phase. |
| `ui/format2-voter/assignment.ts`, `transport.ts` and `retry.ts` | Private file validation, network requests and encrypted retry storage. |
| `ui/format2-voter/app.tsx` | The browser host. |
| `ui/storybook/stories/voter/ballot.stories.tsx` | Sample states and their stories. |

The import and global access rules below apply to the rehearsal’s `session.ts` and `view.tsx` as well. Run `make check` to enforce them.

- A file under a `logic/` folder or a standalone `ui/*/session.ts` may not import SolidJS, a `.tsx` file, a component, the catalogue or a view. It may not name `document`, `window`, `fetch`, site storage, `crypto`, `Date` or a timer.
- A file under a `view/` folder, a standalone `ui/*/view.tsx`, the operator terminal or either organizer panel (`operation.tsx` and `setup-view.tsx`) can import session types. Runtime imports of the session, worker, host and transport are forbidden. It may not name `fetch`, site storage, `crypto`, `location`, `history` or `navigator`.

## Tests

| What is tested | Where | How |
| --- | --- | --- |
| Behaviour and security: what is saved before it is sent, what is checked before it is shown, what each failure leads to | Node tests of the logic with fake ports, in `make ui-test` | Send intents, then compare the states and the recorded calls. No browser. |
| Every screen: it draws, passes the accessibility rules and fits a 320 px window | `make screens-test` | Each story is opened in a browser. |
| The parts joined to real services | One or two browser journeys for each interface | The journey a person takes, start to finish. |

A test of an interface asserts behaviour, security or accessibility. It does not assert wording, layout or colour, so the design can keep changing without tests being rewritten. Wording is reviewed in the catalogue and in the pictures.

The [account session tests](../tests/test_account_session.ts) control the order of replies and check sign-in recovery. The [window event tests](../tests/test_account_events.ts) cover unavailable channels, cached pages and cleanup. The [account browser journey](../tests/test_organizer_account.ts) exercises passkeys, sign-out in another tab and session expiry without a notice. Chromium and WebKit exercise a simulated Google return with normal, blocked and dropped notices, without contacting Google or refocusing the original window.

The [setup session tests](../tests/test_setup_session.ts) cover account changes, duplicate submissions, late replies and missing or changed schedules. The [form tests](../tests/test_proposal_form.ts) check field order, label limits, independent drafts and exact UTC conversion. The [action tests](../tests/test_operation_session.ts) distinguish timing refusals from uncertain results. Run these in Node with `make organizer-session-test`.

The [organizer browser journey](../tests/test_organizer_review.ts) compares all four times on the dashboard and in the terminal, confirms approval after a lost reply without resubmitting and verifies the resulting roll in Lean. The [full poll journey](../tests/test_poll.ts) exercises the manual default.

The [open setup browser test](../tests/test_open_setup_page.ts) reloads the review and checks the question, counting method and three codes before approval. Its test host then enrolls the voters, closes the election with zero turnout and prepares the count. The same account confirms the count on the dashboard and downloads the file. Native Lean replay checks both zero totals against the original definition pin and election code.

The [voter session tests](../tests/test_hosted_voter_session.ts) check state and the order of calls through fake ports.

- The [assignment tests](../tests/test_assignment_code.ts) change the retry key, prior credential and witnessed history. A mismatch must stop before JSON parsing, key import or storage access.
- A failure while opening or preparing a ballot must leave no saved submission.
- The [session tests](../tests/test_hosted_voter_session.ts) require the browser to keep the signed bytes and withhold the receipt when the record ends too early, another entry occupies the position, or the check fails. They also cover a failed second file, a fork followed by another file selection, and a late comparison after reset. The [browser journey](../tests/format2-browser-voter.ts) loses two replies and exercises both recovery actions.
- [Transport checks](../tests/test_voter_transport.ts) exercise the request boundary. [Browser storage checks](../tests/test_voter_retry.ts) exercise encrypted retry across tabs.
- The [browser journey](../tests/format2-browser-voter.ts) transfers a request and signature between the real voter page and the test signer.

## Pictures

- `make screens` serves every story at `http://127.0.0.1:6006` and redraws as you edit.
- `make screens-test` builds the stories, checks each one and writes a phone and a desktop picture of it. Open `build/screens/index.html` to see them all.
- `make screens-test AGAINST=<folder of an earlier run>` also writes `build/screens/changes.html`, which shows each picture that changed beside the one it replaced. Copy `build/screens` aside before a change to have something to compare with.
- CI keeps the pictures of every run as the `screens` artifact.

The pictures are for people to look at. Nothing compares a picture with an expected one.

## Which interfaces follow this

The [master plan](../MASTER_PLAN.md) records the status of each interface. Check the session and host for the exact actions a view can request.
