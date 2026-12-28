import { describe, expect, it } from 'vitest';
import type { Instrument } from '../src/instrument';
import { ABSENT, createMachine, present } from '../src/machine';
import { sum } from '../src/monoid';
import { createRouter, source } from '../src/routing';
import { from, map } from '../src/signal';
import { actionViolations, gripType, heldFold, heldPerformer, heldSubstrate, mergedSubstrate, pickUp } from '../src/substrate';
import type { Addressed, Grip } from '../src/substrate';
import { opaqueType, scalarType, signature } from '../src/type';

const AMOUNT = signature(scalarType, sum, [1, -2]);
const add = (state: number, change: number): number => state + change;
const clamped = (state: number, change: number): number => Math.min(10, Math.max(0, state + change));
const SAMPLES = { states: [0, 9], changes: [5, -5, 1] };

const permutations = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));

describe('actionViolations', () => {
  it('reports nothing for a plain sum', () => {
    expect(actionViolations(add, sum, SAMPLES.states, SAMPLES.changes)).toEqual([]);
  });

  it('reports the action law for a fold that clamps: from 9, +5 then -5 is not their merge', () => {
    expect(clamped(clamped(9, 5), -5)).toBe(5);
    expect(clamped(9, sum.concat(5, -5))).toBe(9);
    expect(actionViolations(clamped, sum, SAMPLES.states, SAMPLES.changes)).toEqual(['action']);
  });

  it('reports the neutral change for a fold that moves the state on an empty change', () => {
    expect(actionViolations((state: number, change: number) => state + change + 1, sum, [0], [1])).toContain(
      'neutral change',
    );
  });
});

describe('a merged substrate', () => {
  it('refuses at declaration a fold that breaks the action law on its samples', () => {
    const m = createMachine();

    expect(() => mergedSubstrate(m, createRouter(m), 'level', AMOUNT, 0, clamped, SAMPLES)).toThrow(/action/);
  });

  it('gives the same state for all 24 arrival orders of four changes from two sources', () => {
    const inputs: readonly (readonly ['left' | 'right', number])[] = [
      ['left', 1],
      ['right', 20],
      ['left', 300],
      ['right', 4000],
    ];

    const finals = permutations(inputs).map((order) => {
      const m = createMachine();
      const level = mergedSubstrate(m, createRouter(m), 'level', AMOUNT, 0, add, SAMPLES);
      const channels = { left: m.pushChannel<number>('left'), right: m.pushChannel<number>('right') };
      level.accept(source('left', AMOUNT, () => from(m, channels.left)));
      level.accept(source('right', AMOUNT, () => from(m, channels.right)));
      for (const [name, value] of order) channels[name].push(value);
      return level.current();
    });

    expect(new Set(finals)).toEqual(new Set([4321]));
  });

  it('builds a stream of states that continues from the current one', () => {
    const m = createMachine();
    const level = mergedSubstrate(m, createRouter(m), 'level', AMOUNT, 100, add, SAMPLES);
    const knob = m.pushChannel<number>('knob');
    level.accept(source('knob', AMOUNT, () => from(m, knob)));
    knob.push(1);
    const seen: number[] = [];
    m.output(level.states(), (state) => seen.push(state));

    knob.push(2);

    expect(seen).toEqual([103]);
    expect(level.current()).toBe(103);
  });
});

/** A held numeric substrate whose commands are functions from value to value, and two instruments' channels. */
const heldSetup = () => {
  const m = createMachine();
  const router = createRouter(m);
  const ENDO = opaqueType('endo of scalar', (value): value is (n: number) => number => typeof value === 'function');
  const value = heldSubstrate(m, router, 'value', ENDO, 0, (state: number, f: (n: number) => number) => f(state));
  const grips = gripType(ENDO);
  const hands = {
    a: m.pushChannel<Grip<(n: number) => number>>('a'),
    b: m.pushChannel<Grip<(n: number) => number>>('b'),
  };
  const bind = (name: 'a' | 'b') => value.accept({ name, type: grips, stream: () => from(m, hands[name]) });
  return { m, value, grips, hands, bind, ENDO };
};

