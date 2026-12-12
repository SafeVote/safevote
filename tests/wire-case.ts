// A complete verifier invocation using retained public inputs.
export interface WireCase {
  id: string;
  args: string[];
  input: Buffer;
  refusal?: string;
}
