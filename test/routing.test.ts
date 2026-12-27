import { describe, expect, it } from 'vitest';
import { createMachine } from '../src/machine';
import type { Machine, Stream } from '../src/machine';
import { max, min, or, record, sum, vector } from '../src/monoid';
import { axis, createRouter, levelPort, port, source, statePort } from '../src/routing';
import type { Binding } from '../src/routing';
import { from, scan } from '../src/signal';
import { booleanType, recordType, scalarType, signature, vectorType } from '../src/type';

const collected = <A>(m: Machine, stream: Stream<A>): A[] => {
  const seen: A[] = [];
  m.output(stream, (value) => seen.push(value));
  return seen;
};

const AMOUNT = signature(scalarType, sum, [1, -2]);
const LEVEL = signature(booleanType, or, [true, false]);
const MOVEMENT = signature(vectorType(2), vector(2), [
  [1, 0],
  [-2, 3],
]);

/** A machine with a router, a scalar port named "speed" and two scalar sources. */
const setup = () => {
  const m = createMachine();
  const router = createRouter(m);
  const wheel = m.pushChannel<number>('wheel');
  const knob = m.pushChannel<number>('knob');
  const speed = router.open(port('speed', AMOUNT));
  return {
    m,
    router,
    wheel,
    knob,
    speed,
    wheelSource: source('wheel', AMOUNT, () => from(m, wheel)),
    knobSource: source('knob', AMOUNT, () => from(m, knob)),
    seen: collected(m, speed.stream()),
  };
};

const permutations = <T>(items: readonly T[]): T[][] =>
  items.length < 2
    ? [[...items]]
    : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));

describe('bind', () => {
  it('delivers the values of a bound source to the port, and nothing before the binding', () => {
    const { wheel, speed, wheelSource, seen } = setup();

    wheel.push(1);
    speed.bind(wheelSource);
    wheel.push(2);
    wheel.push(3);

    expect(seen).toEqual([2, 3]);
  });

  it('refuses a source of another shape with the reason, and leaves the table unchanged', () => {
    const { m, router, speed } = setup();
    const pen = m.pushChannel<readonly number[]>('pen');

    const verdict = speed.bind(source('pen', MOVEMENT, () => from(m, pen)));

    expect(verdict).toEqual({
      ok: false,
      reason: 'type-mismatch',
      at: '$',
      why: 'vector of 2 where scalar is expected',
    });
    expect(router.bindings()).toEqual([]);
  });

  it('refuses to bind the same source to the same port twice', () => {
    const { router, speed, wheelSource } = setup();
    speed.bind(wheelSource);

    expect(speed.bind(wheelSource)).toEqual({ ok: false, reason: 'already-bound' });
    expect(router.bindings().length).toBe(1);
  });

  it('gives the same accumulated value for every arrival order of the inputs of two sources', () => {
    const inputs: readonly (readonly ['wheel' | 'knob', number])[] = [
      ['wheel', 1],
      ['knob', 20],
      ['wheel', 300],
      ['knob', 4000],
    ];

    const finals = permutations(inputs).map((order) => {
      const { m, wheel, knob, speed, wheelSource, knobSource } = setup();
      speed.bind(wheelSource);
      speed.bind(knobSource);
      const totals = collected(m, scan(m, (state, change: number) => state + change, 0, speed.stream()));
      const channels = { wheel, knob };
      for (const [name, value] of order) channels[name].push(value);
      return totals.at(-1);
    });

    expect(new Set(finals)).toEqual(new Set([4321]));
  });

  it('binds a record source that has more fields than the port expects, and merges the expected ones', () => {
    const m = createMachine();
    const router = createRouter(m);
    type Pen = { readonly d: readonly number[]; readonly p: number; readonly id: number };
    const pen = m.pushChannel<Pen>('pen');
    const wide = signature(
      recordType({ d: vectorType(2), p: scalarType, id: scalarType }),
      record({ d: vector(2), p: max, id: max }),
      [
        { d: [1, 0], p: 0.1, id: 1 },
        { d: [0, 2], p: 0.5, id: 1 },
      ],
    );
    const narrow = signature(recordType({ d: vectorType(2), p: scalarType }), record({ d: vector(2), p: max }), [
      { d: [1, 0], p: 0.1 },
      { d: [0, 2], p: 0.5 },
    ]);
    const motion = router.open(port('motion', narrow));
    const seen = collected(m, motion.stream());

    expect(motion.bind(source('pen', wide, () => from(m, pen))).ok).toBe(true);
    pen.push({ d: [3, 4], p: 0.9, id: 7 });

    expect(seen).toEqual([{ d: [3, 4], p: 0.9, id: 7 }]);
  });
});