const set = (to: number): Grip<(n: number) => number> => ({ kind: 'apply', command: () => to });
const BEGIN: Grip<never> = { kind: 'begin' };
const END: Grip<never> = { kind: 'end' };

describe('a held substrate', () => {
  it('obeys the instrument that began, and refuses a second one until the first ends', () => {
    const { value, hands, bind } = heldSetup();
    bind('a');
    bind('b');

    hands.a.push(BEGIN);
    hands.a.push(set(5));
    hands.b.push(BEGIN);
    hands.b.push(set(99));
    expect(value.current()).toBe(5);
    expect(value.holder()).toBe('a');

    hands.a.push(END);
    expect(value.holder()).toBeUndefined();
    hands.b.push(BEGIN);
    hands.b.push(set(99));

    expect(value.current()).toBe(99);
    expect(value.holder()).toBe('b');
  });

  it('ignores an end sent by an instrument that does not hold', () => {
    const { value, hands, bind } = heldSetup();
    bind('a');
    bind('b');

    hands.a.push(BEGIN);
    hands.b.push(END);

    expect(value.holder()).toBe('a');
  });

  it('obeys a single command sent with once while nobody holds, and not while another holds', () => {
    const { value, hands, bind } = heldSetup();
    bind('a');
    bind('b');

    hands.a.push({ kind: 'once', command: () => 7 });
    expect(value.current()).toBe(7);
    expect(value.holder()).toBeUndefined();

    hands.b.push(BEGIN);
    hands.a.push({ kind: 'once', command: () => 8 });
    expect(value.current()).toBe(7);
  });

  it('ignores a command applied by an instrument that did not begin, even once the holder has ended', () => {
    const { value, hands, bind } = heldSetup();
    bind('a');
    bind('b');
    hands.a.push(BEGIN);
    hands.b.push(BEGIN);

    hands.a.push(END);
    hands.b.push(set(99));

    expect(value.current()).toBe(0);
    expect(value.holder()).toBeUndefined();
  });

  it('is free again when the instrument that holds it is unbound, and stays held when another one is', () => {
    const { value, hands, bind } = heldSetup();
    const a = bind('a');
    const b = bind('b');
    hands.a.push(BEGIN);

    if (b.ok) b.unbind();
    expect(value.holder()).toBe('a');

    if (a.ok) a.unbind();
    expect(value.holder()).toBeUndefined();

    bind('b');
    hands.b.push(BEGIN);
    hands.b.push(set(4));
    expect(value.current()).toBe(4);
  });

  it('accepts an unbinding that comes after it was disposed', () => {
    const { value, hands, bind } = heldSetup();
    const a = bind('a');
    hands.a.push(BEGIN);
    value.dispose();

    expect(() => a.ok && a.unbind()).not.toThrow();
  });

  it('handles the grips of two instruments that arrive in one step in the order of their names', () => {
    // Both instruments are driven by one channel, so their grips reach the substrate in one step.
    const run = (order: readonly ('a' | 'b')[]): number => {
      const { m, value, grips } = heldSetup();
      const shared = m.pushChannel<number>('shared');
      const commands = { a: (n: number) => n + 1, b: (n: number) => n * 10 };
      for (const name of order)
        value.accept({
          name,
          type: grips,
          stream: () => map(m, (): Grip<(n: number) => number> => ({ kind: 'once', command: commands[name] }), from(m, shared)),
        });
      shared.push(0);
      return value.current();
    };

    // From 0: a first gives (0 + 1) * 10 = 10; b first would give 0 * 10 + 1 = 1.
    expect(run(['a', 'b'])).toBe(10);
    expect(run(['b', 'a'])).toBe(10);
  });

  it('refuses an instrument whose commands have another type', () => {
    const { m, value } = heldSetup();
    const other = gripType(opaqueType('container command', (v): v is string => typeof v === 'string'));
    const hand = m.pushChannel<Grip<string>>('c');

    expect(value.accept({ name: 'c', type: other, stream: () => from(m, hand) })).toMatchObject({
      ok: false,
      reason: 'type-mismatch',
    });
  });
});

