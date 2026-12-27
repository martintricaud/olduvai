import { describe, expect, it } from 'vitest';
import { lifecycleViolations } from '../src/instrument';
import type { Instrument } from '../src/instrument';
import { ABSENT, present } from '../src/machine';
import type { Occurrence } from '../src/machine';
import { gatherGrips, series, single } from '../src/series';
import type { Addressed, Grip } from '../src/substrate';

/** The states and effects of `instrument` after each of `inputs`, from its initial state. */
const steps = <I, A, E>(instrument: Instrument<I, A, E>, inputs: readonly I[]) =>
  inputs.reduce<{ readonly attrs: A; readonly seen: readonly { readonly attrs: A; readonly effect: Occurrence<E> }[] }>(
    (acc, input) => {
      const [attrs, effect] = instrument.transfer(input, acc.attrs);
      return { attrs, seen: [...acc.seen, { attrs, effect }] };
    },
    { attrs: instrument.initial, seen: [] },
  ).seen;

/** Its state counts its inputs, and its effect is twice the input. */
const doubling: Instrument<number, number, number> = {
  initial: 0,
  transfer: (input, attrs) => [attrs + 1, present(input * 2)],
};

/** Its state counts its inputs, and its effect is the input plus one. */
const addOne: Instrument<number, number, number> = {
  initial: 0,
  transfer: (input, attrs) => [attrs + 1, present(input + 1)],
};

/** Its state is the sum of its inputs so far, and its effect is that sum. */
const total: Instrument<number, number, number> = {
  initial: 0,
  transfer: (input, attrs) => [attrs + input, present(attrs + input)],
};

/** Gives two effects in one step: the input, then ten times the input. Gives none for 0. */
const twice: Instrument<number, null, readonly number[]> = {
  initial: null,
  transfer: (input, attrs) => [attrs, input === 0 ? ABSENT : present([input, input * 10])],
};

/** The effects of `instrument` after each of `inputs`, from its initial state. */
const effects = <I, A, E>(instrument: Instrument<I, A, E>, inputs: readonly I[]) =>
  steps(instrument, inputs).map((step) => step.effect);

/** Its state counts its inputs. Gives one effect for an odd input, two for an even one, none for a multiple of 3. */
const counted: Instrument<number, number, readonly number[]> = {
  initial: 0,
  transfer: (input, attrs) => [
    attrs + 1,
    input % 3 === 0 ? ABSENT : present(input % 2 === 0 ? [input + attrs, -input] : [input + attrs]),
  ],
};

/** The bare pointer: passes each input on unchanged, as a list of one. */
const pass: Instrument<number, null, readonly number[]> = single({
  initial: null,
  transfer: (input, attrs) => [attrs, present(input)],
});

const samples = [1, 0, 2, 3, 5, 4, 7, 8];

describe('series', () => {
  it('composes a stage that doubles with a stage that adds one into 2x + 1, and threads both states', () => {
    const composite = series(single(doubling), single(addOne));

    expect(composite.initial).toEqual([0, 0]);
    expect(steps(composite, [3, 5])).toEqual([
      { attrs: [1, 1], effect: present([7]) },
      { attrs: [2, 2], effect: present([11]) },
    ]);
  });

  it('is associative on sample inputs: both bracketings of three stages give the same effects', () => {
    const c = single(total);

    expect(effects(series(twice, series(counted, c)), samples)).toEqual(
      effects(series(series(twice, counted), c), samples),
    );
  });

  it('has the bare pointer as its unit on both sides, on sample inputs', () => {
    expect(effects(series(pass, counted), samples)).toEqual(effects(counted, samples));
    expect(effects(series(counted, pass), samples)).toEqual(effects(counted, samples));
  });

  it('runs the second stage once per effect of the first, in order, with its state threaded between the runs', () => {
    const composite = series(twice, single(total));

    expect(steps(composite, [1, 2])).toEqual([
      { attrs: [null, 11], effect: present([1, 11]) },
      { attrs: [null, 33], effect: present([13, 33]) },
    ]);
  });

  it('gives no effect and leaves the second stage as it was when the first stage gives none', () => {
    const composite = series(twice, single(total));

    expect(steps(composite, [1, 0])).toEqual([
      { attrs: [null, 11], effect: present([1, 11]) },
      { attrs: [null, 11], effect: ABSENT },
    ]);
  });

  it('gives no effect when the second stage gives none for every effect of the first', () => {
    const silent: Instrument<number, number, never> = { initial: 0, transfer: (input, attrs) => [attrs + input, ABSENT] };

    expect(steps(series(twice, single(silent)), [1])).toEqual([{ attrs: [null, 11], effect: ABSENT }]);
  });
});

describe('single', () => {
  it('gives a present effect as a list of one, and keeps an absent effect absent', () => {
    const evens: Instrument<number, number, number> = {
      initial: 0,
      transfer: (input, attrs) => [attrs + 1, input % 2 === 0 ? present(input) : ABSENT],
    };

    expect(steps(single(evens), [2, 3])).toEqual([
      { attrs: 1, effect: present([2]) },
      { attrs: 2, effect: ABSENT },
    ]);
  });
});

describe('gatherGrips', () => {
  type Step = readonly Addressed<readonly Grip<string>[]>[];
  /** Gives, at each step, the addressed grip lists it is fed. */
  const echo: Instrument<Step, null, Step> = { initial: null, transfer: (input, attrs) => [attrs, present(input)] };
  const gathered = gatherGrips(echo);

  it('concatenates in order the grips of one step addressed to one target', () => {
    const [, effect] = gathered.transfer(
      [
        { to: 'slider', effect: [{ kind: 'begin' }, { kind: 'apply', command: 'a' }] },
        { to: 'slider', effect: [{ kind: 'apply', command: 'b' }, { kind: 'end' }] },
      ],
      null,
    );

    expect(effect).toEqual(
      present({
        to: 'slider',
        effect: [{ kind: 'begin' }, { kind: 'apply', command: 'a' }, { kind: 'apply', command: 'b' }, { kind: 'end' }],
      }),
    );
  });

  it('gives no effect for an empty list', () => {
    expect(gathered.transfer([], null)).toEqual([null, ABSENT]);
  });

  it('throws an error naming both targets when one step addresses two', () => {
    expect(() =>
      gathered.transfer(
        [
          { to: 'slider', effect: [{ kind: 'begin' }] },
          { to: 'knob', effect: [{ kind: 'begin' }] },
        ],
        null,
      ),
    ).toThrow(/'slider'.*'knob'/);
  });
});

describe('lifecycleViolations on a composite', () => {
  type Input = 'press' | 'move' | 'release';
  /** Engaged between a press and a release; passes each input on. */
  const stage: Instrument<Input, boolean, Input> = {
    initial: false,
    transfer: (input, held) => [input === 'press' ? true : input === 'release' ? false : held, present(input)],
  };

  it('finds nothing on a sample whose two stages each engage and disengage', () => {
    const composite = series(single(stage), single(stage));

    expect(
      lifecycleViolations(composite, {
        inputs: ['press', 'move', 'release'],
        engaged: ([first, second]) => first && second,
        depth: 3,
        key: ([first, second]) => `${first}/${second}`,
      }),
    ).toEqual({ cannotEngage: [], cannotRelease: [] });
  });
});
