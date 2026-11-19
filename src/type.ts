import { declared } from './monoid';
import type { Monoid } from './monoid';

/** The structure of a value: data that the two ends of a binding can compare at run time. */
export type Shape =
  | { readonly kind: 'scalar' }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'string' }
  | { readonly kind: 'opaque'; readonly name: string }
  | { readonly kind: 'vector'; readonly length: number }
  | { readonly kind: 'set'; readonly of: Shape }
  | { readonly kind: 'record'; readonly fields: Readonly<Record<string, Shape>> };

/** A shape together with the test that a value has it. `T` is the TypeScript type of such values. */
export type Type<T> = {
  readonly shape: Shape;
  readonly is: (value: unknown) => value is T;
};

const isNumber = (value: unknown): value is number => typeof value === 'number';

export const scalarType: Type<number> = { shape: { kind: 'scalar' }, is: isNumber };

export const booleanType: Type<boolean> = {
  shape: { kind: 'boolean' },
  is: (value): value is boolean => typeof value === 'boolean',
};

export const stringType: Type<string> = {
  shape: { kind: 'string' },
  is: (value): value is string => typeof value === 'string',
};

/**
 * A type known by its name only, for values whose structure cannot be compared: a function, a command.
 * Two opaque types are compatible when their names are equal.
 */
export const opaqueType = <T>(name: string, is: (value: unknown) => value is T): Type<T> => ({
  shape: { kind: 'opaque', name },
  is,
});

/** Functions from a value of `of` to a value of `of`. Only "is a function" can be tested at run time. */
export const endoType = <T>(of: Type<T>): Type<(value: T) => T> =>
  opaqueType(`endo ${JSON.stringify(of.shape)}`, (value): value is (value: T) => T => typeof value === 'function');

export const vectorType = (length: number): Type<readonly number[]> => ({
  shape: { kind: 'vector', length },
  is: (value): value is readonly number[] =>
    Array.isArray(value) && value.length === length && value.every(isNumber),
});

export const setType = <T>(of: Type<T>): Type<ReadonlySet<T>> => ({
  shape: { kind: 'set', of: of.shape },
  is: (value): value is ReadonlySet<T> => value instanceof Set && [...value].every(of.is),
});

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

export const recordType = <R extends object>(fields: { readonly [K in keyof R]: Type<R[K]> }): Type<R> => {
  const entries: ReadonlyArray<readonly [string, Type<unknown>]> = Object.entries(fields);
  return {
    shape: { kind: 'record', fields: Object.fromEntries(entries.map(([key, type]) => [key, type.shape])) },
    is: (value): value is R => isObject(value) && entries.every(([key, type]) => type.is(value[key])),
  };
};

/** Whether a value of the source's shape can go where the port's shape is expected. */
export type Compatibility = { readonly ok: true } | { readonly ok: false; readonly at: string; readonly why: string };

const COMPATIBLE: Compatibility = { ok: true };

const mismatch = (at: string, why: string): Compatibility => ({ ok: false, at, why });

const describe = (shape: Shape): string =>
  shape.kind === 'vector' ? `vector of ${shape.length}` : shape.kind === 'opaque' ? `"${shape.name}"` : shape.kind;

const compare = (source: Shape, port: Shape, at: string): Compatibility => {
  if (source.kind !== port.kind) return mismatch(at, `${describe(source)} where ${describe(port)} is expected`);
  if (source.kind === 'vector' && port.kind === 'vector')
    return source.length === port.length
      ? COMPATIBLE
      : mismatch(at, `${describe(source)} where ${describe(port)} is expected`);
  if (source.kind === 'opaque' && port.kind === 'opaque')
    return source.name === port.name
      ? COMPATIBLE
      : mismatch(at, `${describe(source)} where ${describe(port)} is expected`);
  if (source.kind === 'set' && port.kind === 'set') return compare(source.of, port.of, `${at}<element>`);
  if (source.kind === 'record' && port.kind === 'record') {
    const failures = Object.entries(port.fields).flatMap(([key, expected]): Compatibility[] => {
      const found = source.fields[key];
      const path = `${at}.${key}`;
      const result = found === undefined ? mismatch(path, 'field missing') : compare(found, expected, path);
      return result.ok ? [] : [result];
    });
    return failures[0] ?? COMPATIBLE;
  }
  return COMPATIBLE;
};

/**
 * Structural compatibility: equal kinds, equal vector lengths, and for a record every field the port
 * expects, present in the source with a compatible shape. A source may have fields the port ignores.
 * On a mismatch, `at` is the path of the first one, from `$`.
 */
export const compatible = (source: Type<unknown>, port: Type<unknown>): Compatibility =>
  compare(source.shape, port.shape, '$');

/** What a stream of changes declares: the type of a change, and how two changes merge. */
export type Signature<T> = {
  readonly type: Type<T>;
  readonly merge: Monoid<T>;
};

/**
 * Declares a signature. Throws when a sample or a merged value does not have the type,
 * or when the merge breaks a law of commutative monoids on the samples.
 */
export const signature = <T>(type: Type<T>, merge: Monoid<T>, samples: readonly T[]): Signature<T> => {
  declared(merge, samples);
  const produced = [merge.empty, ...samples.flatMap((a) => samples.map((b) => merge.concat(a, b)))];
  if (![...samples, ...produced].every(type.is))
    throw new Error('a sample, the empty value or a merged value does not have the declared type');
  return { type, merge };
};