describe('a held performer', () => {
  /** A target that records the commands it performs, and two instruments' channels. */
  const performerSetup = () => {
    const m = createMachine();
    const TEXT = opaqueType('text command', (value): value is string => typeof value === 'string');
    const performed: string[] = [];
    const log = heldPerformer(m, createRouter(m), 'log', TEXT, (command: string) => performed.push(command));
    const grips = gripType(TEXT);
    const hands = { a: m.pushChannel<Grip<string>>('a'), b: m.pushChannel<Grip<string>>('b') };
    const bind = (name: 'a' | 'b') => log.accept({ name, type: grips, stream: () => from(m, hands[name]) });
    return { m, log, grips, hands, bind, performed };
  };

  it('performs each obeyed command exactly once, in the step that obeys it', () => {
    const { hands, bind, performed } = performerSetup();
    bind('a');

    hands.a.push({ kind: 'once', command: 'x' });
    expect(performed).toEqual(['x']);
    hands.a.push(BEGIN);
    hands.a.push({ kind: 'apply', command: 'y' });
    hands.a.push(END);

    expect(performed).toEqual(['x', 'y']);
  });

  it('performs nothing for a command the hold refuses, and reports the holder', () => {
    const { log, hands, bind, performed } = performerSetup();
    bind('a');
    bind('b');

    hands.a.push(BEGIN);
    hands.b.push({ kind: 'once', command: 'refused' });
    hands.b.push({ kind: 'apply', command: 'refused too' });

    expect(performed).toEqual([]);
    expect(log.holder()).toBe('a');
  });

  it('performs the commands of two instruments that arrive in one step in the order of their names', () => {
    const run = (order: readonly ('a' | 'b')[]): string[] => {
      const { m, log, grips, performed } = performerSetup();
      const shared = m.pushChannel<number>('shared');
      for (const name of order)
        log.accept({
          name,
          type: grips,
          stream: () => map(m, (): Grip<string> => ({ kind: 'once', command: name }), from(m, shared)),
        });
      shared.push(0);
      return performed;
    };

    expect(run(['a', 'b'])).toEqual(['a', 'b']);
    expect(run(['b', 'a'])).toEqual(['a', 'b']);
  });

  it('refuses an instrument whose commands have another type', () => {
    const { m, log } = performerSetup();
    const hand = m.pushChannel<Grip<number>>('c');

    expect(log.accept({ name: 'c', type: gripType(scalarType), stream: () => from(m, hand) })).toMatchObject({
      ok: false,
      reason: 'type-mismatch',
    });
  });
});

