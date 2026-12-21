import { describe, expect, it } from 'vitest';
import { linearChart } from '../src/chart';
import { changesType, constrainedSubstrate, reactConstrained } from '../src/constrained';
import type { Changes, ConstrainedEvent, ConstrainedState, Relations } from '../src/constrained';
import { above, bijection, equal, Range } from '../src/constraint';
import { traps } from '../src/contract';
import type { Goal } from '../src/contract';
import { displace, displacementGrip, displacementInstrument } from '../src/displacement';
import type { DisplacementFeed, DisplacementInput } from '../src/displacement';
import { createMachine } from '../src/machine';
import { createRouter } from '../src/routing';
import { from } from '../src/signal';
import { gripType, pickUp } from '../src/substrate';
import type { Addressed, Grip } from '../src/substrate';
import { present } from '../src/machine';
import type { Instrument } from '../src/instrument';

const everything = (ids: readonly string[], set = new Range()): Readonly<Record<string, Range>> =>
  Object.fromEntries(ids.map((id) => [id, set]));

/** One value per pixel. */
const chart = linearChart([0, 1000], [0, 1000]);

/** Displace, unchanged, in one or two hands over related numbers. */
const bench = (initial: Readonly<Record<string, number>>, relations: Relations) => {
  const m = createMachine();
  const group = constrainedSubstrate(m, createRouter(m), 'group', initial, relations);
  const hand = (name: string) => {
    const inputs = m.pushChannel<DisplacementFeed>(`${name} inputs`);
    const held = pickUp(m, name, displacementInstrument(displace), displacementGrip, from(m, inputs), Object.values(group.targets));
    const feed = (to: string, input: DisplacementInput): void => inputs.push({ kind: 'feed', input, to: `group.${to}` });
    return {
      ...held,
      press: (on: string): void => {
        feed(on, { kind: 'move', p: { x: group.current()[on], y: 0 } });
        feed(on, { kind: 'press', target: { chart, value: group.current()[on] } });
      },
      to: (on: string, x: number): void => feed(on, { kind: 'move', p: { x, y: 0 } }),
      release: (on: string): void => feed(on, { kind: 'release' }),
    };
  };
  return { group, hand, m };
};

const rounded = (values: Readonly<Record<string, number>>): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(values).map(([id, v]) => [id, Math.round(v * 1e4) / 1e4]));

describe('rubber bands between knobs (dissertation, figure 9.8)', () => {
  it('ties two knobs while the program runs, keeps their difference, and unties them', () => {
    const { group, hand } = bench({ a: 10, b: 30, c: 50 }, { allowed: everything(['a', 'b', 'c']), rules: [] });
    const left = hand('left');
    left.press('a');
    left.to('a', 15);
    expect(rounded(group.current())).toEqual({ a: 15, b: 30, c: 50 });
    group.link({ id: 'band', strength: Infinity, rules: [equal('band', 'a', 'b', 15)] });
    left.to('a', 25);
    expect(rounded(group.current())).toEqual({ a: 25, b: 40, c: 50 });
    left.release('a');
    left.press('b');
    left.to('b', 60);
    expect(rounded(group.current())).toEqual({ a: 45, b: 60, c: 50 });
    group.unlink('band');
    left.to('b', 70);
    expect(rounded(group.current())).toEqual({ a: 45, b: 70, c: 50 });
  });

  it('handles a ring of bands', () => {
    const { group, hand } = bench(
      { a: 0, b: 0, c: 0 },
      { allowed: everything(['a', 'b', 'c']), rules: [equal('ab', 'a', 'b'), equal('bc', 'b', 'c'), equal('ca', 'c', 'a')] },
    );
    const one = hand('one');
    one.press('b');
    one.to('b', 12);
    expect(rounded(group.current())).toEqual({ a: 12, b: 12, c: 12 });
  });

  it('breaks the band, or loses the knob, whichever is weaker', () => {
    const pulled = (band: number, grip: number) => {
      const { group, hand } = bench(
        { a: 0, b: 0 },
        { allowed: { a: new Range(), b: new Range(0, 10) }, rules: [], grip: () => grip },
      );
      group.link({ id: 'band', strength: band, rules: [equal('band', 'a', 'b')] });
      const one = hand('one');
      one.press('a');
      one.to('a', 18);
      const before = rounded(group.current());
      one.to('a', 40);
      return { before, after: rounded(group.current()), broken: group.broken(), holder: group.holder('a') };
    };
    expect(pulled(20, Infinity)).toEqual({ before: { a: 10, b: 10 }, after: { a: 40, b: 10 }, broken: ['band'], holder: 'one' });
    expect(pulled(Infinity, 20)).toEqual({ before: { a: 10, b: 10 }, after: { a: 10, b: 10 }, broken: ['a'], holder: undefined });
  });

  it('refuses a link that has no solution, and keeps the values', () => {
    const { group } = bench({ a: 0, b: 50 }, { allowed: { a: new Range(0, 10), b: new Range(40, 60) }, rules: [] });
    group.link({ id: 'band', strength: Infinity, rules: [equal('band', 'a', 'b')] });
    expect(group.refused()).toMatch(/band/);
    expect([group.links(), group.current()]).toEqual([[], { a: 0, b: 50 }]);
  });
});

