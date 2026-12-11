// Control the order of account replies without a browser or a live authenticator.
import assert from "node:assert/strict";
import {
  accountSession,
  type AccountPorts,
  type AccountState,
} from "../remote/organizer/logic/account.ts";

const welcome = { screen: "welcome", signedIn: false, google: true };
const dashboard = { screen: "dashboard", signedIn: true, google: true };
const code = (reference: string) => ({ ...dashboard, screen: "code", reference });

function harness(registration = false) {
  const events: AccountState[] = [];
  const calls: string[] = [];
  const host = { signedIn: false, google: true, account: "first" };
  const ports: AccountPorts = {
    async session() {
      calls.push("session");
      return { signedIn: host.signedIn, google: host.google };
    },
    async reference() {
      if (!host.signedIn) throw Error("sign-in-required");
      return host.account;
    },
    notify() {
      calls.push("notify");
    },
    async code() {
      calls.push("code");
      return host.account;
    },
    async passkey(create, current) {
      assert(current());
      calls.push(create ? "create" : "signIn");
      host.signedIn = true;
    },
    async signOut() {
      calls.push("signOut");
      host.signedIn = false;
    },
  };
  const session = accountSession(registration, ports, (state) => {
    assert(Object.isFrozen(state));
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
    events.push(state);
  });
  return { session, events, calls, host, ports, latest: () => events.at(-1) };
}

{
  const { session, latest, calls } = harness();
  await session.home();
  assert.deepEqual(latest(), welcome);
  await session.myCode();
  session.dashboard();
  assert.deepEqual(calls, ["session"]);
  assert.deepEqual(latest(), welcome);
  await Promise.all([session.signIn(true), session.signIn(true)]);
  assert.deepEqual(calls, ["session", "session", "create", "session"]);
  assert.deepEqual(latest(), dashboard);
  const owner = latest();
  await session.home();
  assert.deepEqual(latest(), dashboard);
  assert.notEqual(latest(), owner); // A new dashboard must retire earlier callbacks.
  await session.myCode();
  assert.deepEqual(latest(), code("first"));
  session.dashboard();
  assert.deepEqual(latest(), dashboard);
  await Promise.all([session.signOut(), session.signOut()]);
  assert.deepEqual(calls.slice(-3), ["code", "signOut", "session"]);
  assert.deepEqual(latest(), welcome);
}

{
  // Another tab already created an account. Do not create a second one.
  const { session, calls, latest, host } = harness(true);
  await session.home();
  host.signedIn = true;
  await session.signIn(true);
  assert.deepEqual(calls, ["session", "session", "session", "code"]);
  assert.deepEqual(latest(), code("first"));
  session.dashboard();
  assert.deepEqual(latest(), code("first"));
  await session.signOut();
  assert.deepEqual(latest(), welcome);
}

for (const google of [true, false]) {
  const { session, calls, latest, host, ports } = harness();
  host.google = google;
  host.signedIn = true;
  await session.home();
  await session.myCode();
  const before = latest();
  const recover = google ? ["passkey", "google"] : ["passkey"];
  assert.deepEqual(session.recovery("connection"), []);
  assert.deepEqual(session.recovery("fresh-sign-in-required"), recover);
  assert.equal(latest(), before);
  assert.deepEqual(session.recovery("sign-in-required"), recover);
  assert.deepEqual(latest(), { ...welcome, google });
  const passkey = ports.passkey.bind(ports);
  ports.passkey = async () => {
    throw Error("cancelled");
  };
  await assert.rejects(session.signIn(false), /cancelled/);
  assert.deepEqual(latest(), { ...welcome, google });
  ports.passkey = passkey;
  host.account = "second";
  await session.signIn(false);
  assert.deepEqual(latest(), { ...dashboard, google });
  // Recovery starts at the landing page. Never reopen the previous private code.
  assert.deepEqual(calls, ["session", "code", "signIn", "session"]);
}

for (const response of [
  null,
  {},
  { signedIn: true },
  { signedIn: "yes", google: false },
  { signedIn: true, google: false, account: "extra" },
]) {
  const { session, ports, events } = harness(true);
  ports.session = async () => response;
  await assert.rejects(session.home(), /invalid-response/);
  assert.deepEqual(events, []);
}

{
  const { session, host, latest, ports } = harness();
  host.signedIn = true;
  await session.home();
  await session.myCode();
  ports.session = async () => {
    throw Error("connection");
  };
  await assert.rejects(session.signOut(), /connection/);
  assert.deepEqual(latest(), welcome);
}

{
  const { session, host, latest } = harness();
  host.signedIn = true;
  await session.home();
  host.account = "";
  await assert.rejects(session.myCode(), /invalid-response/);
  assert.deepEqual(latest(), dashboard);
}

// Signing out retires the in-flight code read immediately. Other navigation
// must not interrupt the sign-out while the server is still processing it.
{
  const { session, host, ports, events, calls } = harness();
  host.signedIn = true;
  await session.home();
  const read = Promise.withResolvers<string>();
  const exit = Promise.withResolvers<void>();
  ports.code = () => {
    calls.push("code");
    return read.promise;
  };
  ports.signOut = async () => {
    calls.push("signOut");
    await exit.promise;
    host.signedIn = false;
  };
  const delayed = session.myCode();
  const signingOut = session.signOut();
  read.resolve("first");
  await delayed;
  await session.myCode();
  session.dashboard();
  await session.home();
  await session.signIn(false);
  assert.deepEqual(calls, ["session", "code", "signOut"]);
  assert.deepEqual(events, [dashboard]);
  exit.resolve();
  await signingOut;
  assert.deepEqual(events, [dashboard, welcome]);
  assert.deepEqual(calls, ["session", "code", "signOut", "session"]);
}

