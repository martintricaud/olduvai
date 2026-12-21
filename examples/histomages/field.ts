/** One property of every pixel (all brightnesses, say), treated as a single value. */
import { Range, type Allowed, type Rule } from "../../src/index";

export type Numbers = Float64Array;
const DECIDED = 1e-3, LOSS = 1e-6;

/** A range per pixel. In targets, NaN means "no wish for this pixel". */
export class Field implements Allowed<Numbers> {
  constructor(readonly lo: Numbers | null = null, readonly hi: Numbers | null = null, readonly empty = false) {}
  meet(o: Field): Field {
    if (this.empty || !o.lo) return this;
    if (o.empty || !this.lo) return o;
    const n = this.lo.length, lo = new Float64Array(n), hi = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let a = Math.max(this.lo[i]!, o.lo[i]!), b = Math.min(this.hi![i]!, o.hi![i]!);
      if (a > b) { if (a - b > 1e-9) return new Field(lo, hi, true); a = b = (a + b) / 2; }
      lo[i] = a; hi[i] = b;
    }
    return new Field(lo, hi);
  }
  /** The distance leaves out the pixels already decided, as `around` does. */
  nearest(x: Numbers) {
    if (!this.lo) return { value: x, distance: 0 };
    const value = new Float64Array(x.length); let distance = 0;
    for (let i = 0; i < x.length; i++) {
      value[i] = Math.min(Math.max(x[i]!, this.lo[i]!), this.hi![i]!);
      const d = Math.abs(value[i]! - x[i]!); if (d > distance && this.hi![i]! - this.lo[i]! >= DECIDED) distance = d;
    }
    return { value, distance };
  }
  /** Pixels that are already decided are left out: they have nothing more to give. */
  around(x: Numbers, r: number) {
    const n = x.length, lo = new Float64Array(n), hi = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const free = x[i] === x[i] && !(this.lo && this.hi![i]! - this.lo[i]! < DECIDED);
      lo[i] = free ? x[i]! - r : -Infinity; hi[i] = free ? x[i]! + r : Infinity;
    }
    return new Field(lo, hi);
  }
  /** The largest difference, over the pixels for which `b` asks for something. */
  distance(a: Numbers, b: Numbers) {
    let most = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i]! - b[i]!); if (d > most) most = d; }
    return most;
  }
  same(o: Field) {
    if (!this.lo || !o.lo) return this.lo === o.lo;
    for (let i = 0; i < this.lo.length; i++)
      if (Math.abs(this.lo[i]! - o.lo[i]!) > 1e-12 || Math.abs(this.hi![i]! - o.hi![i]!) > 1e-12) return false;
    return true;
  }
}

const clip = (x: number) => (x < 0 ? 0 : x > 255 ? 255 : x);
export const meanOf = (v: Numbers) => { let s = 0; for (const x of v) s += clip(x); return s / v.length; };

/** The average of what is shown. A pixel pushed past black or white counts as black or white. */
export const shownAverage = (average: string, field: string): Rule => ({
  id: "average", on: [average, field], narrow: ([m, f]: readonly any[]) => {
    if (!f.lo) return [new Range(0, 255), f];
    const n = f.lo.length, lo = new Float64Array(n), hi = new Float64Array(n);
    let sLo = 0, sHi = 0;
    for (let i = 0; i < n; i++) { sLo += clip(f.lo[i]); sHi += clip(f.hi[i]); }
    for (let i = 0; i < n; i++) {
      // Summing thousands of numbers loses a little precision, so the rule allows for it.
      const a = n * m.lo - (sHi - clip(f.hi[i])) - LOSS, b = n * m.hi - (sLo - clip(f.lo[i])) + LOSS;
      lo[i] = a > 255 + 1e-6 ? Infinity : a > 1e-9 ? Math.min(a, 255) : -Infinity;
      hi[i] = b < -1e-6 ? -Infinity : b < 255 - 1e-9 ? Math.max(b, 0) : Infinity;
    }
    return [new Range((sLo - LOSS) / n, (sHi + LOSS) / n), new Field(lo, hi)];
  },
});