describe('heldFold', () => {
  type Endo = (n: number) => number;
  const add = (amount: number): Endo => (n) => n + amount;

  /** A number owned outside the machine whose `write` rounds to the nearest 0.5, and two instruments' channels. */
  const valueSetup = (stored: number) => {
    const m = createMachine();
    const ENDO = opaqueType('endo of scalar', (value): value is Endo => typeof value === 'function');
    const owner = {
      stored,
      written: [] as number[],
      read: (): number => owner.stored,
      write: (n: number): void => {
        owner.stored = Math.round(n * 2) / 2;
        owner.written.push(owner.stored);
      },
      act: (n: number, f: Endo): number => f(n),
    };
    const value = heldFold(m, createRouter(m), 'value', ENDO, owner);
    const grips = gripType(ENDO);
    const hands = { a: m.pushChannel<Grip<Endo>>('a'), b: m.pushChannel<Grip<Endo>>('b') };
    const bind = (name: 'a' | 'b') => value.accept({ name, type: grips, stream: () => from(m, hands[name]) });
    const apply = (amount: number): Grip<Endo> => ({ kind: 'apply', command: add(amount) });
    const once = (amount: number): Grip<Endo> => ({ kind: 'once', command: add(amount) });
    return { m, value, owner, grips, hands, bind, apply, once };
  };

  it('reads the owner at begin, folds each command on the value reached, and writes the owner once per command', () => {
    const { value, owner, hands, bind, apply } = valueSetup(5);
    bind('a');

    hands.a.push(BEGIN);
    expect(value.current()).toBe(5);
    expect(owner.written).toEqual([]);

    hands.a.push(apply(0.3));
    expect(value.current()).toBeCloseTo(5.3);
    expect(owner.written).toEqual([5.5]);

    // The second command acts on 5.3, not on the 5.5 the owner stored: 5.6 is written as 5.5.
    hands.a.push(apply(0.3));
    expect(value.current()).toBeCloseTo(5.6);
    expect(owner.written).toEqual([5.5, 5.5]);

    hands.a.push(apply(0.3));
    expect(value.current()).toBeCloseTo(5.9);
    expect(owner.written).toEqual([5.5, 5.5, 6]);
  });

  it('forgets the value when the hold ends, and reads the owner again at the next begin', () => {
    const { value, owner, hands, bind, apply } = valueSetup(5);
    bind('a');
    hands.a.push(BEGIN);
    hands.a.push(apply(0.3));
    hands.a.push(apply(0.3));
    hands.a.push(apply(0.3));

    hands.a.push(END);
    expect(value.holder()).toBeUndefined();
    expect(value.current()).toBe(6);

    hands.a.push(BEGIN);
    expect(value.current()).toBe(6);
    hands.a.push(apply(0.3));
    expect(value.current()).toBeCloseTo(6.3);
    expect(owner.stored).toBe(6.5);
  });

  it('applies a once with nobody holding to the value read from the owner, and does not keep it', () => {
    const { value, owner, hands, bind, once } = valueSetup(5);
    bind('a');

    hands.a.push(once(0.3));
    expect(owner.written).toEqual([5.5]);
    expect(value.current()).toBe(5.5);

    // The second once acts on the stored 5.5: 5.8 is written as 6.
    hands.a.push(once(0.3));
    expect(owner.written).toEqual([5.5, 6]);
    expect(value.holder()).toBeUndefined();
  });

  it('refuses a once and an apply from an instrument that does not hold, and writes nothing', () => {
    const { value, owner, hands, bind, apply, once } = valueSetup(5);
    bind('a');
    bind('b');

    hands.b.push(BEGIN);
    hands.a.push(once(0.3));
    hands.a.push(BEGIN);
    hands.a.push(apply(0.3));

    expect(owner.written).toEqual([]);
    expect(value.holder()).toBe('b');
    expect(value.current()).toBe(5);
  });

  it('reports one change per command obeyed, in the fold terms, in the step that obeys it', () => {
    const { m, value, hands, bind, apply, once } = valueSetup(5);
    bind('a');
    const changes: { from: number; to: number }[] = [];
    m.output(value.changes(), (change) => changes.push(change));

    hands.a.push(BEGIN);
    expect(changes).toEqual([]);
    hands.a.push(apply(0.3));
    expect(changes).toHaveLength(1);
    hands.a.push(apply(0.3));
    hands.a.push(END);
    hands.a.push(once(0.3));

    const rounded = changes.map(({ from, to }) => [Math.round(from * 10) / 10, Math.round(to * 10) / 10]);
    expect(rounded).toEqual([
      [5, 5.3],
      [5.3, 5.6],
      [5.5, 5.8],
    ]);
  });

  it('reads and writes the owner once per step whatever the number of consumers of its changes', () => {
    const { m, value, owner, hands, bind, apply } = valueSetup(5);
    bind('a');
    const first: number[] = [];
    const second: number[] = [];
    m.output(value.changes(), ({ to }) => first.push(to));
    hands.a.push(BEGIN);
    m.output(value.changes(), ({ to }) => second.push(to));

    hands.a.push(apply(0.3));
    hands.a.push(apply(0.3));

    expect(owner.written).toEqual([5.5, 5.5]);
    expect(first).toEqual(second);
    expect(first).toHaveLength(2);
  });

  it('reads the owner at a begin after a once of another instrument in the same step', () => {
    const { m, value, owner, grips } = valueSetup(5);
    const shared = m.pushChannel<number>('shared');
    const sent: Record<'a' | 'b', Grip<Endo>> = { a: { kind: 'once', command: add(0.3) }, b: BEGIN };
    for (const name of ['a', 'b'] as const)
      value.accept({ name, type: grips, stream: () => map(m, (): Grip<Endo> => sent[name], from(m, shared)) });

    shared.push(0);

    expect(owner.written).toEqual([5.5]);
    expect(value.holder()).toBe('b');
    expect(value.current()).toBe(5.5);
  });

  it('frees the hold and forgets the value when the holder is unbound', () => {
    const { value, owner, hands, bind, apply } = valueSetup(5);
    const a = bind('a');
    bind('b');
    hands.a.push(BEGIN);
    hands.a.push(apply(0.3));

    if (a.ok) a.unbind();
    expect(value.holder()).toBeUndefined();
    expect(value.current()).toBe(5.5);

    hands.b.push(BEGIN);
    hands.b.push(apply(0.3));
    expect(value.current()).toBeCloseTo(5.8);
    expect(owner.stored).toBe(6);
  });
});

