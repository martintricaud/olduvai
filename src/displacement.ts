/**
 * Displacement instruments: those that move a numeric target while the user drags.
 * The contract is the one of `displacement-techniques-sandbox`: a transfer function gives the next state
 * and a function from the target's value to its next value. `displacementInstrument` runs such an
 * instrument against a held target, and `displacementOnPlane` against an element of a container, whose
 * position has one number per screen axis.
 */
import type { Chart } from './chart';
import { NO_MARKS } from './container';
import type { ContainerCommand, Marks } from './container';
import type { Instrument } from './instrument';
import { ABSENT, present } from './machine';
import { gripType } from './substrate';
import type { Addressed, Grip } from './substrate';
import { endoType, scalarType } from './type';

/** A point or a vector in screen pixels. */
export type Pt = { readonly x: number; readonly y: number };

/** A function from a state to a state of the same type. */
export type Endo<S> = (s: S) => S;

export const identity = <S>(s: S): S => s;

/** The endo that applies `endos` from left to right. */
export const compose =
  <S>(endos: readonly Endo<S>[]): Endo<S> =>
  (s) =>
    endos.reduce((acc, f) => f(acc), s);

/** The endo that keeps a value inside [lo, hi]. */
export const clampEndo =
  (lo: number, hi: number): Endo<number> =>
  (v) =>
    v < lo ? lo : v > hi ? hi : v;

/** A state of its own, and a transfer that gives the next state and an endo for the target's state. */
export type EndoInstrument<I, A, S> = {
  readonly attrs: A;
  readonly transfer: (input: I, attrs: A) => readonly [A, Endo<S>];
};

/**
 * What a displacement instrument receives. Points are in the frame: `x` along the target's axis, `y`
 * across it. In a `press`, `chart` maps the target's values to frame pixels; `target` is null when the
 * press is on no target. A `frame` is one animation frame; `dt` is in milliseconds.
 */
export type DisplacementInput =
  | { readonly kind: 'move'; readonly p: Pt }
  | { readonly kind: 'press'; readonly target: { readonly chart: Chart<number>; readonly value: number } | null }
  | { readonly kind: 'release' }
  | { readonly kind: 'modifier'; readonly shift: boolean }
  | { readonly kind: 'frame'; readonly dt: number };

/** A displacement instrument, with what an environment needs to host it. */
export type Displacement<A> = {
  readonly name: string;
  readonly label: string;
  /** Its endos change the target's value. */
  readonly instrument: EndoInstrument<DisplacementInput, A, number>;
  /** The distance the point of action moves divided by the distance the pointer moves, along the axis. */
  readonly gain: (attrs: A) => number;
  /** The point under which the target is looked up at a press. */
  readonly pick: (attrs: A, pointer: Pt) => Pt;
  /** Applies `f` to every point held in `attrs`. */
  readonly mapPoints: (attrs: A, f: (p: Pt) => Pt) => A;
};

/**
 * The state of displace. `p` is the pointer in the frame. `held` is the target under the pointer at the
 * press, or null; `offset` is the distance from the target's pixel to the pointer at the press.
 */
export type DisplaceAttrs = {
  readonly p: Pt;
  readonly held: { readonly chart: Chart<number>; readonly offset: number } | null;
};

/** Dragging moves the target by the pointer's movement along the axis. */
export const displace: Displacement<DisplaceAttrs> = {
  name: 'displace',
  label: 'Displace',
  instrument: {
    attrs: { p: { x: 0, y: 0 }, held: null },
    transfer: (input, attrs) => {
      switch (input.kind) {
        case 'move': {
          const { held } = attrs;
          const next = { ...attrs, p: input.p };
          return held ? [next, () => held.chart.fromPixel(input.p.x - held.offset)] : [next, identity];
        }
        case 'press': {
          const { target } = input;
          const held = target ? { chart: target.chart, offset: attrs.p.x - target.chart.toPixel(target.value) } : null;
          return [{ ...attrs, held }, identity];
        }
        case 'release':
          return [{ ...attrs, held: null }, identity];
        case 'modifier':
        case 'frame':
          return [attrs, identity];
      }
    },
  },
  gain: () => 1,
  pick: (_attrs, pointer) => pointer,
  mapPoints: (attrs, f) => ({ ...attrs, p: f(attrs.p) }),
};

/**
 * What the instrument made by `displacementInstrument` receives.
 * `feed` carries one input, with the name of the target the instrument holds, or null: for a press, the
 * target under its point of action; afterwards, until the release, that same target.
 * `reframe` converts the points of the state from one frame to another, and produces no effect.
 */
export type DisplacementFeed =
  | { readonly kind: 'feed'; readonly input: DisplacementInput; readonly to: string | null }
  | { readonly kind: 'reframe'; readonly f: (p: Pt) => Pt };

