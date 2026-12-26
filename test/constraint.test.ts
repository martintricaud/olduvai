import { describe, expect, it } from 'vitest';
import { above, bijection, Cyclic, equal, Range, settle } from '../src/constraint';

describe('settle', () => {
  it('agrees with every solution found by enumeration, on random problems', () => {
    let seed = 9;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const ids = ['a', 'b', 'c', 'd'];
    const digits = Array.from({ length: 8 }, (_, i) => i);
    const grid = digits.flatMap((a) => digits.flatMap((b) => digits.flatMap((c) => digits.map((d) => [a, b, c, d]))));
    let solvable = 0;
    for (let t = 0; t < 400; t++) {
      const drawn = Array.from({ length: 1 + random(4) }, (_, i) => {
        const x = random(4);
        return { id: `r${i}`, x, y: (x + 1 + random(3)) % 4, by: random(7) - 3, exact: random(2) === 0 };
      });
      const solutions = grid.filter((v) => drawn.every((r) => (r.exact ? v[r.y] === v[r.x] + r.by : v[r.y] >= v[r.x] + r.by)));
      const target = random(16) - 4;
      const out = settle(
        {
          values: Object.fromEntries(ids.map((id) => [id, random(8)])),
          allowed: Object.fromEntries(ids.map((id) => [id, new Range(0, 7)])),
          rules: drawn.map((r) => (r.exact ? equal : above)(r.id, ids[r.x], ids[r.y], r.by)),
        },
        [{ on: 'a', target, rank: 1 }],
      );
      expect(out.ok).toBe(solutions.length > 0);
      if (!out.ok) continue;
      solvable++;
      const nearest = Math.min(...solutions.map(([a]) => Math.abs(a - target)));
      expect(Math.abs(out.values.a - target)).toBeCloseTo(nearest, 4);
      for (const r of drawn) {
        const excess = out.values[ids[r.y]] - out.values[ids[r.x]] - r.by;
        expect(r.exact ? Math.abs(excess) : -excess).toBeLessThan(1e-5);
      }
    }
    expect(solvable).toBeGreaterThan(100);
  });

  it('never reports as settled values that break a rule it could not use', () => {
    const square = bijection('square', ['x'], ['y'], ([x]) => [x * x], ([y]) => [Math.sqrt(y)]);
    const state = { values: { x: 2, y: 4 }, allowed: { x: new Range(0, 10), y: new Range(0, 100) }, rules: [square], stay: { y: -1 } };
    expect(settle(state, [{ on: 'x', target: 3, rank: 1 }])).toEqual({ ok: true, values: { x: 3, y: 9 } });
    expect(settle({ ...state, rules: [square, equal('pin', 'x', 'y')] }, [{ on: 'x', target: 3, rank: 1 }]).ok).toBe(false);
  });
});

describe('Cyclic', () => {
  const hues = new Cyclic(360);

  it('wraps a value into [0, period), and a second wrap changes nothing', () => {
    expect(hues.nearest(370)).toEqual({ value: 10, distance: 0 });
    expect(hues.nearest(-10).value).toBe(350);
    // 360 - 1e-14 rounds to 360; the value must still be 0 and not 360.
    expect(hues.nearest(-1e-14).value).toBe(0);
    for (const v of [370, -10, -1e-14, 720.5, -725, 359.99999999999994]) {
      const once = hues.nearest(v).value;
      expect(hues.nearest(once).value).toBe(once);
    }
  });

  it('measures the shorter way round the circle', () => {
    expect(hues.distance(350, 10)).toBe(20);
    expect(hues.distance(10, 350)).toBe(20);
    expect(hues.distance(10, 370)).toBe(0);
  });

  it('meets a Cyclic set of the same period as itself, and a Range as that range wrapped into the period', () => {
    expect(hues.meet(new Cyclic(360)).same(hues)).toBe(true);
    const arc = hues.meet(new Range(350, 370));
    expect(arc.same(new Cyclic(360, -10, 20))).toBe(true);
    expect(arc.nearest(5)).toEqual({ value: 5, distance: 0 });
    expect(arc.nearest(30)).toEqual({ value: 10, distance: 20 });
    expect(arc.nearest(340)).toEqual({ value: 350, distance: 10 });
    expect(hues.meet(new Range(-100, 300)).same(hues)).toBe(true);
    expect(hues.meet(new Range(5, 1)).empty).toBe(true);
  });

  it('leaves nothing where two arcs have two pieces in common', () => {
    const long = new Cyclic(360, 250, 210);

    expect(long.meet(new Range(0, 300)).empty).toBe(true);
    expect(long.meet(new Range(270, 300)).same(new Cyclic(360, 270, 30))).toBe(true);
  });

  it('refuses to meet a Cyclic set of another period', () => {
    expect(() => hues.meet(new Cyclic(1))).toThrow();
  });

  it('lets a wish past the period continue from 0', () => {
    const state = { values: { h: 350 }, allowed: { h: hues }, rules: [] };

    expect(settle(state, [{ on: 'h', target: 370, rank: 1 }])).toEqual({ ok: true, values: { h: 10 } });
    expect(settle(state, [{ on: 'h', target: -5, rank: 1 }])).toEqual({ ok: true, values: { h: 355 } });
  });
});
