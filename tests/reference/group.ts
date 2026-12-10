// Public ElectionGuard parameters for the signed fixture generator and shuffle experiments.
import { readFileSync } from "node:fs";
import { modPow } from "../mod-pow.ts";
import { fieldsOf, parse, textOf } from "../helpers.ts";

const context = parse(
  readFileSync(new URL("../../examples/eg-context.json", import.meta.url), "utf8"),
);
const group = fieldsOf(context);

export const P: bigint = BigInt("0x" + textOf(group["p"]));
export const Q: bigint = BigInt("0x" + textOf(group["q"]));
export const G: bigint = BigInt("0x" + textOf(group["g"]));
export const pow = (base: bigint, exponent: bigint): bigint => modPow(base, exponent, P);
