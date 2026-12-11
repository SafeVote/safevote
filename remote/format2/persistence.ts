import type { Head, Pins } from "./recording.ts";
import type { ClosePair, ClosePrimary, CloseStage } from "./close-custody.ts";
export interface CloseBinding {
  readonly id: string;
  readonly reservationId: string;
  readonly historyDigest: string;
  readonly head: Head;
  readonly pins: Pins;
}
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
  slotAt?(position: number): Promise<Slot | undefined>;
  existing(payload: Buffer, credential: Buffer): Promise<Slot | undefined>;
  pending(): Promise<Slot | undefined>;
  frozen(): Promise<Head | undefined>;
  // All three operations persist the highest observed time under the write
  // lock. A false decision must commit before the caller reports refusal.
  observeWindow(action: "reserve" | "freeze", pending: boolean): Promise<boolean>;
  freeze(head: Head): Promise<boolean>;
  // Guarded writes require an independently committed cutoff and intent.
  freezeGuarded?(head: Head): Promise<void>;
  bindClose?(binding: CloseBinding): Promise<void>;
  closeRows?(binding: CloseBinding): Promise<ClosePrimary>;
  saveClose?(binding: CloseBinding, stage: CloseStage, pair: ClosePair): Promise<void>;
  reserve(position: number, payload: Buffer, credential: Buffer): Promise<boolean>;
  commit(
    position: number,
    payload: Buffer,
    credential: Buffer,
    note: Buffer,
    next: Snapshot,
  ): Promise<void>;
}
// Compare under the primary lock before work, then advance independently
// before committing. A primary rollback after the second write stops service.
export type RetainClock = (prior: number, next: number) => Promise<void>;
export interface Persistence {
  // Serialize transactions for a single election, roll back on rejection.
  atomic<T>(fn: (tx: Transaction) => Promise<T>, retainClock?: RetainClock): Promise<T>;
  close(): void;
}
