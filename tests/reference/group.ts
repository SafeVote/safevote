// Public ElectionGuard parameters for the signed fixture generator and shuffle experiments.
import { readFileSync } from "node:fs";
import { modPow } from "../mod-pow.ts";
import { at, itemsOf, parse, textOf } from "../helpers.ts";

const context = parse(
  readFileSync(new URL("../../examples/eg-context.json", import.meta.url), "utf8"),
);
const group = at(context, 2, 1);
const joined = (value: unknown): bigint => BigInt("0x" + itemsOf(value).map(textOf).join(""));

export const P: bigint = joined(at(group, 0));
export const Q: bigint = BigInt("0x" + textOf(at(group, 1)));
export const G: bigint = joined(at(group, 2));
export const pow = (base: bigint, exponent: bigint): bigint => modPow(base, exponent, P);