describe('two hands', () => {
  it('two swatches keep their distance in brightness, whichever is held', () => {
    const { group, hand } = bench({ dark: 40, light: 90 }, { allowed: everything(['dark', 'light'], new Range(0, 100)), rules: [equal('distance', 'dark', 'light', 50)] });
    const one = hand('one');
    one.press('dark');
    one.to('dark', 80);
    expect(rounded(group.current())).toEqual({ dark: 50, light: 100 });
    one.to('dark', 20);
    expect(rounded(group.current())).toEqual({ dark: 20, light: 70 });
  });

  it('two hands that disagree meet halfway, in either order of arrival', () => {
    const both = (first: 'left' | 'right') => {
      const { group, hand } = bench({ a: 50, b: 50 }, { allowed: everything(['a', 'b']), rules: [equal('tied', 'a', 'b')] });
      const hands = { left: hand('left'), right: hand('right') };
      hands.left.press('a');
      hands.right.press('b');
      const moves = { left: () => hands.left.to('a', 20), right: () => hands.right.to('b', 100) };
      moves[first]();
      moves[first === 'left' ? 'right' : 'left']();
      return rounded(group.current());
    };
    expect(both('left')).toEqual({ a: 60, b: 60 });
    expect(both('right')).toEqual({ a: 60, b: 60 });
  });
});

describe('a group: one hand on several values', () => {
  type Sent = Grip<Changes<number>>;
  /** Sends what it is given. */
  const relay: Instrument<Sent, null, Addressed<Sent>> = {
    initial: null,
    transfer: (effect) => [null, present({ to: 'group.place', effect })],
  };
  const placed = (grip: number) => {
    const { group, m } = bench(
      { x: 0, y: 0, mark: 0 },
      {
        allowed: { x: new Range(0, 0), y: new Range(), mark: new Range() },
        rules: [equal('follows', 'y', 'mark', 100)],
        groups: { place: ['x', 'y'] },
        grip: (held) => (held === 'place' ? grip : Infinity),
      },
    );
    const inputs = m.pushChannel<Sent>('inputs');
    const held = pickUp(m, 'hand', relay, gripType(changesType<number>(['x', 'y'])), from(m, inputs), Object.values(group.targets));
    return { group, held, to: (x: number, y: number) => inputs.push({ kind: 'apply', command: { x: () => x, y: () => y } }), inputs };
  };

  it('moves a position, binds only to the group, and leaves other values to the rules', () => {
    const { group, held, to, inputs } = placed(Infinity);
    expect(held.bound).toEqual(['group.place']);
    inputs.push({ kind: 'begin' });
    to(0, 30);
    expect(rounded(group.current())).toEqual({ x: 0, y: 30, mark: 130 });
    expect(group.holder('place')).toBe('hand');
  });

  it('loses its hold at a distance on screen, not at a distance along one axis', () => {
    const lost = (x: number) => {
      const { group, to, inputs } = placed(50);
      inputs.push({ kind: 'begin' });
      to(x, 10);
      return [group.broken(), group.holder('place'), Math.round(group.gap())];
    };
    expect(lost(40)).toEqual([[], 'hand', 40]);
    expect(lost(60)).toEqual([['place'], undefined, 0]);
  });

  it('values put from outside obey the rules too', () => {
    const { group } = placed(Infinity);
    group.put({ y: 5 });
    expect(rounded(group.current())).toEqual({ x: 0, y: 5, mark: 105 });
  });
});

