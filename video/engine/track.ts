// One animated number over time. A track is a resting value followed by moves, and can be
// asked for its value at any second, in any order. Nothing here touches the page.
import type { Ease } from "./ease.ts";

type Move = {
  readonly start: number;
  readonly end: number;
  from: number;
  readonly to: number;
  readonly ease: Ease;
};

/** The value of one property of one element at every moment of a shot. */
export class Track {
  private rest: number;
  private moves: Move[] = [];

  constructor(rest: number) {
    this.rest = rest;
  }

  /** Sets the value held before the first move. */
  hold(value: number): void {
    this.rest = value;
    this.settle();
  }

  /**
   * Moves from whatever the value is at `start` to `to`, over `seconds`. Moves may be added
   * in any order. One that starts while another is under way takes over from where it is.
   */
  move(start: number, seconds: number, to: number, ease: Ease): void {
    this.moves.push({ start, end: start + Math.max(seconds, 0), from: 0, to, ease });
    this.settle();
  }

  // Each move starts from the value the earlier moves give at its start.
  private settle(): void {
    const ordered = this.moves.toSorted((a, b) => a.start - b.start);
    this.moves = [];
    for (const move of ordered) {
      move.from = this.at(move.start);
      this.moves.push(move);
    }
  }

  /** The value at `time` seconds. */
  at(time: number): number {
    let value = this.rest;
    for (const move of this.moves) {
      if (time < move.start) break;
      value =
        time >= move.end
          ? move.to
          : move.from +
            (move.to - move.from) * move.ease((time - move.start) / (move.end - move.start));
    }
    return value;
  }
}
