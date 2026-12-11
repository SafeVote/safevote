// Browser ports for organizer account navigation and the setup panel.
import { isFields } from "../fields.ts";
import { accountEvents } from "./account-events.ts";
import { accountSession, type AccountSession, type AccountState } from "./logic/account.ts";

type Guard<T> = (value: unknown) => value is T;
const isText = (value: unknown): value is string => typeof value === "string";
const isReference = (value: unknown): value is { reference: string } =>
  isFields(value) && isText(value["reference"]);
const isRedirect = (value: unknown): value is { url: string } =>
  isFields(value) && isText(value["url"]);
// The browser’s own WebAuthn parser validates the option fields.
const isCreationOptions = (value: unknown): value is PublicKeyCredentialCreationOptionsJSON =>
  isFields(value);
const isRequestOptions = (value: unknown): value is PublicKeyCredentialRequestOptionsJSON =>
  isFields(value);

async function failure(res: Response): Promise<string> {
  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    // A proxy or crash can answer without a JSON body. WebKit reports that with a
    // DOMException of the same name, which is not a SyntaxError object.
    if (
      error instanceof SyntaxError ||
      (error instanceof DOMException && error.name === "SyntaxError")
    )
      return "failed";
    throw error;
  }
  if (!isFields(data)) return "failed";
  if (isText(data["error"]) && data["error"]) return data["error"];
  if (isText(data["code"]) && data["code"]) return data["code"];
  return "failed";
}
async function send(path: string, body?: unknown): Promise<Response> {
  const init: RequestInit = { cache: "no-store", credentials: "same-origin" };
  if (path === "/manage/reference") init.signal = AbortSignal.timeout(10000);
  if (body !== undefined)
    Object.assign(init, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (cause) {
    // No reply at all: the device is offline or the service is down.
    if (cause instanceof TypeError) throw Error("connection", { cause });
    throw cause;
  }
  // The portal answers its own limits with this code. A proxy in front of it can
  // answer 429 by itself, with no code at all.
  if (res.status === 429) throw Error("slow-down");
  if (!res.ok) throw Error(await failure(res));
  return res;
}
/** A request whose reply carries nothing this page reads. */
async function post(path: string, body: unknown): Promise<void> {
  await send(path, body);
}
async function api<T>(path: string, expect: Guard<T>, body?: unknown): Promise<T> {
  const parsed = await request(path, body);
  if (!expect(parsed)) throw Error("invalid-response");
  return parsed;
}

export async function request(path: string, body?: unknown): Promise<unknown> {
  return (await send(path, body)).json();
}
async function readReference(path: string) {
  const { reference } = await api(path, isReference);
  if (!reference) throw Error("invalid-response");
  return reference;
}
export function accountReference(): Promise<string> {
  return readReference("/manage/reference");
}
/**
 * A password manager can answer a passkey request with an object of its own,
 * so ask for the one member used here and not for the browser’s class.
 */
const serializable = (credential: object): credential is { toJSON: () => unknown } =>
  "toJSON" in credential && typeof credential.toJSON === "function";
/** Create or use a passkey and let the server open a session for it. */
async function ceremony(create: boolean, current: () => boolean, notify: () => void) {
  const PK = globalThis.PublicKeyCredential;
  if (!PK?.parseCreationOptionsFromJSON || !PK?.parseRequestOptionsFromJSON || !PK.prototype.toJSON)
    throw Error("no-passkeys");
  const prefix = "/manage/auth/passkey/";
  let credential;
  try {
    if (create) {
      const options = await api(prefix + "generate-register-options", isCreationOptions);
      if (!current()) return;
      credential = await navigator.credentials.create({
        publicKey: PK.parseCreationOptionsFromJSON(options),
      });
    } else {
      const options = await api(prefix + "generate-authenticate-options", isRequestOptions);
      if (!current()) return;
      credential = await navigator.credentials.get({
        publicKey: PK.parseRequestOptionsFromJSON(options),
      });
    }
  } catch (cause) {
    // The person closed the prompt, or no passkey for this site is at hand.
    if (cause instanceof DOMException && cause.name === "NotAllowedError")
      throw Error(create ? "cancelled-create" : "cancelled", { cause });
    throw cause;
  }
  if (!current()) return;
  if (credential === null) throw Error(create ? "cancelled-create" : "cancelled");
  if (!serializable(credential)) throw Error("no-passkeys");
  const serialized: unknown = credential.toJSON();
  if (!isFields(serialized)) throw Error("no-passkeys");
  const { clientExtensionResults: _, ...proof } = serialized;
  await post(
    prefix + (create ? "verify-registration" : "verify-authentication"),
    create ? { response: proof, createSession: true } : { response: proof },
  );
  notify();
}

export function createAccountHost(
  registration: boolean,
  show: (state: AccountState) => void,
  reset: () => void,
): AccountSession & { googleSignIn(): Promise<void> } {
  let generation = 0;
  function retire() {
    generation++;
    reset();
    session.invalidate();
  }
  const events = accountEvents(retire);
  const session = accountSession(
    registration,
    {
      session: () => request("/manage/session"),
      reference: accountReference,
      notify: events.notify,
      code: () => readReference("/manage/account-code"),
      passkey: (create, current) => ceremony(create, current, events.notify),
      async signOut() {
        await post("/manage/auth/sign-out", {});
        events.notify();
      },
    },
    show,
  );

  const timer = setInterval(() => {
    if (!document.hidden) void session.recheck(retire);
  }, 5000);

  async function googleSignIn() {
    const mine = generation;
    const response = await api("/manage/auth/sign-in/social", isRedirect, {
      provider: "google",
      callbackURL: location.origin + location.pathname + "#signin=complete",
      errorCallbackURL: location.origin + "/manage/auth/error" + (registration ? "/register" : ""),
    });
    if (mine !== generation) return;
    let url: URL;
    try {
      url = new URL(response.url);
    } catch {
      throw Error("invalid-redirect");
    }
    if (url.origin !== "https://accounts.google.com" || url.username || url.password)
      throw Error("invalid-redirect");
    location.assign(url.href);
  }

  return {
    ...session,
    googleSignIn,
    dispose() {
      generation++;
      clearInterval(timer);
      session.dispose();
      events.close();
    },
  };
}
