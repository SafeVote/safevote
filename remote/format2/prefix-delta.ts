// The first history is literal. Each later row starts with the copy count
// and reconstructed size, followed by (literal size, prior offset, copy size)
// and its literal bytes for each copy, then the final literal. All integers
// are unsigned big-endian words. Zero copies stores a self-contained literal.
// This codec knows nothing about the contents. Lean checks the restored bytes.
export const historyLimit: number = 16 * 1024 * 1024;
const header = 8;
export const deltaLimit: number = historyLimit + header;
const block = 4096;
const maxCopies = 32;

function checkHistory(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > historyLimit)
    throw Error("invalid-prefix");
}

function words(...values: number[]) {
  const bytes = Buffer.alloc(4 * values.length);
  values.forEach((value, i) => bytes.writeUInt32BE(value, 4 * i));
  return bytes;
}

// Index at most 4096 aligned blocks. A six-byte key fits exactly in a JS
// number. Prefer the earliest anchor and always compare the actual bytes.
// Failed probes consume a linear comparison budget even on colliding keys.
function compact(prior: Buffer, history: Buffer): Buffer | undefined {
  if (prior.length < block || history.length < block) return undefined;
  const anchors = new Map<number, number>();
  for (let offset = 0; offset <= prior.length - block; offset += block) {
    const key = prior.readUIntBE(offset, 6);
    if (!anchors.has(key)) anchors.set(key, offset);
  }
  const parts: Buffer[] = [];
  let failures = 2 * Math.ceil(history.length / block);
  let copies = 0;
  let start = 0;
  let i = 0;
  while (i <= history.length - block) {
    const offset = anchors.get(history.readUIntBE(i, 6));
    if (offset === undefined) {
      i++;
      continue;
    }
    if (!prior.subarray(offset, offset + block).equals(history.subarray(i, i + block))) {
      if (--failures === 0) return undefined;
      i++;
      continue;
    }
    if (++copies > maxCopies) return undefined;
    let left = offset;
    while (i > start && left > 0 && prior[left - 1] === history[i - 1]) {
      i--;
      left--;
    }
    let right = offset + block;
    let end = i + (right - left);
    while (right < prior.length && end < history.length && prior[right] === history[end]) {
      right++;
      end++;
    }
    parts.push(words(i - start, left, right - left), history.subarray(start, i));
    start = end;
    i = end;
  }
  if (!copies) return undefined;
  return Buffer.concat([words(copies, history.length), ...parts, history.subarray(start)]);
}

export function encodeDelta(prior: Buffer | undefined, history: Buffer): Buffer {
  checkHistory(history);
  if (prior === undefined) return Buffer.from(history);
  checkHistory(prior);
  return compact(prior, history) ?? Buffer.concat([words(0, history.length), history]);
}

export function decodeDelta(prior: Buffer | undefined, stored: Uint8Array): Buffer {
  if (prior === undefined) {
    checkHistory(stored);
    return Buffer.from(stored);
  }
  checkHistory(prior);
  if (!(stored instanceof Uint8Array) || stored.length < header || stored.length > deltaLimit)
    throw Error("invalid-prefix");
  const data = Buffer.from(stored.buffer, stored.byteOffset, stored.byteLength);
  const count = data.readUInt32BE(0);
  const size = data.readUInt32BE(4);
  if (count > maxCopies || !size || size > historyLimit) throw Error("invalid-prefix");
  const parts: Buffer[] = [];
  let at = header;
  let remaining = size;
  for (let i = 0; i < count; i++) {
    if (at + 12 > data.length) throw Error("invalid-prefix");
    const literal = data.readUInt32BE(at);
    const offset = data.readUInt32BE(at + 4);
    const length = data.readUInt32BE(at + 8);
    at += 12;
    if (
      at + literal > data.length ||
      length < block ||
      offset + length > prior.length ||
      literal + length > remaining
    )
      throw Error("invalid-prefix");
    parts.push(data.subarray(at, at + literal), prior.subarray(offset, offset + length));
    remaining -= literal + length;
    at += literal;
  }
  if (data.length - at !== remaining) throw Error("invalid-prefix");
  parts.push(data.subarray(at));
  const history = Buffer.concat(parts, size);
  if (!encodeDelta(prior, history).equals(data)) throw Error("invalid-prefix");
  return history;
}
