// Read one regular file by descriptor. Refuse links, oversized input and changes in length.
import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";

export function readBoundedFile(path: string, limit: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size < 1 || info.size > limit) throw Error("invalid-file");
    const data = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < data.length) {
      const n = readSync(fd, data, offset, data.length - offset, null);
      if (!n) throw Error("short-read");
      offset += n;
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, null)) throw Error("long-read");
    return data;
  } finally {
    closeSync(fd);
  }
}