describe('five boxes that never overlap', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const boxes = (): Relations => ({
    allowed: everything(ids, new Range(0, 400)),
    rules: ids.slice(1).map((id, i) => above(`${ids[i]} before ${id}`, ids[i], id, 50)),
  });
  const start = { a: 0, b: 60, c: 130, d: 200, e: 300 };

  it('pushes only the boxes in the way, and stops at the wall', () => {
    const { group, hand } = bench(start, boxes());
    const one = hand('one');
    one.press('b');
    one.to('b', 100);
    expect(rounded(group.current())).toEqual({ a: 0, b: 100, c: 150, d: 200, e: 300 });
    one.to('b', 390);
    expect(rounded(group.current())).toEqual({ a: 0, b: 250, c: 300, d: 350, e: 400 });
  });

  it('a hand that goes back undoes what it pushed', () => {
    const { group, hand } = bench(start, boxes());
    const one = hand('one');
    one.press('b');
    one.to('b', 390);
    one.to('b', 60);
    expect(rounded(group.current())).toEqual(start);
  });

  it('costs little per move', () => {
    const { hand } = bench(start, boxes());
    const one = hand('one');
    one.press('b');
    for (let i = 0; i < 300; i++) one.to('b', i);
    const began = performance.now();
    for (let i = 0; i < 1000; i++) one.to('b', (i * 7) % 400);
    const each = (performance.now() - began) / 1000;
    console.log(`five boxes: ${each.toFixed(3)} ms per move`);
    expect(each).toBeLessThan(4);
  });
});

/** Skilling (2004), as in .personal-notes/probe/constraints-coupling.mjs: 4 sliders of 5 bits. */
const N = 4;
const B = 5;
const toAxes = (index: number): readonly number[] => {
  const X = new Array<number>(N).fill(0);
  for (let k = 0; k < N * B; k++) if (Math.floor(index / 2 ** (N * B - 1 - k)) % 2) X[k % N] |= 1 << (B - 1 - Math.floor(k / N));
  let t = X[N - 1] >> 1;
  for (let i = N - 1; i > 0; i--) X[i] ^= X[i - 1];
  X[0] ^= t;
  for (let Q = 2; Q !== 1 << B; Q <<= 1)
    for (let i = N - 1; i >= 0; i--)
      if (X[i] & Q) X[0] ^= Q - 1;
      else {
        t = (X[0] ^ X[i]) & (Q - 1);
        X[0] ^= t;
        X[i] ^= t;
      }
  return X;
};
const toIndex = (axes: readonly number[]): number => {
  const X = [...axes];
  let t = 0;
  for (let Q = 1 << (B - 1); Q > 1; Q >>= 1)
    for (let i = 0; i < N; i++)
      if (X[i] & Q) X[0] ^= Q - 1;
      else {
        t = (X[0] ^ X[i]) & (Q - 1);
        X[0] ^= t;
        X[i] ^= t;
      }
  for (let i = 1; i < N; i++) X[i] ^= X[i - 1];
  t = 0;
  for (let Q = 1 << (B - 1); Q > 1; Q >>= 1) if (X[N - 1] & Q) t ^= Q - 1;
  let index = 0;
  for (let k = 0; k < N * B; k++) index = index * 2 + (((X[k % N] ^ t) >> (B - 1 - Math.floor(k / N))) & 1);
  return index;
};

describe('the macro-slider of Muesli, with a band between two sliders (chapter 6)', () => {
  const sliders = ['x0', 'x1', 'x2', 'x3'];
  const start = { t: toIndex([12, 12, 7, 20]), x0: 12, x1: 12, x2: 7, x3: 20 };
  const relations: Relations = {
    allowed: { t: new Range(0, 2 ** (N * B) - 1), ...everything(sliders, new Range(0, 2 ** B - 1)) },
    rules: [bijection('hilbert', ['t'], sliders, ([t]) => toAxes(Math.round(t)), (x) => [toIndex(x.map(Math.round))])],
    // The macro-slider is computed from the sliders, unless it is held.
    stay: { t: -1 },
  };
  const band = { id: 'band', strength: 1e3, rules: [equal('band', 'x0', 'x1')] };

  it('a slider moves its neighbour through the band, and the macro-slider follows', () => {
    const { group, hand } = bench(start, relations);
    group.link(band);
    const one = hand('one');
    one.press('x0');
    one.to('x0', 19);
    expect(group.current()).toEqual({ t: toIndex([19, 19, 7, 20]), x0: 19, x1: 19, x2: 7, x3: 20 });
    expect(group.broken()).toEqual([]);
  });

  it('the macro-slider moves the four sliders, and the band breaks where it cannot hold', () => {
    const { group, hand } = bench(start, relations);
    group.link(band);
    const one = hand('one');
    one.press('t');
    one.to('t', start.t + 1000);
    const [x0, x1, x2, x3] = toAxes(start.t + 1000);
    expect(x0).not.toBe(x1);
    expect(rounded(group.current())).toEqual({ t: start.t + 1000, x0, x1, x2, x3 });
    expect(group.broken()).toEqual(['band']);
  });

  it('a band that never breaks refuses the macro-slider, and says so', () => {
    const { group, hand } = bench(start, relations);
    group.link({ ...band, strength: Infinity });
    const one = hand('one');
    one.press('t');
    one.to('t', start.t + 1000);
    expect(group.current()).toEqual(start);
    expect(group.refused()).toMatch(/could not be satisfied|nothing is left/);
    one.release('t');
    expect(group.holder('t')).toBeUndefined();
  });
});

