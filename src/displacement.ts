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
import { gripListType } from './substrate';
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
 * across it. In a `press`, `chart` maps the target's values to frame pixels; `snap` is the multiple the
 * target offers to an instrument that snaps, absent when the target offers none; `target` is null when
 * the press is on no target. A `level` is a named boolean input of the definition, such as "snap", which
 * the host feeds from a router level port. A `quantity` is a named numeric input of the definition, such
 * as the step to snap to, which the host feeds from a router state port. A definition ignores the names of
 * levels and quantities it does not read. A `frame` is one animation frame; `dt` is in milliseconds.
 */
export type DisplacementInput =
  | { readonly kind: 'move'; readonly p: Pt }
  | {
      readonly kind: 'press';
      readonly target: { readonly chart: Chart<number>; readonly value: number; readonly snap?: number } | null;
    }
  | { readonly kind: 'release' }
  | { readonly kind: 'modifier'; readonly shift: boolean }
  | { readonly kind: 'level'; readonly name: string; readonly on: boolean }
  | { readonly kind: 'quantity'; readonly name: string; readonly value: number }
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
        case 'level':
        case 'quantity':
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
 * target under its point of action; afterwards, until the release, that same target. A `level` or a
 * `quantity` input reaches the definition like a move.
 * `reframe` converts the points of the state from one frame to another, and produces no effect.
 * `gain` sets the number by which the pointer's later movements along the axis are multiplied during a
 * hold; it is 1 until a first `gain` arrives. Movement across the axis, which a definition may read for
 * a purpose of its own, is not multiplied. `abort` puts the held target back at its value at the press and ends
 * the hold.
 */
export type DisplacementFeed =
  | { readonly kind: 'feed'; readonly input: DisplacementInput; readonly to: string | null }
  | { readonly kind: 'reframe'; readonly f: (p: Pt) => Pt }
  | { readonly kind: 'gain'; readonly value: number }
  | { readonly kind: 'abort' };

/**
 * The state of the instrument made by `displacementInstrument`. `attrs` is the state of the definition.
 * `gain` is the last gain fed. `pointer` holds the last point received and the last point given to the
 * definition, which differ once a gain other than 1 has scaled a movement; it is null before the first
 * move. `held` names the held target and its value at the press.
 */
export type DisplacementState<A> = {
  readonly attrs: A;
  readonly gain: number;
  readonly pointer: { readonly received: Pt; readonly given: Pt } | null;
  readonly held: { readonly to: string; readonly value: number } | null;
};

/** The type of what a displacement instrument sends to a held numeric target in one step. */
export const displacementGrip = gripListType(endoType(scalarType));

/** The distance the point of action moves divided by the distance the pointer moves: both gains. */
export const displacementGain = <A>(definition: Displacement<A>, state: DisplacementState<A>): number =>
  definition.gain(state.attrs) * state.gain;

/**
 * Runs a displacement instrument against held targets. A press on a target begins the hold, each later
 * input applies the endo the transfer returned, and the release ends the hold.
 * The endo a transfer returns at a press is not applied: a press does not change the value.
 * During a hold, each movement of the pointer along the axis is multiplied by the fed gain before the
 * definition receives it, so a gain applies to the movements that follow it and not to earlier ones. Outside a
 * hold, the definition receives the pointer unchanged.
 * A `level` or a `quantity` input reaches the definition in and outside a hold; during a hold, the endo the
 * definition returns for it is applied like the endo of a move.
 * An abort during a hold sends two grips in one step: an `apply` of the constant function that gives
 * the value at the press, then an `end`. The definition then receives a release.
 */
export const displacementInstrument = <A>(
  definition: Displacement<A>,
): Instrument<DisplacementFeed, DisplacementState<A>, Addressed<readonly Grip<Endo<number>>[]>> => {
  const send = (to: string, ...grips: Grip<Endo<number>>[]) => present({ to, effect: grips });
  return {
    initial: { attrs: definition.instrument.attrs, gain: 1, pointer: null, held: null },
    transfer: (fed, state) => {
      switch (fed.kind) {
        case 'reframe': {
          const { pointer } = state;
          const mapped = pointer && { received: fed.f(pointer.received), given: fed.f(pointer.given) };
          return [{ ...state, attrs: definition.mapPoints(state.attrs, fed.f), pointer: mapped }, ABSENT];
        }
        case 'gain':
          return [{ ...state, gain: fed.value }, ABSENT];
        case 'abort': {
          const { held } = state;
          if (held === null) return [state, ABSENT];
          const [attrs] = definition.instrument.transfer({ kind: 'release' }, state.attrs);
          const back: Endo<number> = () => held.value;
          return [{ ...state, attrs, held: null }, send(held.to, { kind: 'apply', command: back }, { kind: 'end' })];
        }
        case 'feed':
          break;
      }
      const { input, to } = fed;
      const { pointer } = state;
      const scale = (p: Pt): Pt =>
        state.held === null || pointer === null
          ? p
          : {
              x: pointer.given.x + state.gain * (p.x - pointer.received.x),
              y: pointer.given.y + (p.y - pointer.received.y),
            };
      const moved = input.kind === 'move' ? { received: input.p, given: scale(input.p) } : pointer;
      const given: DisplacementInput = input.kind === 'move' && moved !== null ? { kind: 'move', p: moved.given } : input;
      const [attrs, endo] = definition.instrument.transfer(given, state.attrs);
      const pressed = (target: { readonly value: number } | null) =>
        to !== null && target !== null ? { to, value: target.value } : null;
      const held = input.kind === 'press' ? pressed(input.target) : input.kind === 'release' ? null : state.held;
      const next: DisplacementState<A> = { ...state, attrs, pointer: moved, held };
      if (to === null) return [next, ABSENT];
      if (input.kind === 'press') return [next, send(to, { kind: 'begin' })];
      if (input.kind === 'release') return [next, send(to, { kind: 'end' })];
      return [next, endo === identity ? ABSENT : send(to, { kind: 'apply', command: endo })];
    },
  };
};

/** An element of a container, by its two names. */
export type ElementId = { readonly container: string; readonly element: string };

/**
 * One number of an element's position: its chart along a screen axis, its value at the press, and the
 * multiple it offers to an instrument that snaps, if any.
 */
export type Freedom = { readonly chart: Chart<number>; readonly value: number; readonly snap?: number };

/**
 * What the instrument made by `displacementOnPlane` receives. Points are in screen pixels.
 * A `move` names the element under the pointer, if any. A `press` gives the element under the point of
 * action, with its number along each screen axis; an axis along which the element does not move is null.
 * A `level` and a `quantity` reach both runs unchanged.
 */
export type PlaneInput =
  | { readonly kind: 'move'; readonly p: Pt; readonly over: ElementId | undefined }
  | {
      readonly kind: 'press';
      readonly target: (ElementId & { readonly x: Freedom | null; readonly y: Freedom | null }) | null;
    }
  | { readonly kind: 'release' }
  | { readonly kind: 'modifier'; readonly shift: boolean }
  | { readonly kind: 'level'; readonly name: string; readonly on: boolean }
  | { readonly kind: 'quantity'; readonly name: string; readonly value: number }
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
