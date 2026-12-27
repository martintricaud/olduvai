import { describe, expect, it } from 'vitest';
import { constrainedSubstrate, reactConstrained } from '../src/constrained';
import type { ConstrainedEvent, ConstrainedState, Relations } from '../src/constrained';
import { above, Cyclic, equal, Range } from '../src/constraint';
import { interval } from '../src/domain';
import type { Domain } from '../src/domain';
import { createMachine } from '../src/machine';
import { vector } from '../src/monoid';
import { axis, createRouter, source } from '../src/routing';
import { from } from '../src/signal';
import { pickUp } from '../src/substrate';
import { signature, vectorType } from '../src/type';
import { displaceValues, inputsOf, openValuePorts, valuesGrip } from '../src/values';
import type { ValuesControl } from '../src/values';

const MOVEMENT = signature(vectorType(2), vector(2), [
  [1, 0],
  [-2, 3],
]);
const random = (seed: number) => (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
const round = (values: Readonly<Record<string, number>>) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Math.round(value * 1e6) / 1e6]));

/** Five members with different ranges and charts. `m0` pushes `wall`, which stops at 90; `twin` follows `m1`. */
const MEMBERS = ['m0', 'm1', 'm2', 'm3', 'm4'] as const;
const DOMAINS: Readonly<Record<string, Domain>> = {
  m0: interval(0, 100, 200),
  m1: interval(0, 100, 200),
  m2: interval(0, 10, 200),
  m3: interval(-50, 50, 100),
  m4: interval(0, 100, 400),
};
const INITIAL = { m0: 20, m1: 60, m2: 5, m3: 0, m4: 90, wall: 80, twin: 65 };
const ALONE = Object.fromEntries(MEMBERS.map((each) => [`only_${each}`, [each]]));
const relations = (slack = Infinity): Relations => ({
  allowed: {
    m0: new Range(0, 100),
    m1: new Range(0, 100),
    m2: new Range(0, 10),
    m3: new Range(-50, 50),
    m4: new Range(0, 100),
    wall: new Range(0, 90),
    twin: new Range(0, 100),
  },
  rules: [above('push', 'm0', 'wall', 10), equal('tie', 'm1', 'twin', 5)],
  groups: { all: MEMBERS, ...ALONE },
  slack: () => slack,
});

const START: ConstrainedState = { values: INITIAL, rest: INITIAL, links: [], holds: {}, gap: 0, broken: [], refused: undefined };
const grip = (on: string, by: string, sent: unknown): ConstrainedEvent =>
  ({ kind: 'grip', on, signed: { by, grip: sent } }) as ConstrainedEvent;
const moveBy = (id: string, by: number) => ({ kind: 'apply', command: { [id]: (v: number) => v + by } });

describe('the slack of a hold: how far what a hand asks may get from what it holds', () => {
  /** A hand on `m0` goes 150 past a stop at 80 that comes from a rule, then comes back by 160. */
  const drag = (slack: number) => {
    const rel = relations(slack);
    let state = reactConstrained(rel, START, grip('only_m0', 'hand', { kind: 'begin' }));
    return [50, 50, 50, -10, -10, -40, -50, -50].map((by) => {
      state = reactConstrained(rel, state, grip('only_m0', 'hand', moveBy('m0', by)));
      return { m0: state.values.m0, wall: state.values.wall, gap: state.gap };
    });
  };

  it('without slack given, the same position of the hand gives the same value', () => {
    const seen = drag(Infinity);
    expect(seen.map(({ m0 }) => m0)).toEqual([70, 80, 80, 80, 80, 80, 60, 10]);
    expect(seen[2].gap).toBe(90);
  });

  it('with a slack of 0, the value moves as soon as the hand comes back', () => {
    const seen = drag(0);
    expect(seen.map(({ m0 }) => m0)).toEqual([70, 80, 80, 70, 60, 20, 0, 0]);
    expect(seen.every(({ gap }) => gap === 0)).toBe(true);
  });

  it('in between, the hand is followed after the slack', () => {
    const seen = drag(15);
    expect(seen.map(({ m0 }) => m0)).toEqual([70, 80, 80, 80, 75, 35, 0, 0]);
    expect(Math.max(...seen.map(({ gap }) => gap))).toBe(15);
  });

  it('a value that a rule pushed comes back when the hand does', () => {
    expect(drag(0).map(({ wall }) => wall)).toEqual([80, 90, 90, 80, 80, 80, 80, 80]);
  });

  it('follows the short way round on a cyclic value', () => {
    const rel: Relations = { allowed: { h: new Cyclic(360, 0, 90) }, rules: [], slack: () => 0 };
    const start: ConstrainedState = { ...START, values: { h: 80 }, rest: { h: 80 } };
    let state = reactConstrained(rel, start, grip('h', 'hand', { kind: 'begin' }));
    state = reactConstrained(rel, state, grip('h', 'hand', moveBy('h', 40)));
    expect(state.values.h).toBe(90);
    state = reactConstrained(rel, state, grip('h', 'hand', moveBy('h', -10)));
    expect(state.values.h).toBe(80);
  });
});

