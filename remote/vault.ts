/* A device-local, opt-in shortcut. This credential never reaches the identity
   service. User verification and PRF are both required, with no silent downgrade. */
import type { Bytes } from "../ui/web/verifier.ts";
import type { Credential, Need, ProtectedCredential } from "./protocol.ts";

/**
 * What a phone or password manager lists the passkey under. The voter client
 * supplies both from its message catalogue. Neither is a secret or an input
 * to any key.
 */
export interface PasskeyNames {
  /** The name of the service that asks for the passkey. */
  readonly service: string;
  /** The name of this passkey among the others kept for the site. */
  readonly account: string;
}

/** The `SafeVoteVault` global: a voter key wrapped under a passkey's PRF output. */
export interface DeviceVault {
  /** Whether this origin and browser can offer a passkey-protected key at all. */
  readonly available: () => boolean;
  readonly has: (pin: string) => Promise<boolean>;
  /** Creates a passkey and stores the key file rewrapped under it. */
  readonly save: (
    pin: string,
    names: PasskeyNames,
    file: unknown,
    password: string,
  ) => Promise<void>;
  readonly forget: (pin: string) => Promise<undefined>;
  readonly unlock: (pin: string) => Promise<Credential>;
}

/** What IndexedDB holds for one election on this device. */
interface SavedKey {
  id: Bytes;
  iv: Bytes;
  salt: Bytes;
  box: ProtectedCredential;
}

const format = "SafeVote/device-vault/1";
/** An older or embedded browser leaves a missing feature undefined or null. */
const present = (feature: unknown): boolean => feature !== undefined && feature !== null;
const available = (): boolean =>
  present(globalThis.PublicKeyCredential) &&
  present(navigator.credentials) &&
  present(globalThis.indexedDB) &&
  globalThis.isSecureContext &&
  (location.hostname === "localhost" ||
    (location.protocol === "https:" && /[a-z]/i.test(location.hostname)));
/**
 * A password manager can answer a passkey request with an object of its own,
 * so test for the two members used here and not for the browser’s class.
 */
const isPasskey = (credential: unknown): credential is PublicKeyCredential =>
  typeof credential === "object" &&
  credential !== null &&
  "rawId" in credential &&
  "getClientExtensionResults" in credential &&
  typeof credential.getClientExtensionResults === "function";
/** The extension results, which such an object may leave out. */
const extensionResults = (
  credential: PublicKeyCredential,
): AuthenticationExtensionsClientOutputs => {
  const results: AuthenticationExtensionsClientOutputs | undefined =
    credential.getClientExtensionResults();
  return results ?? {};
};
const isBytes = (x: unknown): x is Bytes =>
  x instanceof Uint8Array && x.buffer instanceof ArrayBuffer;
// IndexedDB returns whatever an earlier page version stored, so check it before use.
const isSavedKey = (x: unknown): x is SavedKey =>
  typeof x === "object" &&
  x !== null &&
  "id" in x &&
  isBytes(x.id) &&
  "iv" in x &&
  isBytes(x.iv) &&
  "salt" in x &&
  isBytes(x.salt) &&
  "box" in x &&
  typeof x.box === "object" &&
  x.box !== null &&
  "wrapped" in x.box &&
  x.box.wrapped instanceof ArrayBuffer &&
  "publicPart" in x.box &&
  x.box.publicPart instanceof ArrayBuffer &&
  "iv" in x.box &&
  isBytes(x.box.iv);
function translate(err: unknown): Error {
  const name = typeof err === "object" && err !== null && "name" in err ? err.name : undefined;
  if (name === "NotAllowedError" || name === "AbortError") return Error("passkey-cancelled");
  if (name === "NotSupportedError" || name === "SecurityError") return Error("passkey-unsupported");
  return Error("passkey-unavailable");
}

