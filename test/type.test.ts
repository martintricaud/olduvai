import { describe, expect, it } from 'vitest';
import { max, record, sum, vector } from '../src/monoid';
import type { Monoid } from '../src/monoid';
import {
  booleanType,
  compatible,
  opaqueType,
  recordType,
  scalarType,
  setType,
  signature,
  stringType,
  vectorType,
} from '../src/type';

describe('a type', () => {
  it('recognises the values of its shape and no other', () => {
    expect(scalarType.is(3)).toBe(true);
    expect(scalarType.is('3')).toBe(false);
    expect(booleanType.is(false)).toBe(true);
    expect(vectorType(2).is([1, 2])).toBe(true);
    expect(vectorType(2).is([1, 2, 3])).toBe(false);
    expect(vectorType(2).is([1, 'x'])).toBe(false);
    expect(setType(scalarType).is(new Set([1, 2]))).toBe(true);
    expect(setType(scalarType).is(new Set(['a']))).toBe(false);
  });

  it('recognises a record by its fields, and tolerates fields it does not name', () => {
    const motion = recordType({ d: vectorType(2), p: scalarType });

    expect(motion.is({ d: [1, 2], p: 0.5 })).toBe(true);
    expect(motion.is({ d: [1, 2], p: 0.5, extra: true })).toBe(true);
    expect(motion.is({ d: [1, 2] })).toBe(false);
    expect(motion.is(null)).toBe(false);
  });
});

describe('compatible', () => {
  it('accepts equal shapes', () => {
    expect(compatible(scalarType, scalarType)).toEqual({ ok: true });
    expect(compatible(vectorType(2), vectorType(2))).toEqual({ ok: true });
    expect(compatible(setType(scalarType), setType(scalarType))).toEqual({ ok: true });
  });

  it('refuses a vector of another length, and says where and why', () => {
    expect(compatible(vectorType(2), vectorType(3))).toEqual({
      ok: false,
      at: '$',
      why: 'vector of 2 where vector of 3 is expected',
    });
  });

  it('refuses another kind', () => {
    expect(compatible(scalarType, vectorType(2))).toMatchObject({ ok: false, at: '$' });
    expect(compatible(booleanType, scalarType)).toMatchObject({ ok: false });
  });

  it('accepts a record source that has more fields than the port expects', () => {
    const pen = recordType({ d: vectorType(2), p: scalarType, tilt: vectorType(2) });
    const port = recordType({ d: vectorType(2), p: scalarType });

    expect(compatible(pen, port)).toEqual({ ok: true });
  });

  it('refuses a record source that lacks a field, or holds it with another shape, and gives the path', () => {
    const port = recordType({ d: vectorType(2), p: scalarType });

    expect(compatible(recordType({ d: vectorType(2) }), port)).toEqual({
      ok: false,
      at: '$.p',
      why: 'field missing',
    });
    expect(compatible(recordType({ d: vectorType(3), p: scalarType }), port)).toMatchObject({
      ok: false,
      at: '$.d',
    });
  });

  it('gives the path of a mismatch inside a set', () => {
    expect(compatible(setType(scalarType), setType(booleanType))).toMatchObject({ ok: false, at: '$<element>' });
  });
});

describe('opaque and string types', () => {
  const isFunction = (value: unknown): value is (n: number) => number => typeof value === 'function';

  it('recognises a string, and a value by the test an opaque type is given', () => {
    expect(stringType.is('a')).toBe(true);
    expect(stringType.is(1)).toBe(false);
    expect(opaqueType('endo', isFunction).is((n: number) => n)).toBe(true);
    expect(opaqueType('endo', isFunction).is(3)).toBe(false);
  });

  it('holds two opaque types compatible when their names are equal, and only then', () => {
    expect(compatible(opaqueType('endo', isFunction), opaqueType('endo', isFunction))).toEqual({ ok: true });
    expect(compatible(opaqueType('endo', isFunction), opaqueType('command', isFunction))).toEqual({
      ok: false,
      at: '$',
      why: '"endo" where "command" is expected',
    });
    expect(compatible(stringType, scalarType)).toMatchObject({ ok: false });
  });
});

describe('signature', () => {
  it('declares a type with a merge that passes the laws on its samples', () => {
    const declaredSignature = signature(vectorType(2), vector(2), [
      [1, 2],
      [0, -3],
    ]);

    expect(declaredSignature.merge.concat([1, 2], [10, 20])).toEqual([11, 22]);
    expect(declaredSignature.type.is([1, 2])).toBe(true);
  });

  it('declares a record signature', () => {
    const motion = signature(recordType({ d: vectorType(2), p: scalarType }), record({ d: vector(2), p: max }), [
      { d: [1, 2], p: 0.2 },
      { d: [10, 20], p: 0.7 },
    ]);

    expect(motion.merge.concat({ d: [1, 2], p: 0.2 }, { d: [10, 20], p: 0.7 })).toEqual({ d: [11, 22], p: 0.7 });
  });

  it('refuses a merge that breaks a law on its samples', () => {
    const keepLast: Monoid<number> = { empty: 0, concat: (_a, b) => b };

    expect(() => signature(scalarType, keepLast, [1, 2])).toThrow(/commutativity/);
  });

  it('refuses samples and merged values that do not have the declared type', () => {
    // The merge is lawful on these samples; they are vectors of 3 where the type says 2.
    expect(() =>
      signature(vectorType(2), vector(3), [
        [1, 2, 3],
        [4, 5, 6],
      ]),
    ).toThrow(/declared type/);
    expect(() => signature(scalarType, sum, [1, 2])).not.toThrow();
  });
});
