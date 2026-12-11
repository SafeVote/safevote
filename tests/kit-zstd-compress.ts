// Create miniature tar.zst fixtures for test_kit_toolchain.py.
import { pipeline } from "node:stream/promises";
import { createZstdCompress } from "node:zlib";

await pipeline(process.stdin, createZstdCompress(), process.stdout);
