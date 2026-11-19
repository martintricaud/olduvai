import { ABSENT, present } from './machine';
import type { Machine, Occurrence, Stream } from './machine';
import { filterMap, map } from './signal';

/**
 * An instrument: a state `A` of its own and a pure transfer function.
 * For each input, `transfer` gives the next state and at most one effect `E` for a target.
 * It changes nothing itself: whoever runs the instrument delivers the effect.
 */
export type Instrument<I, A, E> = {
  readonly initial: A;
  readonly transfer: (input: I, attrs: A) => readonly [A, Occurrence<E>];
};

/** What one input did to a running instrument. */
export type Turn<A, E> = { readonly attrs: A; readonly effect: Occurrence<E> };

/** The stream of the turns of `instrument` over `inputs`, starting from the state `attrs`. */
export const mealy = <I, A, E>(
  m: Machine,
  instrument: Instrument<I, A, E>,
  attrs: A,
  inputs: Stream<I>,
): Stream<Turn<A, E>> =>
  m.delay(inputs.clock, () => {
    const cell = m.adv(inputs);
    if (!cell.head.present) return { head: ABSENT, tail: mealy(m, instrument, attrs, cell.tail) };
    const [next, effect] = instrument.transfer(cell.head.value, attrs);
    return { head: present({ attrs: next, effect }), tail: mealy(m, instrument, next, cell.tail) };
  });

/**
 * Runs `instrument` over `inputs`. The two streams come from one run: the transfer function is applied
 * once per input. Both must be consumed where `run` is called, since a stream is a value of one step.
 */
export const run = <I, A, E>(m: Machine, instrument: Instrument<I, A, E>, inputs: Stream<I>) => {
  const turns = mealy(m, instrument, instrument.initial, inputs);
  return {
    /** The effects for the target, in the steps that produce one. */
    effects: filterMap(m, (turn: Turn<A, E>) => turn.effect, turns),
    /** The instrument's state after each input: what its representation draws. */
    attrs: map(m, (turn: Turn<A, E>) => turn.attrs, turns),
  };
};

const reachable = <I, A>(
  instrument: Instrument<I, A, unknown>,
  inputs: readonly I[],
  key: (attrs: A) => string,
  depth: number,
  start: A,
): readonly A[] => {
  const explore = (frontier: readonly A[], seen: ReadonlyMap<string, A>, left: number): ReadonlyMap<string, A> => {
    if (left === 0 || frontier.length === 0) return seen;
    const next = frontier.flatMap((attrs) => inputs.map((input) => instrument.transfer(input, attrs)[0]));
    const found = new Map(next.map((attrs): [string, A] => [key(attrs), attrs]));
    const fresh = [...found].filter(([name]) => !seen.has(name));
    return explore(
      fresh.map(([, attrs]) => attrs),
      new Map([...seen, ...fresh]),
      left - 1,
    );
  };
  return [...explore([start], new Map([[key(start), start]]), depth).values()];
};

/**
 * Checks on sample inputs that the instrument can always begin and always end affecting a target.
 * It explores the states reachable from the initial one within `depth` inputs, and returns those from
 * which no engaged state, or no state that is not engaged, can be reached within `depth` more inputs.
 * Empty results prove nothing about inputs outside the samples.
 * `key` must give equal strings for equal states and only for them.
 */
export const lifecycleViolations = <I, A>(
  instrument: Instrument<I, A, unknown>,
  options: {
    readonly inputs: readonly I[];
    readonly engaged: (attrs: A) => boolean;
    readonly depth: number;
    readonly key?: (attrs: A) => string;
  },
): { readonly cannotEngage: readonly A[]; readonly cannotRelease: readonly A[] } => {
  const { inputs, engaged, depth, key = JSON.stringify } = options;
  const states = reachable(instrument, inputs, key, depth, instrument.initial);
  const reaches = (wanted: boolean, start: A): boolean =>
    reachable(instrument, inputs, key, depth, start).some((attrs) => engaged(attrs) === wanted);
  return {
    cannotEngage: states.filter((attrs) => !reaches(true, attrs)),
    cannotRelease: states.filter((attrs) => !reaches(false, attrs)),
  };
};