/** The type of what a displacement instrument sends to a held numeric target. */
export const displacementGrip = gripType(endoType(scalarType));

/**
 * Runs a displacement instrument against held targets. A press on a target begins the hold, each later
 * input applies the endo the transfer returned, and the release ends the hold.
 * The endo a transfer returns at a press is not applied: a press does not change the value.
 */
export const displacementInstrument = <A>(
  definition: Displacement<A>,
): Instrument<DisplacementFeed, A, Addressed<Grip<Endo<number>>>> => ({
  initial: definition.instrument.attrs,
  transfer: (fed, attrs) => {
    if (fed.kind === 'reframe') return [definition.mapPoints(attrs, fed.f), ABSENT];
    const [next, endo] = definition.instrument.transfer(fed.input, attrs);
    if (fed.to === null) return [next, ABSENT];
    if (fed.input.kind === 'press') return [next, present({ to: fed.to, effect: { kind: 'begin' } })];
    if (fed.input.kind === 'release') return [next, present({ to: fed.to, effect: { kind: 'end' } })];
    return [next, endo === identity ? ABSENT : present({ to: fed.to, effect: { kind: 'apply', command: endo } })];
  },
});

/** An element of a container, by its two names. */
export type ElementId = { readonly container: string; readonly element: string };

/** One number of an element's position: its chart along a screen axis, and its value at the press. */
export type Freedom = { readonly chart: Chart<number>; readonly value: number };

/**
 * What the instrument made by `displacementOnPlane` receives. Points are in screen pixels.
 * A `move` names the element under the pointer, if any. A `press` gives the element under the point of
 * action, with its number along each screen axis; an axis along which the element does not move is null.
 */
export type PlaneInput =
  | { readonly kind: 'move'; readonly p: Pt; readonly over: ElementId | undefined }
  | {
      readonly kind: 'press';
      readonly target: (ElementId & { readonly x: Freedom | null; readonly y: Freedom | null }) | null;
    }
  | { readonly kind: 'release' }
  | { readonly kind: 'modifier'; readonly shift: boolean }
  | { readonly kind: 'frame'; readonly dt: number };

/** The instrument's state once per axis, the element it holds, and the element under the pointer. */
export type PlaneAttrs<A> = {
  readonly x: A;
  readonly y: A;
  readonly held: ElementId | null;
  readonly over: ElementId | undefined;
};

const exchange = (p: Pt): Pt => ({ x: p.y, y: p.x });

/**
 * Runs a displacement instrument against the elements of containers, with no change to its transfer
 * function. The instrument runs once per screen axis: each run receives the pointer with its own axis
 * first, and the element's number along that axis. The two functions the runs return make one function
 * on the element's position, which the container receives in a `move` command. A press begins the
 * hold of the container and the release ends it.
 */
export const displacementOnPlane = <A>(
  definition: Displacement<A>,
): Instrument<PlaneInput, PlaneAttrs<A>, Addressed<Grip<ContainerCommand>>> => ({
  initial: { x: definition.instrument.attrs, y: definition.instrument.attrs, held: null, over: undefined },
  transfer: (input, attrs) => {
    const along = (axis: 'x' | 'y'): DisplacementInput => {
      if (input.kind === 'move') return { kind: 'move', p: axis === 'x' ? input.p : exchange(input.p) };
      if (input.kind === 'press') return { kind: 'press', target: input.target?.[axis] ?? null };
      return input;
    };
    const [x, alongX] = definition.instrument.transfer(along('x'), attrs.x);
    const [y, alongY] = definition.instrument.transfer(along('y'), attrs.y);
    const over = input.kind === 'move' ? input.over : attrs.over;
    if (input.kind === 'press') {
      const held = input.target === null ? null : { container: input.target.container, element: input.target.element };
      return [{ x, y, held, over }, held === null ? ABSENT : present({ to: held.container, effect: { kind: 'begin' } })];
    }
    const { held } = attrs;
    if (input.kind === 'release')
      return [
        { x, y, held: null, over },
        held === null ? ABSENT : present({ to: held.container, effect: { kind: 'end' } }),
      ];
    if (held === null || (alongX === identity && alongY === identity)) return [{ x, y, held, over }, ABSENT];
    const to: Endo<Pt> = (at) => ({ x: alongX(at.x), y: alongY(at.y) });
    return [
      { x, y, held, over },
      present({ to: held.container, effect: { kind: 'apply', command: { kind: 'move', id: held.element, to } } }),
    ];
  },
});

/** The mark of the element the instrument holds, or of the one it would take at a press. */
export const marksOfDisplacement = <A>(attrs: PlaneAttrs<A>): Marks => {
  const at = attrs.held ?? attrs.over;
  return at === undefined ? NO_MARKS : { ...NO_MARKS, container: at.container, hovered: at.element };
};

export const displacementEngaged = <A>(attrs: PlaneAttrs<A>): boolean => attrs.held !== null;
