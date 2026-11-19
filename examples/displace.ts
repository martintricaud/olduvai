/**
 * Displace, the simplest displacement instrument: while the button is down on a target, the target's
 * value follows the pointer. Carried over from `displacement-techniques-sandbox/packages/instrument`.
 * It is written twice, once for each kind of port a substrate can offer.
 */
import type { Chart } from '../src/chart';
import type { Instrument } from '../src/instrument';
import { ABSENT, present } from '../src/machine';
import type { Addressed, Grip } from '../src/substrate';

/** A point in screen pixels: `x` along the target's axis, `y` across it. */
export type Pt = { readonly x: number; readonly y: number };

/** What is under the instrument at a press: the environment resolves it and puts it in the input. */
export type NumericTarget = { readonly name: string; readonly chart: Chart<number>; readonly value: number };

export type DisplaceInput =
  | { readonly kind: 'move'; readonly p: Pt }
  | { readonly kind: 'press'; readonly target: NumericTarget | null }
  | { readonly kind: 'release' };

/**
 * `p` is the pointer. `held` is the target under the pointer at the press, or null;
 * `offset` is the distance from the target's pixel to the pointer at the press.
 */
export type DisplaceAttrs = {
  readonly p: Pt;
  readonly held: { readonly name: string; readonly chart: Chart<number>; readonly offset: number } | null;
};

const INITIAL: DisplaceAttrs = { p: { x: 0, y: 0 }, held: null };

const hold = (attrs: DisplaceAttrs, target: NumericTarget | null): DisplaceAttrs => ({
  ...attrs,
  held: target && { name: target.name, chart: target.chart, offset: attrs.p.x - target.chart.toPixel(target.value) },
});

export const engaged = (attrs: DisplaceAttrs): boolean => attrs.held !== null;

/**
 * For a held substrate. It begins at the press, and at each move sends "the value under the pointer,
 * minus the offset of the press". That command sets the value, which is why the substrate must be held:
 * two such commands do not commute.
 */
export const displaceHeld: Instrument<DisplaceInput, DisplaceAttrs, Addressed<Grip<(value: number) => number>>> = {
  initial: INITIAL,
  transfer: (input, attrs) => {
    switch (input.kind) {
      case 'move': {
        const { held } = attrs;
        const next = { ...attrs, p: input.p };
        if (held === null) return [next, ABSENT];
        const value = held.chart.fromPixel(input.p.x - held.offset);
        return [next, present({ to: held.name, effect: { kind: 'apply', command: () => value } })];
      }
      case 'press': {
        const next = hold(attrs, input.target);
        return [next, next.held === null ? ABSENT : present({ to: next.held.name, effect: { kind: 'begin' } })];
      }
      case 'release':
        return [
          { ...attrs, held: null },
          attrs.held === null ? ABSENT : present({ to: attrs.held.name, effect: { kind: 'end' } }),
        ];
    }
  },
};

/**
 * For a merged substrate. At each move it sends the difference of the chart's value between the two
 * pointer positions. Differences add up, so two instruments can move one substrate at once.
 */
export const displaceMerged: Instrument<DisplaceInput, DisplaceAttrs, Addressed<number>> = {
  initial: INITIAL,
  transfer: (input, attrs) => {
    switch (input.kind) {
      case 'move': {
        const { held } = attrs;
        const next = { ...attrs, p: input.p };
        if (held === null) return [next, ABSENT];
        const change = held.chart.fromPixel(input.p.x - held.offset) - held.chart.fromPixel(attrs.p.x - held.offset);
        return [next, present({ to: held.name, effect: change })];
      }
      case 'press':
        return [hold(attrs, input.target), ABSENT];
      case 'release':
        return [{ ...attrs, held: null }, ABSENT];
    }
  },
};
