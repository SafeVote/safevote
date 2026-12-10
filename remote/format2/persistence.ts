import type { Head } from "./recording.ts";
export type Snapshot = Head & { history: Uint8Array };
export interface Slot {
  position: number;
  payload: Uint8Array;
  credential: Uint8Array;
  note: Uint8Array | null;
}
export interface Transaction {
  journal(stage: string): Promise<{ request: Uint8Array; response: Uint8Array } | undefined>;
  save(stage: string, request: Buffer, response: Buffer): Promise<void>;
  first(): Promise<Snapshot>;
  latest(): Promise<Snapshot>;
  at(position: number): Promise<Snapshot | undefined>;
  existing(payload: Buffer, credential: Buffer): Promise<Slot | undefined>;
  pending(): Promise<Slot | undefined>;
  frozen(): Promise<Head | undefined>;
  freeze(head: Head): Promise<void>;
  reserve(position: number, payload: Buffer, credential: Buffer): Promise<void>;
  commit(
    position: number,
    payload: Buffer,
    credential: Buffer,
    note: Buffer,
    next: Snapshot,
  ): Promise<void>;
}
export interface Persistence {
  // Serialize transactions for a single election, roll back on rejection.
  atomic<T>(fn: (tx: Transaction) => Promise<T>): Promise<T>;
  close(): void;
}
