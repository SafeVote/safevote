/* A device-local, opt-in shortcut. This credential never reaches the identity
   service. User verification and PRF are both required, with no silent downgrade. */
const implementation = (() => {
  "use strict";
  const B = SafeVoteBox,
    W = SafeVoteWeb;
  const { need, random, utf8 } = B;
  const format = "SafeVote/device-vault/1";
  const available = () =>
    !!(
      globalThis.isSecureContext &&
      globalThis.PublicKeyCredential &&
      navigator.credentials &&
      globalThis.indexedDB &&
      (location.hostname === "localhost" ||
        (location.protocol === "https:" && /[a-z]/i.test(location.hostname)))
    );
  function storage<T>(pin: string, action: (store: IDBObjectStore, key: string) => IDBRequest<T>) {
    need(/^[0-9a-f]{64}$/.test(pin), "passkey-mismatch");
    return new Promise<T>((resolve, reject) => {
      const db = indexedDB.open("safevote.device", 1);
      db.onupgradeneeded = () => db.result.createObjectStore("keys");
      db.onerror = () => reject(Error("passkey-unavailable"));
      db.onsuccess = () => {
        const tx = db.result.transaction("keys", "readwrite");
        const request = action(tx.objectStore("keys"), pin);
        tx.oncomplete = () => {
          db.result.close();
          resolve(request.result);
        };
        tx.onabort = () => {
          db.result.close();
          reject(Error("passkey-unavailable"));
        };
      };
    });
  }
  type SavedKey = {
    id: Uint8Array;
    iv: Uint8Array;
    salt: Uint8Array;
    box: Awaited<ReturnType<typeof B.protect>>;
  };
  const read = (pin: string) => storage<SavedKey | undefined>(pin, (s, k) => s.get(k));
  const has = async (pin) => available() && !!(await read(pin).catch(() => null));
  const forget = (pin) => storage(pin, (s, k) => s.delete(k));
  async function prf(record) {
    const { id, salt } = record;
    let assertion;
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
    need(assertion && W.hex(new Uint8Array(assertion.rawId)) === W.hex(id), "passkey-mismatch");
    const bytes = assertion.getClientExtensionResults()?.prf?.results?.first;
    need(bytes?.byteLength === 32, "passkey-unsupported");
    return new Uint8Array(bytes);
  }
  function translate(err) {
    if (err.name === "NotAllowedError" || err.name === "AbortError")
      return Error("passkey-cancelled");
    if (err.name === "NotSupportedError" || err.name === "SecurityError")
      return Error("passkey-unsupported");
    return Error("passkey-unavailable");
  }
  async function wrapKey(pin, record) {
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
  async function save(pin, _title, file, password) {
    need(available(), "passkey-unsupported");
    W.raw(pin, 32);
    let created;
    try {
      created = await navigator.credentials.create({
        publicKey: {
          rp: { id: location.hostname, name: "SafeVote · Voting key" },
          user: {
            id: random(32),
            name: "Voting key " + pin.slice(0, 8),
            displayName: "Voting key " + pin.slice(0, 8),
          },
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
    need(created?.getClientExtensionResults()?.prf?.enabled === true, "passkey-unsupported");
    const record = { id: new Uint8Array(created.rawId), salt: random(32), iv: random(12) };
    const { aes, params } = await wrapKey(pin, record);
    const box = await B.protect(file, password, aes, params);
    // add() never overwrites another voter's key on a shared device.
    await storage(pin, (s, k) => s.add({ ...record, box }, k));
  }
  async function unlock(pin) {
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
  var SafeVoteVault: typeof implementation;
}
globalThis.SafeVoteVault = implementation;
export {};