/** A substrate, a pointer, and hands that are `displaceValues` with every port fed by the pointer's x. */
const world = (slack = Infinity) => {
  const m = createMachine();
  const router = createRouter(m);
  const substrate = constrainedSubstrate(m, router, 's', INITIAL, relations(slack));
  const pointer = m.pushChannel<readonly number[]>('pointer');
  const x = axis(m, source('pointer', MOVEMENT, () => from(m, pointer)), 0);
  let states = 0;
  m.output(substrate.states(), () => void states++);
  const hand = (name: string, names: readonly string[], group: string, fed = true) => {
    const { ports } = openValuePorts(router, name, names);
    const controls = m.pushChannel<ValuesControl>(`${name}:controls`);
    pickUp(m, name, displaceValues(names, DOMAINS), valuesGrip(names), inputsOf(m, ports, from(m, controls)), Object.values(substrate.targets));
    if (fed) for (const each of names) ports[each].bind(x);
    return {
      press: () => controls.push({ kind: 'press', to: `s.${group}`, values: substrate.current() }),
      release: () => controls.push({ kind: 'release' }),
      abort: () => controls.push({ kind: 'abort' }),
    };
  };
  return { substrate, hand, move: (dx: number) => pointer.push([dx, 0]), states: () => states };
};

describe('moving several values: one instrument on a group is n instruments on n values', () => {
  /** Four gestures of twelve moves each, ended by a release or an abort. `elsewhere` is a hand that holds `m2` throughout. */
  const session = (kind: 'parallel' | 'single', seed: number, slack: number, elsewhere: boolean) => {
    const w = world(slack);
    if (elsewhere) w.hand('other', ['m2'], 'only_m2', false).press();
    const hands = kind === 'parallel' ? MEMBERS.map((each) => w.hand(`h_${each}`, [each], `only_${each}`)) : [w.hand('h', MEMBERS, 'all')];
    const next = random(seed);
    const trace: unknown[] = [];
    for (let gesture = 0; gesture < 4; gesture++) {
      hands.forEach((each) => each.press());
      for (let i = 0; i < 12; i++) {
        w.move(Math.round((next() - 0.45) * 160));
        trace.push(round(w.substrate.current()));
      }
      const aborts = next() < 0.3;
      hands.forEach((each) => (aborts ? each.abort() : each.release()));
      trace.push(round(w.substrate.current()));
    }
    return { trace, states: w.states() };
  };

  for (const slack of [Infinity, 15, 0])
    for (const elsewhere of [false, true])
      it(`after every move, with a slack of ${slack}${elsewhere ? ', while another hand holds one of the values' : ''}`, () => {
        for (let seed = 1; seed <= 20; seed++)
          expect(session('single', seed, slack, elsewhere).trace).toEqual(session('parallel', seed, slack, elsewhere).trace);
      });

  it('settles once per move, where n instruments settle n times', () => {
    const [single, parallel] = [session('single', 1, Infinity, false), session('parallel', 1, Infinity, false)];
    expect(parallel.states).toBeGreaterThan(4 * single.states);
  });
});

describe('a value is in one hold at most', () => {
  it('a hand on a group does not move a value another hand holds, even once that hand lets go', () => {
    const w = world();
    const other = w.hand('other', ['m2'], 'only_m2', false);
    const hand = w.hand('h', MEMBERS, 'all');
    other.press();
    hand.press();
    w.move(20);
    expect(w.substrate.current().m2).toBe(5);
    expect(w.substrate.current().m0).toBe(30);
    other.release();
    w.move(20);
    expect(w.substrate.current().m2).toBe(5);
    hand.release();
    hand.press();
    w.move(20);
    expect(w.substrate.current().m2).toBe(6);
  });

  it('a hand on a value does not move it while a group that has it is held', () => {
    const w = world();
    const hand = w.hand('h', MEMBERS, 'all', false);
    const other = w.hand('other', ['m2'], 'only_m2');
    hand.press();
    other.press();
    w.move(20);
    expect(w.substrate.current().m2).toBe(5);
    expect(w.substrate.holder('only_m2')).toBeUndefined();
  });
});