describe('unbind and rebind', () => {
  it('follows the new source only after a rebinding, while the old source still reaches its other consumers', () => {
    const { m, wheel, knob, speed, wheelSource, knobSource, seen } = setup();
    const elsewhere = collected(m, from(m, wheel));
    const first = speed.bind(wheelSource);
    wheel.push(1);

    if (first.ok) first.unbind();
    speed.bind(knobSource);
    wheel.push(2);
    knob.push(3);

    expect(seen).toEqual([1, 3]);
    expect(elsewhere).toEqual([1, 2]);
  });

  it('delivers nothing to a port whose last source was unbound', () => {
    const { wheel, speed, wheelSource, seen } = setup();
    const bound = speed.bind(wheelSource);

    if (bound.ok) bound.unbind();
    wheel.push(5);

    expect(seen).toEqual([]);
  });

  it('ignores a second call of the same unbind', () => {
    const { router, speed, wheelSource, knobSource } = setup();
    const bound = speed.bind(wheelSource);
    speed.bind(knobSource);

    if (bound.ok) {
      bound.unbind();
      bound.unbind();
    }

    expect(router.bindings()).toEqual([{ source: 'knob', port: 'speed' }]);
  });

  it('keeps the heap at the same size after 10 and after 10000 rebindings of one port', () => {
    const { m, wheel, knob, speed, wheelSource, knobSource } = setup();
    let release = (): void => {};
    const swap = (i: number): void => {
      release();
      const bound = speed.bind(i % 2 ? wheelSource : knobSource);
      if (bound.ok) release = bound.unbind;
      wheel.push(i);
      knob.push(i);
    };

    for (let i = 0; i < 10; i++) swap(i);
    const early = m.heapSize();
    for (let i = 0; i < 10000; i++) swap(i);

    expect(m.heapSize()).toBe(early);
  });
});

describe('the routing table', () => {
  it('lists exactly the current bindings', () => {
    const { m, router, speed, wheelSource, knobSource } = setup();
    const gain = router.open(port('gain', AMOUNT));
    const first = speed.bind(wheelSource);
    gain.bind(knobSource);
    speed.bind(knobSource);

    expect(router.bindings()).toEqual([
      { source: 'wheel', port: 'speed' },
      { source: 'knob', port: 'gain' },
      { source: 'knob', port: 'speed' },
    ]);

    if (first.ok) first.unbind();

    expect(router.bindings()).toEqual([
      { source: 'knob', port: 'gain' },
      { source: 'knob', port: 'speed' },
    ]);
    expect(m.heapSize()).toBeGreaterThan(0);
  });

  it('is a stream that produces the table once per bind and once per unbind, and not for a refusal', () => {
    const { m, router, speed, wheelSource, knobSource } = setup();
    const tables: (readonly Binding[])[] = collected(m, router.changes());
    const pen = m.pushChannel<readonly number[]>('pen');

    const first = speed.bind(wheelSource);
    speed.bind(knobSource);
    speed.bind(source('pen', MOVEMENT, () => from(m, pen)));
    if (first.ok) first.unbind();

    expect(tables.map((table) => table.length)).toEqual([1, 2, 1]);
  });

  it('drops the bindings of a port that is closed, refuses a later one, and lets the name be opened again', () => {
    const { m, router, speed, wheel, wheelSource, knobSource, seen } = setup();
    speed.bind(wheelSource);
    wheel.push(1);

    speed.close();
    wheel.push(2);

    expect(seen).toEqual([1]);
    expect(router.bindings()).toEqual([]);
    expect(speed.bind(knobSource)).toEqual({ ok: false, reason: 'closed' });

    const again = router.open(port('speed', AMOUNT));
    const later = collected(m, again.stream());
    again.bind(wheelSource);
    wheel.push(3);
    expect(later).toEqual([3]);
  });
});

describe('axis', () => {
  it('is a scalar source of one component of a vector source, named after it and merged by sum', () => {
    const m = createMachine();
    const router = createRouter(m);
    const pointer = m.pushChannel<readonly number[]>('pointer');
    const movement = source('pointer:movement', MOVEMENT, () => from(m, pointer));
    const y = axis(m, movement, 1);
    const speed = router.open(port('speed', AMOUNT));
    const seen = collected(m, speed.stream());

    expect(y.name).toBe('pointer:movement[1]');
    expect(y.type.shape).toEqual({ kind: 'scalar' });
    expect(y.merge).toBe(sum);
    expect(speed.bind(y).ok).toBe(true);
    pointer.push([3, -1]);
    pointer.push([2, 4]);

    expect(seen).toEqual([-1, 4]);
    expect(router.bindings()).toEqual([{ source: 'pointer:movement[1]', port: 'speed' }]);
  });

  it('is refused by a vector port with the reason', () => {
    const m = createMachine();
    const router = createRouter(m);
    const pointer = m.pushChannel<readonly number[]>('pointer');
    const x = axis(m, source('pointer:movement', MOVEMENT, () => from(m, pointer)), 0);
    const delta = router.open(port('delta', MOVEMENT));

    expect(delta.bind(x)).toEqual({ ok: false, reason: 'type-mismatch', at: '$', why: 'scalar where vector of 2 is expected' });
    expect(router.bindings()).toEqual([]);
  });

  it('throws for a component the vector does not have', () => {
    const m = createMachine();
    const pointer = m.pushChannel<readonly number[]>('pointer');
    const movement = source('pointer:movement', MOVEMENT, () => from(m, pointer));

    expect(() => axis(m, movement, 2)).toThrow(/no component 2/);
    expect(() => axis(m, movement, -1)).toThrow(/no component -1/);
  });
});

