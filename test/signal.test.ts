import { describe, expect, it } from 'vitest';
import { createMachine } from '../src/machine';
import type { Machine, Stream } from '../src/machine';
import { sum, vector } from '../src/monoid';
import { filter, from, interleave, map, sampledBy, scan, snapshot, switchTo, zipWith } from '../src/signal';

const collected = <A>(m: Machine, stream: Stream<A>): A[] => {
  const seen: A[] = [];
  m.output(stream, (value) => seen.push(value));
  return seen;
};

const add = (a: number, b: number): number => a + b;

const permutations = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));

describe('map, filter and scan', () => {
  it('transform, drop and accumulate the inputs of a channel', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const doubled = collected(m, map(m, (x) => x * 2, from(m, pen)));
    const odd = collected(m, filter(m, (x) => x % 2 === 1, from(m, pen)));
    const total = collected(m, scan(m, add, 0, from(m, pen)));
    const oddTotal = collected(m, scan(m, add, 100, filter(m, (x) => x % 2 === 1, from(m, pen))));

    for (const value of [1, 2, 3]) pen.push(value);

    expect(doubled).toEqual([2, 4, 6]);
    expect(odd).toEqual([1, 3]);
    expect(total).toEqual([1, 3, 6]);
    expect(oddTotal).toEqual([101, 104]);
  });
});

describe('interleave', () => {
  it('gives the same final state for all 24 arrival orders of four inputs on two channels', () => {
    const inputs: readonly (readonly ['left' | 'right', number])[] = [
      ['left', 1],
      ['right', 20],
      ['left', 300],
      ['right', 4000],
    ];

    const finals = permutations(inputs).map((order) => {
      const m = createMachine();
      const channels = { left: m.pushChannel<number>('left'), right: m.pushChannel<number>('right') };
      const states = collected(m, scan(m, add, 0, interleave(m, sum, from(m, channels.left), from(m, channels.right))));
      for (const [name, value] of order) channels[name].push(value);
      return states.at(-1);
    });

    expect(finals.length).toBe(24);
    expect(new Set(finals)).toEqual(new Set([4321]));
  });

  it('holds every value of both streams, one per step', () => {
    const m = createMachine();
    const left = m.pushChannel<number>('left');
    const right = m.pushChannel<number>('right');
    const seen = collected(m, interleave(m, sum, from(m, left), from(m, right)));

    left.push(1);
    right.push(2);
    left.push(3);

    expect(seen).toEqual([1, 2, 3]);
  });

  it('merges by the declared operation the two values one input produces on both sides', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const seen = collected(m, interleave(m, sum, from(m, pen), map(m, (x) => x * 10, from(m, pen))));

    pen.push(1);
    pen.push(2);

    expect(seen).toEqual([11, 22]);
  });

  it('merges vectors component by component', () => {
    const m = createMachine();
    const pen = m.pushChannel<readonly number[]>('pen');
    const seen = collected(m, interleave(m, vector(2), from(m, pen), from(m, pen)));

    pen.push([1, 2]);

    expect(seen).toEqual([[2, 4]]);
  });

  it('keeps the heap at the same size after 10 and after 100000 steps of a merge and a fold', () => {
    const m = createMachine();
    const left = m.pushChannel<number>('left');
    const right = m.pushChannel<number>('right');
    m.output(scan(m, add, 0, interleave(m, sum, from(m, left), from(m, right))), () => {});

    for (let i = 0; i < 10; i++) (i % 3 ? left : right).push(1);
    const early = m.heapSize();
    for (let i = 0; i < 100000; i++) (i % 3 ? left : right).push(1);

    expect(m.heapSize()).toBe(early);
  });
});

describe('snapshot', () => {
  it('applies the latest value of the second stream to each value of the first, and emits for the first only', () => {
    const m = createMachine();
    const delta = m.pushChannel<number>('delta');
    const gain = m.pushChannel<number>('gain');
    const seen = collected(m, snapshot(m, (d, g) => d * g, from(m, delta), 0.5, from(m, gain)));

    delta.push(10);
    gain.push(2);
    delta.push(10);

    expect(seen).toEqual([5, 20]);
  });

  it('uses the new value of the second stream when one input produces both', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const seen = collected(m, snapshot(m, (d, g) => d * g, from(m, pen), 1, map(m, (x) => x + 1, from(m, pen))));

    pen.push(3);

    expect(seen).toEqual([12]);
  });
});

describe('zipWith', () => {
  it('emits the pair of latest values each time either stream produces one', () => {
    const m = createMachine();
    const a = m.pushChannel<number>('a');
    const b = m.pushChannel<string>('b');
    const seen = collected(m, zipWith(m, (x, y) => `${x}${y}`, 0, from(m, a), '-', from(m, b)));

    a.push(1);
    b.push('x');
    a.push(2);

    expect(seen).toEqual(['1-', '1x', '2x']);
  });
});

describe('switchTo', () => {
  it('follows the stream built by the latest order, and the first stream until then', () => {
    const m = createMachine();
    const wheel = m.pushChannel<number>('wheel');
    const knob = m.pushChannel<number>('knob');
    const orders = m.pushChannel<() => Stream<number>>('orders');
    const seen = collected(m, switchTo(m, from(m, wheel), from(m, orders)));

    wheel.push(1);
    knob.push(100);
    orders.push(() => from(m, knob));
    wheel.push(2);
    knob.push(3);

    expect(seen).toEqual([1, 3]);
  });

  it('leaves the stream it stopped following available to its other consumers', () => {
    const m = createMachine();
    const wheel = m.pushChannel<number>('wheel');
    const knob = m.pushChannel<number>('knob');
    const orders = m.pushChannel<() => Stream<number>>('orders');
    m.output(switchTo(m, from(m, wheel), from(m, orders)), () => {});
    const elsewhere = collected(m, from(m, wheel));

    orders.push(() => from(m, knob));
    wheel.push(2);

    expect(elsewhere).toEqual([2]);
  });

  it('keeps the heap at the same size after 10 and after 10000 switches', () => {
    const m = createMachine();
    const wheel = m.pushChannel<number>('wheel');
    const knob = m.pushChannel<number>('knob');
    const orders = m.pushChannel<() => Stream<number>>('orders');
    m.output(switchTo(m, from(m, wheel), from(m, orders)), () => {});
    const swap = (i: number): void => {
      orders.push(() => from(m, i % 2 ? wheel : knob));
      wheel.push(i);
      knob.push(i);
    };

    for (let i = 0; i < 10; i++) swap(i);
    const early = m.heapSize();
    for (let i = 0; i < 10000; i++) swap(i);

    expect(m.heapSize()).toBe(early);
  });
});

describe('sampledBy', () => {
  it('emits at each tick the merge of what arrived since the previous one, and nothing for a quiet interval', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const frame = m.pushChannel<number>('frame');
    const seen = collected(m, sampledBy(m, sum, from(m, pen), from(m, frame)));

    pen.push(1);
    pen.push(2);
    expect(seen).toEqual([]);
    frame.push(0);
    frame.push(1);
    pen.push(10);
    frame.push(2);

    expect(seen).toEqual([3, 10]);
  });
});
