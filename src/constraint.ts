/**
 * Constraints between values, and how they settle.
 *
 * Each value has a set of allowed values. A rule relates some values: given what is still allowed for
 * each, it says what it leaves allowed. A wish asks a value to be as near as possible to a target.
 * Settling first narrows every set by the rules, then grants the wishes by rank, from the highest.
 * Wishes of equal rank give way together, by the same amount.
 * Every value also wishes to stay where it was, at rank 0 unless `stay` says otherwise.
 */

/** The values still allowed for one variable. */
export interface Allowed<T = any> {
  readonly empty: boolean;
  meet(other: Allowed<T>): Allowed<T>;
  /**
   * The allowed value nearest to `v`, and its distance from `v`: the smallest `r` for which `around(v, r)`
   * leaves something allowed here. A value with many parts leaves out, in both, the parts already decided.
   */
  nearest(v: T): { readonly value: T; readonly distance: number };
  /** The values within distance `r` of `v`. */
  around(v: T, r: number): Allowed<T>;
  same(other: Allowed<T>): boolean;
  /** How far apart two values are, whatever this set allows. A part of `b` that asks for nothing does not count. */
  distance(a: T, b: T): number;
}

const tolerance = (...xs: readonly number[]): number => 1e-12 * Math.max(1, ...xs.filter(Number.isFinite).map(Math.abs));

/** The numbers from `lo` to `hi`. */
export class Range implements Allowed<number> {
  constructor(
    readonly lo = -Infinity,
    readonly hi = Infinity,
  ) {}
  static only(v: number): Range {
    return new Range(v, v);
  }
  get empty(): boolean {
    return this.lo > this.hi + tolerance(this.lo, this.hi);
  }
  meet(other: Range): Range {
    const lo = Math.max(this.lo, other.lo);
    const hi = Math.min(this.hi, other.hi);
    // Bounds that cross only by rounding are one number, not a contradiction.
    return lo > hi && lo - hi <= tolerance(lo, hi) ? Range.only((lo + hi) / 2) : new Range(lo, hi);
  }
  nearest(v: number): { readonly value: number; readonly distance: number } {
    const value = Math.min(Math.max(v, this.lo), this.hi);
    return { value, distance: Math.abs(value - v) };
  }
  around(v: number, r: number): Range {
    return new Range(v - r, v + r);
  }
  same(other: Range): boolean {
    const equal = (a: number, b: number): boolean => a === b || Math.abs(a - b) <= tolerance(a, b) / 100;
    return equal(this.lo, other.lo) && equal(this.hi, other.hi);
  }
  distance(a: number, b: number): number {
    return Math.abs(a - b);
  }
}

/** `v` modulo `period`, in [0, period). The arithmetic of `cyclicReals` in domain.ts. */
const wrap = (v: number, period: number): number => {
  const rest = v % period;
  // Adding `period` to a tiny negative rest can round to `period` itself; the second `%` brings it to 0.
  return rest < 0 ? (rest + period) % period : rest;
};

/**
 * The reals modulo `period`, such as hues: a value moved past `period` continues from 0.
 * `new Cyclic(period)` is the whole circle. `from` and `length` give an arc of it, the numbers from `from`
 * going up by `length`; settling makes arcs when it looks for values near a wish.
 *
 * Two arcs whose common part would be two pieces are not covered: their `meet` is empty, so settling
 * refuses or gives way further than needed. This needs two arcs that together are longer than the circle.
 * One hand on a value and the value's wish to stay never make such arcs.
 */
