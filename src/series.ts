import type { Instrument } from './instrument';
import { ABSENT, present } from './machine';
import type { Addressed, Grip } from './substrate';

/**
 * Runs `first` on the input, then `second` once per effect of `first`, in their order, with the state of
 * `second` threaded from one run to the next. The step gives the concatenation, in order, of the lists
 * `second` gives. The composite never gives an empty list: when `first` gives no effect, or the
 * concatenation is empty, the step gives no effect, and the state of `second` stays as its runs left it.
 * The effects are lists because a stage may have to say two things in one step.
 */
export const series = <I, A, E, B, F>(
  first: Instrument<I, A, readonly E[]>,
  second: Instrument<E, B, readonly F[]>,
): Instrument<I, readonly [A, B], readonly F[]> => ({
  initial: [first.initial, second.initial],
  transfer: (input, [attrs, after]) => {
    const [next, said] = first.transfer(input, attrs);
    if (!said.present) return [[next, after], ABSENT];
    const done = said.value.reduce<{ readonly attrs: B; readonly effects: readonly F[] }>(
      (acc, element) => {
        const [nextAfter, effect] = second.transfer(element, acc.attrs);
        return { attrs: nextAfter, effects: effect.present ? [...acc.effects, ...effect.value] : acc.effects };
      },
      { attrs: after, effects: [] },
    );
    return [[next, done.attrs], done.effects.length === 0 ? ABSENT : present(done.effects)];
  },
});

/** The same instrument with its effect given as a list of one, so that it can be a stage of `series`. */
export const single = <I, A, E>(instrument: Instrument<I, A, E>): Instrument<I, A, readonly E[]> => ({
  initial: instrument.initial,
  transfer: (input, attrs) => {
    const [next, effect] = instrument.transfer(input, attrs);
    return [next, effect.present ? present([effect.value]) : ABSENT];
  },
});

/**
 * Ends a composite whose last stage is a displacement instrument: concatenates, in their order, the grips
 * of one step into one list addressed to their target. `pickUp` pushes one addressed effect per step, and
 * a displacement instrument holds one target, so a step that addresses two targets is an error.
 */
export const gatherGrips = <I, A, C>(
  instrument: Instrument<I, A, readonly Addressed<readonly Grip<C>[]>[]>,
): Instrument<I, A, Addressed<readonly Grip<C>[]>> => ({
  initial: instrument.initial,
  transfer: (input, attrs) => {
    const [next, effect] = instrument.transfer(input, attrs);
    if (!effect.present) return [next, ABSENT];
    const addressed = effect.value;
    const head = addressed[0];
    if (head === undefined) return [next, ABSENT];
    const other = addressed.find((each) => each.to !== head.to);
    if (other !== undefined) {
      throw new Error(`gatherGrips: one step addresses two targets, '${head.to}' and '${other.to}'`);
    }
    return [next, present({ to: head.to, effect: addressed.flatMap((each) => each.effect) })];
  },
});