describe('pickUp', () => {
  /** Adds each input to the target named "level", and counts its inputs. */
  const adder: Instrument<number, number, Addressed<number>> = {
    initial: 0,
    transfer: (input, attrs) => [attrs + 1, input === 0 ? ABSENT : present({ to: 'level', effect: input })],
  };

  const setup = () => {
    const m = createMachine();
    const router = createRouter(m);
    const level = mergedSubstrate(m, router, 'level', AMOUNT, 0, add, SAMPLES);
    const other = mergedSubstrate(m, router, 'other', AMOUNT, 0, add, SAMPLES);
    const ENDO = opaqueType('endo of scalar', (value): value is (n: number) => number => typeof value === 'function');
    const knob = heldSubstrate(m, router, 'knob', ENDO, 0, (state: number, f: (n: number) => number) => f(state));
    const inputs = m.pushChannel<number>('inputs');
    return { m, level, other, knob, inputs };
  };

  it('binds the instrument to the targets of a compatible type and reports the others with the reason', () => {
    const { m, level, other, knob, inputs } = setup();

    const held = pickUp(m, 'adder', adder, scalarType, from(m, inputs), [level, other, knob]);

    expect(held.bound).toEqual(['level', 'other']);
    expect(held.refused).toMatchObject([{ target: 'knob', verdict: { ok: false, reason: 'type-mismatch' } }]);
  });

  it('delivers each effect to the target it is addressed to, and to no other', () => {
    const { m, level, other, knob, inputs } = setup();
    pickUp(m, 'adder', adder, scalarType, from(m, inputs), [level, other, knob]);

    inputs.push(5);
    inputs.push(0);
    inputs.push(2);

    expect(level.current()).toBe(7);
    expect(other.current()).toBe(0);
  });

  it('exposes the state of the instrument, for its representation', () => {
    const { m, level, inputs } = setup();
    const held = pickUp(m, 'adder', adder, scalarType, from(m, inputs), [level]);
    const states: number[] = [];
    m.output(held.attrsStream(), (attrs) => states.push(attrs));

    inputs.push(5);
    inputs.push(0);

    expect(states).toEqual([1, 2]);
    expect(held.attrs()).toBe(2);
  });

  it('reaches no target once dropped, and can be picked up again from its initial state', () => {
    const { m, level, inputs } = setup();
    const held = pickUp(m, 'adder', adder, scalarType, from(m, inputs), [level]);
    inputs.push(5);

    held.drop();
    inputs.push(100);
    expect(level.current()).toBe(5);

    const again = pickUp(m, 'adder', adder, scalarType, from(m, inputs), [level]);
    inputs.push(1);

    expect(level.current()).toBe(6);
    expect(again.attrs()).toBe(1);
  });

  it('keeps the heap at the same size after 10 and after 1000 pick-ups and drops', () => {
    const { m, level, inputs } = setup();
    const cycle = (): void => {
      const held = pickUp(m, 'adder', adder, scalarType, from(m, inputs), [level]);
      inputs.push(1);
      held.drop();
      inputs.push(1);
    };

    for (let i = 0; i < 10; i++) cycle();
    const early = m.heapSize();
    for (let i = 0; i < 1000; i++) cycle();

    expect(m.heapSize()).toBe(early);
    expect(level.current()).toBe(1010);
  });

  it('acts on a target reached after the pick-up, with the state it had, and no longer after leaving it', () => {
    const { m, level, other, inputs } = setup();
    const toOther: Instrument<number, number, Addressed<number>> = {
      initial: 0,
      transfer: (input, attrs) => [attrs + 1, present({ to: 'other', effect: input })],
    };
    const held = pickUp(m, 'adder', toOther, scalarType, from(m, inputs), [level]);
    inputs.push(5);
    expect(other.current()).toBe(0);

    expect(held.reach(other).ok).toBe(true);
    inputs.push(2);
    expect(other.current()).toBe(2);
    expect(held.attrs()).toBe(2);

    held.leave('other');
    inputs.push(100);
    expect(other.current()).toBe(2);
  });

  it('reports the refusal of a target reached later, and reaching the same target twice binds it once', () => {
    const { m, level, knob, inputs } = setup();
    const held = pickUp(m, 'adder', adder, scalarType, from(m, inputs), []);

    expect(held.reach(knob)).toMatchObject({ ok: false, reason: 'type-mismatch' });
    held.reach(level);
    held.reach(level);
    inputs.push(5);

    expect(level.current()).toBe(5);
  });
});