export class Cyclic implements Allowed<number> {
  readonly from: number;
  readonly length: number;
  constructor(
    readonly period: number,
    from = 0,
    length = period,
  ) {
    const whole = length >= period;
    this.from = whole ? 0 : wrap(from, period);
    this.length = whole ? period : length;
  }
  get whole(): boolean {
    return this.length >= this.period;
  }
  get empty(): boolean {
    return this.length < -tolerance(this.period);
  }
  /**
   * A `Range` shorter than the period is wrapped into it as an arc; a longer one allows every number
   * modulo the period. Another `Cyclic` must have the same period.
   */
  meet(other: Allowed<number>): Cyclic {
    if (other instanceof Range) {
      if (other.empty) return new Cyclic(this.period, 0, -Infinity);
      const length = Math.max(0, other.hi - other.lo);
      return length >= this.period ? this : this.common(new Cyclic(this.period, other.lo, length));
    }
    if (other instanceof Cyclic && other.period === this.period) return this.common(other);
    throw new Error(`a Cyclic set of period ${this.period} meets only a Range or a Cyclic set of the same period`);
  }
  /** The arc common to this one and `other`, or an empty set if the common part is empty or in two pieces. */
  private common(other: Cyclic): Cyclic {
    const { period } = this;
    if (this.empty || other.empty) return new Cyclic(period, 0, -Infinity);
    if (other.whole) return this;
    if (this.whole) return other;
    const slack = tolerance(period);
    const start = wrap(other.from - this.from, period);
    const pieces: (readonly [number, number])[] = [];
    if (start <= this.length + slack) pieces.push([start, Math.min(this.length, start + other.length)]);
    // The part of `other` that continues past `period` starts again at 0.
    if (start + other.length - period >= -slack) pieces.push([0, Math.min(this.length, start + other.length - period)]);
    const joined =
      pieces.length === 2 && pieces[1][1] >= pieces[0][0] - slack
        ? [[0, Math.max(pieces[0][1], pieces[1][1])] as const]
        : pieces;
    if (joined.length !== 1) return new Cyclic(period, 0, -Infinity);
    const [[lo, hi]] = joined;
    // Ends that cross only by rounding are one number, as in `Range.meet`.
    return hi < lo ? new Cyclic(period, this.from + (lo + hi) / 2, 0) : new Cyclic(period, this.from + lo, hi - lo);
  }
  nearest(v: number): { readonly value: number; readonly distance: number } {
    const value = wrap(v, this.period);
    const offset = wrap(value - this.from, this.period);
    if (this.whole || offset <= this.length) return { value, distance: 0 };
    const toEnd = offset - this.length;
    const toStart = this.period - offset;
    return toStart < toEnd
      ? { value: this.from, distance: toStart }
      : { value: wrap(this.from + this.length, this.period), distance: toEnd };
  }
  around(v: number, r: number): Cyclic {
    return new Cyclic(this.period, v - r, 2 * r);
  }
  same(other: Allowed<number>): boolean {
    if (!(other instanceof Cyclic) || other.period !== this.period) return false;
    if (this.empty || other.empty) return this.empty === other.empty;
    const close = tolerance(this.period) / 100;
    return Math.abs(this.length - other.length) <= close && this.distance(this.from, other.from) <= close;
  }
  /** The shorter way round the circle. */
  distance(a: number, b: number): number {
    const d = wrap(a - b, this.period);
    // `wrap` can give -0, which `Math.abs` turns into 0.
    return Math.abs(Math.min(d, this.period - d));
  }
}

export type Rule = {
  readonly id: string;
  readonly on: readonly string[];
  /**
   * What the rule leaves allowed for each value of `on`, in that order. It must keep every combination
   * of values that satisfies the rule, and must not leave more allowed when it is given less.
   */
  readonly narrow: (allowed: readonly any[]) => readonly Allowed[];
  /**
   * Whether the values satisfy the rule. Needed only by a rule whose `narrow` concludes nothing while
   * its values are not known exactly: settling could otherwise end on values that break it.
   */
  readonly holds?: (values: readonly any[]) => boolean;
};

export type Wish = { readonly on: string; readonly target: any; readonly rank: number };

export type Constrained = {
  readonly values: Readonly<Record<string, any>>;
  readonly allowed: Readonly<Record<string, Allowed>>;
  readonly rules: readonly Rule[];
  /** The rank of each value's wish to stay. A value with a lower rank is computed from the others. */
  readonly stay?: Readonly<Record<string, number>>;
};

export type Settled =
  | { readonly ok: true; readonly values: Readonly<Record<string, any>> }
  | { readonly ok: false; readonly why: string };

type Sets = ReadonlyMap<string, Allowed>;

/** Applies the rules until no set shrinks. Returns the sets, or the rule that left nothing allowed. */
const narrowAll = (
  uses: ReadonlyMap<string, readonly Rule[]>,
  start: Sets,
  from: Iterable<Rule>,
): { readonly sets: Sets } | { readonly clash: string } => {
  const sets = new Map(start);
  const queue = new Set(from);
  for (let left = 20_000; queue.size > 0 && left > 0; left--) {
    const [rule] = queue;
    queue.delete(rule);
    const next = rule.narrow(rule.on.map((id) => sets.get(id)!));
    for (const [i, id] of rule.on.entries()) {
      const before = sets.get(id)!;
      const after = before.meet(next[i]);
      if (after.empty) return { clash: rule.id };
      if (after.same(before)) continue;
      sets.set(id, after);
      for (const other of uses.get(id)!) if (other !== rule) queue.add(other);
    }
  }
  return { sets };
};

const FURTHEST = 1e12;

