// One session owns navigation for one page. A newer navigation or an
// invalidation from another window retires every older request and prompt.
import { isFields } from "../../fields.ts";

export type AccountState =
  | { readonly screen: "welcome"; readonly signedIn: false; readonly google: boolean }
  | { readonly screen: "dashboard"; readonly signedIn: true; readonly google: boolean }
  | {
      readonly screen: "code";
      readonly signedIn: true;
      readonly google: boolean;
      readonly reference: string;
    };

export interface AccountPorts {
  session(): Promise<unknown>;
  code(): Promise<string>;
  reference(): Promise<string>;
  notify(): void;
  passkey(create: boolean, current: () => boolean): Promise<void>;
  signOut(): Promise<void>;
}

export interface AccountSession {
  home(externalReturn?: boolean): Promise<void>;
  recheck(retire: () => void): Promise<void>;
  signIn(create: boolean): Promise<void>;
  signOut(): Promise<void>;
  myCode(): Promise<void>;
  dashboard(): void;
  recovery(code: string): readonly ("passkey" | "google")[];
  invalidate(): void;
  dispose(): void;
}

function sessionOf(value: unknown) {
  if (!isFields(value) || Object.keys(value).length !== 2) throw Error("invalid-response");
  const { signedIn, google } = value;
  if (typeof signedIn !== "boolean" || typeof google !== "boolean") throw Error("invalid-response");
  return { signedIn, google };
}

export function accountSession(
  registration: boolean,
  ports: AccountPorts,
  show: (state: AccountState) => void,
): AccountSession {
  let state: AccountState | undefined;
  let google = false;
  let owner: string | undefined;
  let checking = false;
  let generation = 0;
  let disposed = false;
  let pending: "signIn" | "signOut" | undefined;

  function display(next: AccountState) {
    state = Object.freeze(next);
    show(state);
  }
  function welcome() {
    owner = undefined;
    display({ screen: "welcome", signedIn: false, google });
  }
  function invalidate() {
    if (disposed) return;
    generation++;
    pending = undefined;
    welcome();
  }

  type Current = () => boolean;
  async function run(action: (current: Current) => Promise<void>, auth?: "signIn" | "signOut") {
    // A second action must not overtake a sign-out still in progress.
    // Explicit invalidation can always retire the whole page's work.
    if (disposed || pending === "signOut" || (auth === "signIn" && pending === auth)) return;
    const mine = ++generation;
    pending = auth;
    const current = () => mine === generation;
    try {
      await action(current);
    } catch (error) {
      if (current()) throw error;
    } finally {
      if (current()) {
        generation++;
        pending = undefined;
      }
    }
  }

  async function code(current: Current) {
    const reference = await ports.code();
    if (!current()) return;
    if (typeof reference !== "string" || !reference) throw Error("invalid-response");
    owner = reference;
    display({ screen: "code", signedIn: true, google, reference });
  }
  async function home(current: Current, externalReturn = false) {
    const active = sessionOf(await ports.session());
    if (!current()) return;
    google = active.google;
    if (!active.signedIn) {
      if (pending !== "signOut" || state?.google !== google) welcome();
      return;
    }
    // The redirect flag alone never establishes an account.
    if (externalReturn && google) ports.notify();
    if (registration) return code(current);
    const reference = await ports.reference();
    if (!current()) return;
    if (typeof reference !== "string" || !reference) throw Error("invalid-response");
    owner = reference;
    display({ screen: "dashboard", signedIn: true, google });
  }

  return {
    home: (externalReturn) => run((current) => home(current, externalReturn)),
    async recheck(retire) {
      // A notification may be blocked at either end. A read can retire
      // the current screen, never install a new account or repeat an action.
      if (disposed || !owner || pending || checking) return;
      const mine = generation;
      checking = true;
      try {
        if ((await ports.reference()) === owner) return;
      } catch (error) {
        // A transient connection failure says nothing about the session.
        // Each panel still checks ownership before and after an action.
        if (!(error instanceof Error && error.message === "sign-in-required")) return;
      } finally {
        checking = false;
      }
      if (!disposed && mine === generation) retire();
    },
    signIn(create) {
      return run(async (current) => {
        // A stale welcome page must reuse an account created in another tab.
        const alreadySignedIn = create && sessionOf(await ports.session()).signedIn;
        if (!current()) return;
        if (!alreadySignedIn) await ports.passkey(create, current);
        if (current()) await home(current);
      }, "signIn");
    },
    signOut() {
      return run(async (current) => {
        await ports.signOut();
        if (!current()) return;
        // Clear the code and any assigned panels even if the next read fails.
        welcome();
        if (current()) await home(current);
      }, "signOut");
    },
    async myCode() {
      if (state?.signedIn) await run(code);
    },
    dashboard() {
      if (disposed || registration || pending === "signOut" || !state?.signedIn) return;
      generation++;
      pending = undefined;
      display({ screen: "dashboard", signedIn: true, google });
    },
    recovery(error) {
      if (disposed || (error !== "sign-in-required" && error !== "fresh-sign-in-required"))
        return [];
      if (error === "sign-in-required") invalidate();
      // A successful sign-in always starts at home. Never replay an old action.
      return google ? ["passkey", "google"] : ["passkey"];
    },
    invalidate,
    dispose() {
      disposed = true;
      generation++;
      owner = undefined;
      state = undefined;
      pending = undefined;
    },
  };
}