describe('a target that goes away', () => {
  const TEXT = opaqueType('text command', (value): value is string => typeof value === 'string');
  /** Sends its input, once, to the target named "log". */
  const writer: Instrument<string, number, Addressed<Grip<string>>> = {
    initial: 0,
    transfer: (input, attrs) => [attrs + 1, present({ to: 'log', effect: { kind: 'once', command: input } })],
  };

  it('frees its name: a target created again under it is reachable, and the old one receives nothing', () => {
    const m = createMachine();
    const router = createRouter(m);
    const first: string[] = [];
    const second: string[] = [];
    const inputs = m.pushChannel<string>('inputs');
    const old = heldPerformer(m, router, 'log', TEXT, (command: string) => first.push(command));
    const held = pickUp(m, 'writer', writer, gripType(TEXT), from(m, inputs), [old]);
    inputs.push('a');

    held.leave('log');
    old.dispose();
    const renewed = heldPerformer(m, router, 'log', TEXT, (command: string) => second.push(command));
    held.reach(renewed);
    inputs.push('b');

    expect(first).toEqual(['a']);
    expect(second).toEqual(['b']);
    expect(router.bindings()).toEqual([{ source: 'writer', port: 'log' }]);
  });

  it('refuses a binding once disposed', () => {
    const m = createMachine();
    const gone = heldPerformer(m, createRouter(m), 'log', TEXT, () => {});
    const inputs = m.pushChannel<Grip<string>>('inputs');

    gone.dispose();

    expect(gone.accept({ name: 'late', type: gripType(TEXT), stream: () => from(m, inputs) })).toEqual({
      ok: false,
      reason: 'closed',
    });
  });

  it('keeps the heap at the same size after 10 and after 1000 targets created, reached, used and disposed', () => {
    const m = createMachine();
    const router = createRouter(m);
    const inputs = m.pushChannel<string>('inputs');
    const held = pickUp(m, 'writer', writer, gripType(TEXT), from(m, inputs), []);
    let performed = 0;
    const cycle = (): void => {
      const target = heldPerformer(m, router, 'log', TEXT, () => performed++);
      held.reach(target);
      inputs.push('x');
      held.leave('log');
      target.dispose();
      inputs.push('y');
    };

    for (let i = 0; i < 10; i++) cycle();
    const early = m.heapSize();
    for (let i = 0; i < 1000; i++) cycle();

    expect(m.heapSize()).toBe(early);
    expect(performed).toBe(1010);
  });
});
