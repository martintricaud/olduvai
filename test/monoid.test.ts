import { describe, expect, it } from 'vitest';
import { bag, declared, equalValues, max, min, or, record, sum, union, vector, violations } from '../src/monoid';
import type { Monoid } from '../src/monoid';

const NUMBERS = [0, 1, -3, 0.1, 0.2, 0.3, 250];

describe('the provided monoids', () => {
  it('break no law on their samples', () => {
    expect(violations(sum, NUMBERS)).toEqual([]);
    expect(violations(max, NUMBERS)).toEqual([]);
    expect(violations(min, NUMBERS)).toEqual([]);
    expect(violations(or, [true, false])).toEqual([]);
    expect(violations(union<string>(), [new Set(['a']), new Set(['b', 'c']), new Set<string>()])).toEqual([]);
    expect(violations(vector(2), [[1, 2], [0.1, -4], [30, 0]])).toEqual([]);
  });

  it('have a neutral element that changes nothing', () => {
    expect(sum.concat(7, sum.empty)).toBe(7);
    expect(max.concat(-7, max.empty)).toBe(-7);
    expect(min.concat(7, min.empty)).toBe(7);
    expect(or.concat(false, or.empty)).toBe(false);
    expect(vector(3).concat([1, 2, 3], vector(3).empty)).toEqual([1, 2, 3]);
  });
});

describe('record', () => {
  const motion = record({ d: vector(2), p: max });

  it('merges two records field by field, each field by its own monoid', () => {
    expect(motion.concat({ d: [1, 2], p: 0.2 }, { d: [10, 20], p: 0.7 })).toEqual({ d: [11, 22], p: 0.7 });
    expect(motion.empty).toEqual({ d: [0, 0], p: -Infinity });
  });

  it('breaks no law on its samples', () => {
    const samples = [
      { d: [1, 2], p: 0.2 },
      { d: [10, 20], p: 0.7 },
      { d: [-3, 0.5], p: 0 },
    ];
    expect(violations(motion, samples)).toEqual([]);
  });
});

describe('bag', () => {
  const byName = bag<{ readonly by: string }>((a, b) => (a.by < b.by ? -1 : a.by > b.by ? 1 : 0));

  it('merges two bags into one kept in the given order, whichever comes first', () => {
    const a = [{ by: 'a' }, { by: 'c' }];
    const b = [{ by: 'b' }];

    expect(byName.concat(a, b)).toEqual([{ by: 'a' }, { by: 'b' }, { by: 'c' }]);
    expect(byName.concat(b, a)).toEqual(byName.concat(a, b));
  });

  it('breaks no law on bags whose values the order tells apart', () => {
    expect(violations(byName, [[{ by: 'a' }], [{ by: 'b' }, { by: 'd' }], [{ by: 'c' }], []])).toEqual([]);
  });
});

describe('violations', () => {
  const keepLast: Monoid<number> = { empty: 0, concat: (_a, b) => b };
  const text: Monoid<string> = { empty: '', concat: (a, b) => a + b };
  const wrongEmpty: Monoid<number> = { empty: 1, concat: (a, b) => a + b };
  const mean: Monoid<number> = { empty: 0, concat: (a, b) => (a + b) / 2 };

  it('reports commutativity for a merge that keeps the last change', () => {
    expect(violations(keepLast, NUMBERS)).toContain('commutativity');
  });

  it('reports commutativity, and only it, for string concatenation', () => {
    expect(violations(text, ['a', 'b', 'cd'])).toEqual(['commutativity']);
  });

  it('reports the neutral element, and only it, for a sum whose empty is 1', () => {
    expect(violations(wrongEmpty, NUMBERS)).toEqual(['neutral element']);
  });

  it('reports associativity for a mean, which is commutative', () => {
    const broken = violations(mean, [1, 2, 4]);
    expect(broken).toContain('associativity');
    expect(broken).not.toContain('commutativity');
  });

  it('does not take the rounding of floating-point addition for a broken law', () => {
    expect(0.1 + 0.2 + 0.3).not.toBe(0.1 + (0.2 + 0.3));
    expect(violations(sum, [0.1, 0.2, 0.3])).toEqual([]);
  });
});

describe('declared', () => {
  it('returns a monoid that passes the laws on its samples', () => {
    expect(declared(sum, NUMBERS)).toBe(sum);
  });

  it('throws for a merge that breaks a law, and names the law', () => {
    const keepLast: Monoid<number> = { empty: 0, concat: (_a, b) => b };
    expect(() => declared(keepLast, NUMBERS)).toThrow(/commutativity/);
  });

  it('throws when given fewer than two samples', () => {
    expect(() => declared(sum, [1])).toThrow(/two samples/);
  });
});

describe('equalValues', () => {
  it('compares sets, arrays and records by content', () => {
    expect(equalValues(new Set([1, 2]), new Set([2, 1]))).toBe(true);
    expect(equalValues([1, [2, 3]], [1, [2, 3]])).toBe(true);
    expect(equalValues({ a: 1, b: [2] }, { a: 1, b: [2] })).toBe(true);
    expect(equalValues({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(equalValues([1, 2], [1, 3])).toBe(false);
  });

  it('holds two numbers equal up to rounding, and no further', () => {
    expect(equalValues(0.1 + 0.2, 0.3)).toBe(true);
    expect(equalValues(1, 1.000001)).toBe(false);
    expect(equalValues(-Infinity, -Infinity)).toBe(true);
  });
});
