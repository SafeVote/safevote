// Run with the verified kit Node before Lean is available. Stream multi-GiB
// tar files to the extractor without buffering an entire release in memory.
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";

const path = process.argv[2];
if (!path || process.argv.length !== 3) throw Error("Expected one toolchain archive");
const archive = createReadStream(path, { highWaterMark: 1 << 20 });
const decoder = createZstdDecompress({ chunkSize: 1 << 20 });
await pipeline(archive, decoder, process.stdout);
// The decoder can finish at a valid frame and skip trailing garbage.
if (decoder.bytesWritten !== archive.bytesRead) throw Error("Unconsumed toolchain archive data");
