// Observer for the disposable public Wasm probe. Read only the 32-bit HACL
// context and bounded public operands supplied by the actual linked calls.
import assert from "node:assert/strict";
import { P } from "../tests/reference/group.ts";

const bytes = 128 * 4;
const radix = 1n << 4096n;
const r2 = (radix * radix) % P;

function separate(x: number, size: number, y: number, length: number) {
  assert(x + size <= y || y + length <= x, "field overlap");
}

export function fieldProbe(memory: () => WebAssembly.Memory) {
  let owner = 0;
  let modulus = 0;
  let square = 0;
  let pending:
    | { op: number; a: number; b: number; out: number; left: bigint; right: bigint }
    | undefined;
  let calls = [0, 0, 0, 0, 0];

  function valid(address: number, size: number) {
    assert(
      address > 0 && address % 4 === 0 && address + size <= memory().buffer.byteLength,
      "field extent",
    );
  }

  function value(address: number) {
    valid(address, bytes);
    const view = new DataView(memory().buffer, address, bytes);
    let n = 0n;
    for (let i = bytes - 8; i >= 0; i -= 8) n = (n << 64n) + view.getBigUint64(i, true);
    return n;
  }

  function context(ctx: number) {
    assert.equal(ctx, owner, "field owner");
    valid(ctx, 16);
    const view = new DataView(memory().buffer, ctx, 16);
    assert.equal(view.getUint32(0, true), 128);
    assert.equal(view.getUint32(4, true), modulus);
    assert.equal(view.getUint32(12, true), square);
    assert.equal(value(modulus), P);
    assert.equal(value(square), r2);
    assert.equal(BigInt.asUintN(32, 1n + P * BigInt(view.getUint32(8, true))), 0n);
  }

  function outsideContext(ptr: number) {
    valid(ptr, bytes);
    separate(ptr, bytes, owner, 16);
    separate(ptr, bytes, modulus, bytes);
    separate(ptr, bytes, square, bytes);
  }

  return {
    imports: {
      modulus(len: number, n: number): void {
        assert.equal(len, 128, "field width");
        assert.equal(value(n), P);
      },
      init(len: number, n: number, ctx: number): void {
        assert.equal(owner, 0, "context initialized twice");
        assert.equal(len, 128);
        assert.equal(value(n), P);
        valid(ctx, 16);
        const view = new DataView(memory().buffer, ctx, 16);
        owner = ctx;
        modulus = view.getUint32(4, true);
        square = view.getUint32(12, true);
        separate(ctx, 16, modulus, bytes);
        separate(ctx, 16, square, bytes);
        separate(modulus, bytes, square, bytes);
        outsideContext(n);
        context(ctx);
      },
      before(op: number, ctx: number, a: number, b: number, out: number): void {
        assert.equal(pending, undefined);
        assert(op >= 0 && op <= 4);
        context(ctx);
        outsideContext(out);
        if (op !== 1) {
          outsideContext(a);
          separate(a, bytes, out, bytes);
        } else assert.equal(a, 0);
        if (op === 2) {
          outsideContext(b);
          separate(b, bytes, out, bytes);
          separate(a, bytes, b, bytes);
        } else assert.equal(b, 0);
        const left = a ? value(a) : 0n;
        const right = b ? value(b) : 0n;
        assert(left < P && right < P, "unreduced operand");
        pending = { op, a, b, out, left, right };
      },
      after(): void {
        assert(pending);
        const { op, a, b, out, left, right } = pending;
        context(owner);
        if (a) assert.equal(value(a), left);
        if (b) assert.equal(value(b), right);
        const result = value(out);
        assert(result < P, "unreduced result");
        switch (op) {
          case 0:
            assert.equal(result, (left * radix) % P);
            break;
          case 1:
            assert.equal(result, radix % P);
            break;
          case 2:
            assert.equal((result * radix) % P, (left * right) % P);
            break;
          case 3:
            assert.equal((result * radix) % P, (left * left) % P);
            break;
          case 4:
            assert.equal((result * radix) % P, left);
            break;
        }
        calls[op] = (calls[op] ?? 0) + 1;
        pending = undefined;
      },
    },
    counts(): number[] {
      assert.equal(pending, undefined);
      const result = calls;
      calls = [0, 0, 0, 0, 0];
      return result;
    },
  };
}
