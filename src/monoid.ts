/**
 * How two changes that reach the same state are merged.
 * `concat` must be associative and commutative, and `empty` must be neutral for it:
 * every arrival order of the same changes then gives the same state.
 */
export type Monoid<T> = {
  readonly empty: T;
  readonly concat: (a: T, b: T) => T;
};

export const sum: Monoid<number> = { empty: 0, concat: (a, b) => a + b };

export const max: Monoid<number> = { empty: -Infinity, concat: (a, b) => Math.max(a, b) };

export const min: Monoid<number> = { empty: Infinity, concat: (a, b) => Math.min(a, b) };

/** True once one change is true. */
export const or: Monoid<boolean> = { empty: false, concat: (a, b) => a || b };

export const union = <T>(): Monoid<ReadonlySet<T>> => ({
  empty: new Set<T>(),
  concat: (a, b) => new Set([...a, ...b]),
});

const zero = (): number => 0;

/** Vectors of `n` numbers, added component by component. */
export const vector = (n: number): Monoid<readonly number[]> => ({
  empty: Array.from({ length: n }, zero),
  concat: (a, b) => a.map((x, i) => x + b[i]),
});

/** Records merged field by field, each field by its own monoid. */
export function record<R extends object>(monoids: { readonly [K in keyof R]: Monoid<R[K]> }): Monoid<R> {
  function build(field: <K extends keyof R>(key: K) => R[K]): R {
    const built: Partial<R> = {};
    for (const key in monoids) built[key] = field(key);
    // Every key of R is assigned above, which TypeScript cannot see: the one assertion of this module.
    return built as R;
  }
  return {
    empty: build((key) => monoids[key].empty),
    concat: (a, b) => build((key) => monoids[key].concat(a[key], b[key])),
  };
}

/**
 * Bags of values kept in the order `order` gives, merged by union.
 * The merge is commutative provided `order` ranks two different values differently.
 */
export const bag = <T>(order: (a: T, b: T) => number): Monoid<readonly T[]> => ({
  empty: [],
  concat: (a, b) => [...a, ...b].sort(order),
});

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

/**
 * Structural equality for the values the provided monoids produce.
 * Numbers are equal up to rounding: floating-point addition is associative only up to rounding.
 */
export const equalValues = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' && typeof b === 'number')
    return a === b || (a !== a && b !== b) || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
  if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every((x) => b.has(x));
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((x, i) => equalValues(x, b[i]));
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => equalValues(a[key], b[key]));
  }
  return a === b;
};

export type Law = 'associativity' | 'neutral element' | 'commutativity';

export const LAWS: readonly Law[] = ['associativity', 'neutral element', 'commutativity'];

/**
 * The laws that `monoid` breaks on `samples`. An empty result proves nothing about other values.
 */
export const violations = <T>(
  monoid: Monoid<T>,
  samples: readonly T[],
  equals: (a: T, b: T) => boolean = equalValues,
): Law[] => {
  const { empty, concat } = monoid;
  const holds: Readonly<Record<Law, boolean>> = {
    associativity: samples.every((a) =>
      samples.every((b) => samples.every((c) => equals(concat(concat(a, b), c), concat(a, concat(b, c))))),
    ),
    'neutral element': samples.every((a) => equals(concat(a, empty), a) && equals(concat(empty, a), a)),
    commutativity: samples.every((a) => samples.every((b) => equals(concat(a, b), concat(b, a)))),
  };
  return LAWS.filter((law) => !holds[law]);
};

/**
 * Returns `monoid` once it has passed the three laws on `samples`, and throws naming the laws it breaks.
 * At least two samples are required, since one sample cannot show an order dependence.
 */
export const declared = <T>(
  monoid: Monoid<T>,
  samples: readonly T[],
  equals: (a: T, b: T) => boolean = equalValues,
): Monoid<T> => {
  if (samples.length < 2) throw new Error('a merge is declared with at least two samples');
  const broken = violations(monoid, samples, equals);
  if (broken.length > 0)
    throw new Error(`the merge is not a commutative monoid on its samples: it breaks ${broken.join(', ')}`);
  return monoid;
};