describe('the contract of an instrument, over every reachable state', () => {
  const ids = ['a', 'b'];
  const relations: Relations = { allowed: everything(ids, new Range(0, 40)), rules: [above('order', 'a', 'b', 10)] };
  const start: ConstrainedState = { values: { a: 0, b: 20 }, rest: { a: 0, b: 20 }, links: [], holds: {}, gap: 0, broken: [], refused: undefined };
  const grip = (on: string, by: string, sent: Grip<Changes<number>>): ConstrainedEvent => ({ kind: 'grip', on, signed: { by, grip: sent } });
  const acts = (on: string, by: string): readonly ConstrainedEvent[] => [
    grip(on, by, { kind: 'begin' }),
    grip(on, by, { kind: 'end' }),
    ...[0, 20, 40].map((v) => grip(on, by, { kind: 'apply', command: { [on]: () => v } })),
  ];
  const held = (state: ConstrainedState): boolean => state.holds.a?.by === 'me';
  const goals: readonly Goal<ConstrainedState>[] = [
    { name: 'release', when: held, reach: (state) => !held(state), by: 'forced' },
    { name: 'target', when: (state) => state.holds.a === undefined, reach: held, by: 'forced' },
  ];
  const wall = (id: string, on: string, v: number): ConstrainedEvent => ({
    kind: 'link',
    link: { id, strength: Infinity, rules: [{ id, on: [on], narrow: () => [Range.only(v)] }] },
  });
  const world = [...acts('b', 'other'), wall('pin a', 'a', 0), wall('pin b', 'b', 10), { kind: 'unlink', id: 'pin a' } as const];
  const key = ({ values, rest, links, holds }: ConstrainedState): string =>
    JSON.stringify([rounded(values), rounded(rest), links.map((link) => link.id).sort(), Object.entries(holds).sort()]);

  it('nobody is trapped, with another hand and with pins that come and go', () => {
    for (const strength of [Infinity, 15]) {
      const tuned = { ...relations, grip: () => strength };
      const out = traps({ start, step: (s, e: ConstrainedEvent) => reactConstrained(tuned, s, e), user: acts('a', 'me'), world, key }, goals);
      console.log(`grip ${strength}: ${out.states} states`);
      expect(out.traps).toEqual([]);
    }
  });

  it('finds the trap when releasing needs the solver to succeed', () => {
    const stubborn = (state: ConstrainedState, event: ConstrainedEvent): ConstrainedState =>
      event.kind === 'grip' && event.signed.grip.kind === 'end' && state.links.length === 2 ? state : reactConstrained(relations, state, event);
    const out = traps({ start, step: stubborn, user: acts('a', 'me'), world, key }, goals);
    expect(out.traps.map((trap) => trap.goal)).toContain('release');
    expect(out.traps[0].path).toHaveLength(3);
  });
});

describe('random gestures', () => {
  it('rules always hold, whatever two hands do, and the heap does not grow', () => {
    let seed = 3;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const ids = ['a', 'b', 'c', 'd'];
    const { group, hand, m } = bench(
      { a: 0, b: 20, c: 40, d: 60 },
      { allowed: everything(ids, new Range(0, 100)), rules: [above('ab', 'a', 'b', 5), above('bc', 'b', 'c', 5), equal('ad', 'a', 'd', 60)] },
    );
    const hands = [hand('left'), hand('right')];
    const on = ['a', 'c'];
    let heap = 0;
    for (let i = 0; i < 600; i++) {
      const h = random(2);
      const what = random(8);
      if (what === 0) hands[h].press(on[h]);
      else if (what === 1) hands[h].release(on[h]);
      else hands[h].to(on[h], random(140) - 20);
      const { a, b, c, d } = group.current();
      expect(group.refused()).toBeUndefined();
      expect(b - a).toBeGreaterThan(5 - 1e-6);
      expect(c - b).toBeGreaterThan(5 - 1e-6);
      expect(Math.abs(d - a - 60)).toBeLessThan(1e-6);
      if (i === 100) heap = m.heapSize();
    }
    expect(m.heapSize()).toBe(heap);
    for (const each of hands) each.drop();
    expect([group.holder('a'), group.holder('c')]).toEqual([undefined, undefined]);
  });
});
