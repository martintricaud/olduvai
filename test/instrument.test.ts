import { describe, expect, it } from 'vitest';
import { lifecycleViolations, run } from '../src/instrument';
import type { Instrument } from '../src/instrument';
import { ABSENT, createMachine, present } from '../src/machine';
import type { Machine, Stream } from '../src/machine';
import { from } from '../src/signal';

const collected = <A>(m: Machine, stream: Stream<A>): A[] => {
  const seen: A[] = [];
  m.output(stream, (value) => seen.push(value));
  return seen;
};

/** Its state counts its inputs, and its effect is the input: the sandbox's contract test, carried over. */
const counter: Instrument<number, number, number> = {
  initial: 0,
  transfer: (input, attrs) => [attrs + 1, present(input)],
};

describe('run', () => {
  it('threads the state from one input to the next and leaves the definition unchanged', () => {
    const m = createMachine();
    const inputs = m.pushChannel<number>('inputs');
    const running = run(m, counter, from(m, inputs));
    const effects = collected(m, running.effects);
    const attrs = collected(m, running.attrs);

    inputs.push(2);
    inputs.push(5);

    expect(attrs).toEqual([1, 2]);
    expect(effects).toEqual([2, 5]);
    expect(counter.initial).toBe(0);
  });

  it('applies the transfer function once per input, though two streams come out of it', () => {
    const m = createMachine();
    const inputs = m.pushChannel<number>('inputs');
    let applied = 0;
    const counted: Instrument<number, number, number> = {
      initial: 0,
      transfer: (input, attrs) => {
        applied++;
        return counter.transfer(input, attrs);
      },
    };
    const running = run(m, counted, from(m, inputs));
    collected(m, running.effects);
    collected(m, running.attrs);

    for (const input of [1, 2, 3]) inputs.push(input);

    expect(applied).toBe(3);
  });

  it('produces a state for every input, and an effect only when the transfer function gives one', () => {
    const m = createMachine();
    const inputs = m.pushChannel<number>('inputs');
    const evens: Instrument<number, number, number> = {
      initial: 0,
      transfer: (input, attrs) => [attrs + 1, input % 2 === 0 ? present(input) : ABSENT],
    };
    const running = run(m, evens, from(m, inputs));
    const effects = collected(m, running.effects);
    const attrs = collected(m, running.attrs);

    for (const input of [1, 2, 3, 4]) inputs.push(input);

    expect(attrs).toEqual([1, 2, 3, 4]);
    expect(effects).toEqual([2, 4]);
  });

  it('keeps the heap at the same size after 10 and after 100000 inputs', () => {
    const m = createMachine();
    const inputs = m.pushChannel<number>('inputs');
    const running = run(m, counter, from(m, inputs));
    m.output(running.effects, () => {});
    m.output(running.attrs, () => {});

    for (let i = 0; i < 10; i++) inputs.push(i);
    const early = m.heapSize();
    for (let i = 0; i < 100000; i++) inputs.push(i);

    expect(m.heapSize()).toBe(early);
  });
});

describe('lifecycleViolations', () => {
  type Grip = { readonly held: boolean; readonly moves: number };
  const grip = (press: boolean, release: boolean): Instrument<'press' | 'release' | 'move', Grip, never> => ({
    initial: { held: false, moves: 0 },
    transfer: (input, attrs) => [
      input === 'press' && press
        ? { ...attrs, held: true }
        : input === 'release' && release
          ? { ...attrs, held: false }
          : input === 'move'
            ? { ...attrs, moves: Math.min(attrs.moves + 1, 2) }
            : attrs,
      ABSENT,
    ],
  });
  const options = { inputs: ['press', 'release', 'move'] as const, engaged: (attrs: Grip) => attrs.held, depth: 4 };

  it('reports nothing for an instrument that can always begin and always end', () => {
    expect(lifecycleViolations(grip(true, true), options)).toEqual({ cannotEngage: [], cannotRelease: [] });
  });

  it('reports the states from which an instrument that ignores the release cannot end', () => {
    const { cannotEngage, cannotRelease } = lifecycleViolations(grip(true, false), options);

    expect(cannotEngage).toEqual([]);
    expect(cannotRelease.length).toBeGreaterThan(0);
    expect(cannotRelease.every((attrs) => attrs.held)).toBe(true);
  });

  it('reports every state of an instrument that never begins, the initial one among them', () => {
    const never = grip(false, true);
    const { cannotEngage, cannotRelease } = lifecycleViolations(never, options);

    expect(cannotEngage).toContainEqual(never.initial);
    expect(cannotRelease).toEqual([]);
  });

  it('tells states apart by the key it is given', () => {
    const byHold = lifecycleViolations(grip(true, false), { ...options, key: (attrs) => String(attrs.held) });

    expect(byHold.cannotRelease).toEqual([{ held: true, moves: 0 }]);
  });
});
