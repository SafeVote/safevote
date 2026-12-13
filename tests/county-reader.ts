// Bounded access to the county history and matrix without loading all ballot parts.
import assert from "node:assert/strict";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

class Reader {
  size: number;
  position = 0;
  fd: number;
  constructor(path: string, maximum: number) {
    this.fd = openSync(path, "r");
    try {
      const stat = fstatSync(this.fd);
      assert(stat.isFile() && stat.size <= maximum, "oversized file");
      this.size = stat.size;
    } catch (error) {
      closeSync(this.fd);
      throw error;
    }
  }

  read(n: number): Buffer {
    assert(n <= this.size - this.position, "short file");
    const result = Buffer.allocUnsafe(n);
    let got = 0;
    while (got < n) {
      const count = readSync(this.fd, result, got, n - got, this.position + got);
      assert(count > 0, "unexpected EOF");
      got += count;
    }
    this.position += n;
    return result;
  }

  word(): number {
    return this.read(4).readUInt32BE();
  }
  frame(maximum: number): Buffer {
    const n = this.word();
    assert(n > 0 && n <= maximum, "invalid frame size");
    return this.read(n);
  }
}

export function withReader<T>(path: string, maximum: number, use: (reader: Reader) => T): T {
  const reader = new Reader(path, maximum);
  try {
    return use(reader);
  } finally {
    closeSync(reader.fd);
  }
}
