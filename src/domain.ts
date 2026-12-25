/**
 * Domains: the set of numbers a value belongs to, and how a drag moves through that set.
 * A numeric target declares one. A displacement instrument reads its chart; the target applies `into`
 * to what the instrument computes, because the instrument does not know the set.
 */
import { clamp } from './chart';
import type { Chart } from './chart';

/** The pixels of drag that cover a bounded domain, or one turn of a cyclic one. */
export const DOMAIN_TRACK = 200;

export type Domain = {
  readonly name: string;
  /** The member that stands for `v`. A second application changes nothing. */
  readonly into: (v: number) => number;
  /** How far a value moves per pixel of drag. A bound is infinite where the domain has no end. */
  readonly chart: Chart<number>;
};

/** Whether `v` belongs to the domain. */
export const member = (domain: Domain, v: number): boolean => Number.isFinite(v) && domain.into(v) === v;

const additive = (step: number, bounds: readonly [number, number]): Chart<number> => ({
  toPixel: (v) => v / step,
  fromPixel: (px) => px * step,
  bounds,
});

/** Every real number. A pixel of drag adds `step`. */
export const reals = (step = 1): Domain => ({
  name: 'reals',
  into: (v) => v,
  chart: additive(step, [-Infinity, Infinity]),
});

/** The reals from `min` up. A pixel of drag adds `step`. */
export const atLeast = (min: number, step = 1): Domain => ({
  name: `reals from ${min}`,
  into: (v) => Math.max(min, v),
  chart: additive(step, [min, Infinity]),
});

/** The reals from `min` to `max`. A drag of equal length adds an equal amount; `track` pixels cover the interval. */
export const interval = (min: number, max: number, track = DOMAIN_TRACK): Domain => ({
  name: `reals from ${min} to ${max}`,
  into: (v) => clamp(min, max, v),
  chart: additive((max - min) / track, [min, max]),
});

/**
 * The reals from `min` to `max`, for a quantity compared by ratio (a scale, a speed). `min` must be
 * positive. A drag of equal length multiplies by an equal factor; `track` pixels cover the interval.
 */
export const ratio = (min: number, max: number, track = DOMAIN_TRACK): Domain => {
  const rate = Math.log(max / min) / track;
  return {
    name: `ratios from ${min} to ${max}`,
    into: (v) => clamp(min, max, v),
    chart: {
      toPixel: (v) => Math.log(v / min) / rate,
      fromPixel: (px) => min * Math.exp(px * rate),
      bounds: [min, max],
    },
  };
};

/** The integers of `of`. A drag moves by the chart of `of`; `into` rounds. */
export const whole = (of: Domain): Domain => {
  const [lowest, highest] = [Math.ceil(of.chart.bounds[0]), Math.floor(of.chart.bounds[1])];
  return {
    name: `whole ${of.name}`,
    into: (v) => clamp(lowest, highest, Math.round(v)),
    chart: of.chart,
  };
};

/** The integers modulo `n`. A drag past `n - 1` continues from 0; `track` pixels make one turn. */
export const cyclic = (n: number, track = DOMAIN_TRACK): Domain => ({
  name: `integers modulo ${n}`,
  into: (v) => ((Math.round(v) % n) + n) % n,
  chart: additive(n / track, [-Infinity, Infinity]),
});

/**
 * The reals from 0 up to `period`, excluded: a drag past `period` continues from 0. `track` pixels make one turn.
 * For hues and for angles shown modulo a turn.
 */
export const cyclicReals = (period: number, track = DOMAIN_TRACK): Domain => ({
  name: `reals modulo ${period}`,
  into: (v) => {
    const rest = v % period;
    // Adding `period` to a tiny negative rest can round to `period` itself; the second `%` brings it to 0.
    return rest < 0 ? (rest + period) % period : rest;
  },
  chart: additive(period / track, [-Infinity, Infinity]),
});

/** Every real number, for an angle that keeps its count of turns. `track` pixels add `period`. */
export const turns = (period: number, track = DOMAIN_TRACK): Domain => ({
  name: `reals, ${period} per turn`,
  into: (v) => v,
  chart: additive(period / track, [-Infinity, Infinity]),
});

/**
 * The integers from 0 to `n - 1`: the indices of a finite ordered set of `n` options, such as a dropdown's.
 * `oneOf(2)` is the boolean domain, with 0 for false. `into` rounds and stops at both ends; `track` pixels
 * go from the first index to the last.
 */
export const oneOf = (n: number, track = DOMAIN_TRACK): Domain => ({
  name: `one of ${n}`,
  into: (v) => clamp(0, n - 1, Math.round(v)),
  // A set of one option has no distance to cover; a step of 1 / track keeps the chart invertible.
  chart: additive(Math.max(n - 1, 1) / track, [0, n - 1]),
});