// A sign-out reply from the old account must not clear the newer session.
{
  const { session, host, ports, events, latest, calls } = harness();
  host.signedIn = true;
  await session.home();
  const pending = Promise.withResolvers<void>();
  ports.signOut = () => pending.promise;
  const delayed = session.signOut();
  session.invalidate();
  host.account = "second";
  await session.home();
  await session.myCode();
  const count = events.length;
  pending.resolve();
  await delayed;
  assert.equal(events.length, count);
  assert.deepEqual(latest(), code("second"));
  assert.deepEqual(calls, ["session", "session", "code"]);
}

// The newer identity must win, even when the superseded read fails last.
for (const failed of [false, true]) {
  const { session, ports, host, events, latest } = harness(true);
  const older = Promise.withResolvers<unknown>();
  const read = ports.session.bind(ports);
  ports.session = () => older.promise;
  const delayed = session.home();
  ports.session = read;
  host.signedIn = true;
  host.account = "second";
  await session.home();
  assert.deepEqual(latest(), code("second"));
  const count = events.length;
  if (failed) older.reject(Error("sign-in-required"));
  else older.resolve({ signedIn: false, google: false });
  await delayed;
  assert.equal(events.length, count);
}

for (const registration of [false, true]) {
  for (const failed of [false, true]) {
    const { session, ports, host, events, latest } = harness(registration);
    host.signedIn = true;
    if (!registration) await session.home();
    const older = Promise.withResolvers<string>();
    const entered = Promise.withResolvers<void>();
    const read = ports.code.bind(ports);
    ports.code = () => {
      entered.resolve();
      return older.promise;
    };
    const delayed = registration ? session.home() : session.myCode();
    await entered.promise;
    session.invalidate();
    assert.deepEqual(latest(), welcome);
    host.account = "second";
    ports.code = read;
    await session.home();
    if (!registration) await session.myCode();
    assert.deepEqual(latest(), code("second"));
    const count = events.length;
    if (failed) older.reject(Error("sign-in-required"));
    else older.resolve("first");
    await delayed;
    assert.equal(events.length, count);
  }
}

{
  const { session, ports, calls, latest } = harness();
  const wait = Promise.withResolvers<unknown>();
  ports.session = () => wait.promise;
  const delayed = session.signIn(true);
  session.invalidate();
  wait.resolve({ signedIn: false, google: true });
  await delayed;
  assert.deepEqual(calls, []);
  assert.deepEqual(latest(), { ...welcome, google: false });
}

for (const retire of ["dispose", "invalidate", "recover"] as const) {
  const { session, ports, calls, events } = harness();
  await session.home();
  const prompt = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<() => boolean>();
  ports.passkey = (_create, current) => {
    entered.resolve(current);
    return prompt.promise;
  };
  const delayed = session.signIn(false);
  const current = await entered.promise;
  assert(current());
  if (retire === "recover") session.recovery("sign-in-required");
  else session[retire]();
  assert(!current());
  const count = events.length;
  if (retire === "recover") prompt.reject(Error("cancelled"));
  else prompt.resolve();
  await delayed;
  assert.equal(events.length, count);
  assert.deepEqual(calls, ["session"]);
}

// A redirect flag is only a reason to notify once the server confirms
// an active session with the provider configured.
for (const registration of [false, true]) {
  const { session, calls, host, latest, ports } = harness(registration);
  await session.home(true);
  host.google = false;
  host.signedIn = true;
  await session.home(true);
  assert(!calls.includes("notify"));
  host.google = true;
  await session.home(true);
  await session.home();
  assert.equal(calls.filter((call) => call === "notify").length, 1);
  const active = latest();
  const retire = () => session.invalidate();
  await session.recheck(retire);
  assert.equal(latest(), active);
  const read = ports.reference.bind(ports);
  ports.reference = async () => {
    throw Error("connection");
  };
  await session.recheck(retire);
  assert.equal(latest(), active);
  const delayed = Promise.withResolvers<string>();
  let attempts = 0;
  ports.reference = () => {
    attempts++;
    return delayed.promise;
  };
  const stale = session.recheck(retire);
  await session.recheck(retire);
  assert.equal(attempts, 1);
  ports.reference = read;
  host.account = "second";
  await session.home();
  delayed.resolve("third");
  await stale;
  assert.deepEqual(latest(), registration ? code("second") : dashboard);
  host.account = "third";
  await session.recheck(retire);
  assert.deepEqual(latest(), welcome);
  await session.home();
  host.signedIn = false;
  await session.recheck(retire);
  assert.deepEqual(latest(), welcome);
  ports.reference = async () => {
    attempts++;
    return "third";
  };
  await session.recheck(retire);
  session.dispose();
  await session.recheck(retire);
  assert.equal(attempts, 1, "retired page made a background request");
}

console.log(
  "Account navigation and sign-in recovery discard superseded sessions and private codes.",
);