describe('two changes to the table in one step', () => {
  it('give a table that holds both', () => {
    const { m, router, wheel, speed, wheelSource, knobSource } = setup();
    const gain = router.open(port('gain', AMOUNT));
    // A bind made from an output runs inside the step that the output reacts to.
    m.output(from(m, wheel), () => {
      speed.bind(knobSource);
      gain.bind(wheelSource);
    });

    wheel.push(1);

    expect(router.bindings()).toEqual([
      { source: 'knob', port: 'speed' },
      { source: 'wheel', port: 'gain' },
    ]);
  });
});

/** A machine with a router, a level port named "snap" and two levels over push channels, Q and Shift. */
const levels = () => {
  const m = createMachine();
  const router = createRouter(m);
  const q = m.pushChannel<boolean>('q');
  const shift = m.pushChannel<boolean>('shift');
  const snap = router.open(levelPort('snap'));
  return {
    m,
    router,
    q,
    shift,
    snap,
    qLevel: source('q', LEVEL, () => from(m, q)),
    shiftLevel: source('shift', LEVEL, () => from(m, shift)),
    seen: collected(m, snap.stream()),
  };
};

describe('level ports', () => {
  it('is on while either of two levels is on, and off once both are off', () => {
    const { q, shift, snap, qLevel, shiftLevel, seen } = levels();
    snap.bind(qLevel);
    snap.bind(shiftLevel);

    q.push(true);
    expect(seen.at(-1)).toBe(true);

    shift.push(true);
    q.push(false);
    expect(seen.at(-1)).toBe(true);

    shift.push(false);
    expect(seen.at(-1)).toBe(false);
  });

  it('turns off in the step after a source that is on is unbound, without a value of that source', () => {
    const { q, snap, qLevel, seen } = levels();
    const verdict = snap.bind(qLevel);
    q.push(true);

    if (verdict.ok) verdict.unbind();

    expect(seen).toEqual([true, false]);
  });

  it('turns on at once when a source whose current is true is bound, and not for a source without current', () => {
    const { m, q, snap, qLevel, seen } = levels();
    q.push(true);
    snap.bind(qLevel);

    expect(qLevel.current).toBeUndefined();
    expect(seen).toEqual([]);

    const held = m.pushChannel<boolean>('held');
    snap.bind(source('held', LEVEL, () => from(m, held), () => true));

    expect(seen).toEqual([true]);
  });

  it('refuses a scalar source, and lists a level source bound to it like any binding', () => {
    const { m, router, snap, qLevel } = levels();
    const wheel = m.pushChannel<number>('wheel');

    expect(snap.bind(source('wheel', AMOUNT, () => from(m, wheel)))).toEqual({
      ok: false,
      reason: 'type-mismatch',
      at: '$',
      why: 'scalar where boolean is expected',
    });

    snap.bind(qLevel);

    expect(router.bindings()).toEqual([{ source: 'q', port: 'snap' }]);
  });
});

/** A machine with a router, a scalar state port named "grid" under `min` and two scalar sources. */
const grids = () => {
  const m = createMachine();
  const router = createRouter(m);
  const dial = m.pushChannel<number>('dial');
  const field = m.pushChannel<number>('field');
  const grid = router.open(statePort('grid', signature(scalarType, min, [0, 5, Infinity])));
  return {
    m,
    router,
    dial,
    field,
    grid,
    dialSource: source('dial', AMOUNT, () => from(m, dial)),
    fieldSource: source('field', AMOUNT, () => from(m, field)),
    seen: collected(m, grid.stream()),
  };
};

describe('state ports', () => {
  it('gives the smaller of the last values of two scalar sources under min', () => {
    const { dial, field, grid, dialSource, fieldSource, seen } = grids();
    grid.bind(dialSource);
    grid.bind(fieldSource);

    dial.push(15);
    field.push(5);
    dial.push(1);
    dial.push(45);

    expect(seen).toEqual([15, 5, 1, 5]);
  });

  it('gives the neutral element, Infinity, in the step after its one source is unbound', () => {
    const { dial, grid, dialSource, seen } = grids();
    const verdict = grid.bind(dialSource);
    dial.push(15);

    if (verdict.ok) verdict.unbind();

    expect(seen).toEqual([15, Infinity]);
  });

  it('takes the value of a source whose current is 5 when it is bound, without a value of that source', () => {
    const { m, grid, seen } = grids();
    const held = m.pushChannel<number>('held');

    grid.bind(source('held', AMOUNT, () => from(m, held), () => 5));

    expect(seen).toEqual([5]);
  });

  it('refuses a boolean source, and lists a scalar source bound to it like any binding', () => {
    const { m, router, grid, dialSource } = grids();
    const q = m.pushChannel<boolean>('q');

    expect(grid.bind(source('q', LEVEL, () => from(m, q)))).toEqual({
      ok: false,
      reason: 'type-mismatch',
      at: '$',
      why: 'boolean where scalar is expected',
    });

    grid.bind(dialSource);

    expect(router.bindings()).toEqual([{ source: 'dial', port: 'grid' }]);
  });
});
