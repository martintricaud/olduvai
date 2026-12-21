import { describe, expect, it } from 'vitest';
import { above, bijection, equal, Range, settle } from '../src/constraint';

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