const implementation: DeviceVault = (() => {
  "use strict";
  const B = SafeVotePlatform,
    W = SafeVoteWeb;
  const { random, utf8 } = B;
  const need: Need = B.need;
  function storage<T>(pin: string, action: (store: IDBObjectStore, key: string) => IDBRequest<T>) {
    need(/^[0-9a-f]{64}$/.test(pin), "passkey-mismatch");
    return new Promise<T>((resolve, reject) => {
      const db = indexedDB.open("safevote.device", 1);
      db.addEventListener("upgradeneeded", () => db.result.createObjectStore("keys"));
      db.addEventListener("error", () => reject(Error("passkey-unavailable")));
      db.addEventListener("success", () => {
        const tx = db.result.transaction("keys", "readwrite");
        const request = action(tx.objectStore("keys"), pin);
        tx.addEventListener("complete", () => {
          db.result.close();
          resolve(request.result);
        });
        tx.addEventListener("abort", () => {
          db.result.close();
          reject(Error("passkey-unavailable"));
        });
      });
    });
  }
  async function read(pin: string): Promise<SavedKey | undefined> {
    const saved = await storage<unknown>(pin, (s, k) => s.get(k));
    need(saved === undefined || isSavedKey(saved), "passkey-mismatch");
    return saved;
  }
  const has = async (pin: string) => available() && !!(await read(pin).catch(() => null));
  const forget = (pin: string) => storage(pin, (s, k) => s.delete(k));
  async function prf(record: Pick<SavedKey, "id" | "salt">): Promise<Bytes> {
    const { id, salt } = record;
    let assertion: globalThis.Credential | null;
    try {
      assertion = await navigator.credentials.get({
        publicKey: {
          challenge: random(32),
          rpId: location.hostname,
          userVerification: "required",
          allowCredentials: [{ type: "public-key", id }],
          timeout: 60000,
          extensions: { prf: { eval: { first: salt } } },
        },
      });
    } catch (err) {
      throw translate(err);
    }
    need(
      isPasskey(assertion) && W.hex(new Uint8Array(assertion.rawId)) === W.hex(id),
      "passkey-mismatch",
    );
    const bytes = extensionResults(assertion).prf?.results?.first;
    need(bytes?.byteLength === 32, "passkey-unsupported");
    return ArrayBuffer.isView(bytes)
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice()
      : new Uint8Array(bytes);
  }
  async function wrapKey(
    pin: string,
    record: Pick<SavedKey, "id" | "salt" | "iv">,
  ): Promise<{ aes: CryptoKey; params: AesGcmParams }> {
    const output = await prf(record);
    try {
      const material = await crypto.subtle.importKey("raw", output, "HKDF", false, ["deriveKey"]);
      const info = utf8(JSON.stringify([format, location.origin, pin, W.hex(record.id)]));
      const aes = await crypto.subtle.deriveKey(
        { name: "HKDF", hash: "SHA-256", salt: record.salt, info },
        material,
        { name: "AES-GCM", length: 256 },
        false,
        ["wrapKey", "unwrapKey", "encrypt", "decrypt"],
      );
      return { aes, params: { name: "AES-GCM", additionalData: info, iv: record.iv } };
    } finally {
      output.fill(0);
    }
  }
  async function save(
    pin: string,
    names: PasskeyNames,
    file: unknown,
    password: string,
  ): Promise<void> {
    need(available(), "passkey-unsupported");
    W.raw(pin, 32);
    let created: globalThis.Credential | null;
    try {
      created = await navigator.credentials.create({
        publicKey: {
          rp: { id: location.hostname, name: names.service },
          user: { id: random(32), name: names.account, displayName: names.account },
          challenge: random(32),
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
          ],
          timeout: 60000,
          attestation: "none",
          authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
          extensions: { prf: {} },
        },
      });
    } catch (err) {
      throw translate(err);
    }
    need(
      isPasskey(created) && extensionResults(created).prf?.enabled === true,
      "passkey-unsupported",
    );
    const record = { id: new Uint8Array(created.rawId), salt: random(32), iv: random(12) };
    const { aes, params } = await wrapKey(pin, record);
    const box = await B.protect(file, password, aes, params);
    // add() never overwrites another voter's key on a shared device.
    await storage(pin, (s, k) => s.add({ ...record, box }, k));
  }
  async function unlock(pin: string): Promise<Credential> {
    need(available(), "passkey-unsupported");
    const record = await read(pin);
    need(record, "passkey-missing");
    const { aes, params } = await wrapKey(pin, record);
    try {
      const { box } = record;
      const voter = W.hex(
        new Uint8Array(await crypto.subtle.decrypt({ ...params, iv: box.iv }, aes, box.publicPart)),
      );
      const key = await crypto.subtle.unwrapKey(
        "pkcs8",
        box.wrapped,
        aes,
        params,
        { name: "RSA-PSS", hash: "SHA-256" },
        false,
        ["sign"],
      );
      W.rsaBytes(voter);
      return { voter, key };
    } catch {
      throw Error("passkey-mismatch");
    }
  }
  return Object.freeze({ available, has, save, forget, unlock });
})();

declare global {
  var SafeVoteVault: DeviceVault;
}
globalThis.SafeVoteVault = implementation;