export const settle = (state: Constrained, wishes: readonly Wish[] = []): Settled => {
  const ids = Object.keys(state.values);
  const uses = new Map(ids.map((id): [string, readonly Rule[]] => [id, state.rules.filter((rule) => rule.on.includes(id))]));
  const touching = (some: readonly Wish[]): readonly Rule[] => some.flatMap((wish) => uses.get(wish.on)!);

  const first = narrowAll(uses, new Map(ids.map((id) => [id, state.allowed[id]])), state.rules);
  if ('clash' in first) return { ok: false, why: `nothing is left allowed by "${first.clash}"` };
  let sets = first.sets;

  const all: readonly Wish[] = [
    ...wishes,
    ...ids.map((id) => ({ on: id, target: state.values[id], rank: state.stay?.[id] ?? 0 })),
  ];
  const ranks = [...new Set(all.map((wish) => wish.rank))].sort((a, b) => b - a);

  for (const rank of ranks) {
    let group = all.filter((wish) => wish.rank === rank);
    while (group.length > 0) {
      const within = (give: number): Sets | undefined => {
        const tight = new Map(sets);
        for (const { on, target } of group) {
          const before = tight.get(on)!;
          const after = before.meet(before.around(target, give));
          if (after.empty) return undefined;
          tight.set(on, after);
        }
        const out = narrowAll(uses, tight, touching(group));
        return 'clash' in out ? undefined : out.sets;
      };

      // The smallest amount by which the whole group must give way. It is at least what the sets impose.
      const least = group.reduce((most, { on, target }) => Math.max(most, sets.get(on)!.nearest(target).distance), 0);
      let found = within(least);
      if (found === undefined) {
        let lo = least;
        let hi = Math.max(1, 2 * least);
        for (found = within(hi); found === undefined; found = within(hi)) {
          lo = hi;
          hi *= 2;
          if (hi > FURTHEST) return { ok: false, why: 'no solution was found' };
        }
        for (let i = 0; i < 80 && hi - lo > 1e-10 * Math.max(1, hi); i++) {
          const mid = (lo + hi) / 2;
          const tried = within(mid);
          if (tried === undefined) lo = mid;
          else [hi, found] = [mid, tried];
        }
        // A little slack, so that rounding does not close the solution again.
        found = within(hi + 1e-9 * Math.max(1, hi)) ?? found;
      }

      // The wishes that gave way the most are decided. The others may need to give less.
      const granted = found;
      const given = new Map(group.map((wish) => [wish, granted.get(wish.on)!.nearest(wish.target).distance]));
      const most = [...given.values()].reduce((a, b) => Math.max(a, b), 0);
      const decided = group.filter((wish) => given.get(wish)! >= most - 1e-7 * Math.max(1, most));
      const next = new Map(sets);
      for (const { on } of decided) next.set(on, next.get(on)!.meet(granted.get(on)!));
      const out = narrowAll(uses, next, touching(decided));
      if ('clash' in out) return { ok: false, why: `"${out.clash}" could not be satisfied` };
      sets = out.sets;
      group = group.filter((wish) => !decided.includes(wish));
    }
  }
  const values = Object.fromEntries(ids.map((id) => [id, sets.get(id)!.nearest(state.values[id]).value]));
  const broken = state.rules.find((rule) => rule.holds?.(rule.on.map((id) => values[id])) === false);
  return broken === undefined ? { ok: true, values } : { ok: false, why: `"${broken.id}" could not be satisfied` };
};

/** `b` is `a` plus `offset`. */
export const equal = (id: string, a: string, b: string, offset = 0): Rule => ({
  id,
  on: [a, b],
  narrow: ([x, y]: readonly Range[]) => [
    new Range(y.lo - offset, y.hi - offset),
    new Range(x.lo + offset, x.hi + offset),
  ],
});

/** `hi` is at least `gap` above `lo`. */
export const above = (id: string, lo: string, hi: string, gap: number): Rule => ({
  id,
  on: [lo, hi],
  narrow: ([x, y]: readonly Range[]) => [new Range(-Infinity, y.hi - gap), new Range(x.lo + gap, Infinity)],
});

/**
 * `b` is `forward(a)` and `a` is `backward(b)`, where `a` and `b` each stand for one or more values.
 * It concludes only when one side is known, which is all an arbitrary bijection allows. A hand that asks
 * for values the other rules exclude is therefore refused, and not stopped at the nearest possible ones.
 */
export const bijection = (
  id: string,
  a: readonly string[],
  b: readonly string[],
  forward: (a: readonly number[]) => readonly number[],
  backward: (b: readonly number[]) => readonly number[],
): Rule => {
  const known = (some: readonly Range[]): readonly number[] | undefined =>
    some.every((x) => x.hi - x.lo <= tolerance(x.lo, x.hi)) ? some.map((x) => (x.lo + x.hi) / 2) : undefined;
  const free = (some: readonly string[]): readonly Range[] => some.map(() => new Range());
  return {
    id,
    on: [...a, ...b],
    narrow: (allowed: readonly Range[]) => {
      const x = known(allowed.slice(0, a.length));
      const y = known(allowed.slice(a.length));
      return [
        ...(y === undefined ? free(a) : backward(y).map((v) => Range.only(v))),
        ...(x === undefined ? free(b) : forward(x).map((v) => Range.only(v))),
      ];
    },
    holds: (values: readonly number[]) =>
      forward(values.slice(0, a.length)).every((v, i) => Math.abs(v - values[a.length + i]) <= 1e-6 * Math.max(1, Math.abs(v))),
  };
};
