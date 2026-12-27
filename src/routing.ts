import type { Channel, Machine, Stream } from './machine';
import { bag, equalValues, or, sum } from './monoid';
import type { Monoid } from './monoid';
import { from, interleave, map, never, refine, switchTo } from './signal';
import { booleanType, compatible, scalarType, signature } from './type';
import type { Signature, Type } from './type';

/** A named stream of changes that can be bound to a port. `stream` builds it anew at each binding. */
export type Source<T> = {
  readonly name: string;
  readonly type: Type<T>;
  readonly merge: Monoid<T>;
  readonly stream: () => Stream<T>;
  /** The last value the source produced, for a source that has a state, such as a key's level. */
  readonly current?: () => T;
};

/** A source; `current` is set only when it is given. */
export const source = <T>(
  name: string,
  declared: Signature<T>,
  stream: () => Stream<T>,
  current?: () => T,
): Source<T> => ({
  name,
  type: declared.type,
  merge: declared.merge,
  stream,
  ...(current === undefined ? {} : { current }),
});

/**
 * The `i`-th component of a vector source, as a scalar source named `${name}[i]` and merged by `sum`.
 * Throws when `vectors` is not a vector source or has no component `i`.
 */
export const axis = (m: Machine, vectors: Source<readonly number[]>, i: number): Source<number> => {
  const shape = vectors.type.shape;
  if (shape.kind !== 'vector') throw new Error(`axis of "${vectors.name}", which is not a vector source`);
  if (!Number.isInteger(i) || i < 0 || i >= shape.length)
    throw new Error(`"${vectors.name}" has no component ${i}: it is a vector of ${shape.length}`);
  return {
    name: `${vectors.name}[${i}]`,
    type: scalarType,
    merge: sum,
    stream: () => map(m, (vector: readonly number[]) => vector[i], vectors.stream()),
  };
};

/**
 * A named input of an action. With `join: 'changes'`, the port's stream interleaves the changes of the sources
 * bound to it, merged by its merge. With `join: 'states'`, it carries the join, under its merge, of the last value
 * of each source that feeds it.
 */
export type Port<T> = {
  readonly name: string;
  readonly type: Type<T>;
  readonly merge: Monoid<T>;
  readonly join: 'changes' | 'states';
};

export const port = <T>(name: string, declared: Signature<T>): Port<T> => ({
  name,
  type: declared.type,
  merge: declared.merge,
  join: 'changes',
});

/**
 * A port whose value is the join, under the commutative monoid `join`, of the last value of each source that
 * feeds it, and `join.empty` while no source does. A source that stops feeding it changes the join without a
 * value of that source, and so does a source that begins to feed it with a `current()`; a source without
 * `current` counts as `join.empty` until it produces a value. The port's stream may produce the same value twice
 * in a row: a consumer that needs changes only compares each value with the previous one.
 */
export const statePort = <T>(name: string, declared: Signature<T>): Port<T> => ({
  name,
  type: declared.type,
  merge: declared.merge,
  join: 'states',
});

/** The state port of booleans under `or`: on while one of the sources that feed it is on. */
export const levelPort = (name: string): Port<boolean> => statePort(name, signature(booleanType, or, [true, false]));

/** One line of the routing table. */
export type Binding = { readonly source: string; readonly port: string };

export type BindVerdict =
  | { readonly ok: true; readonly unbind: () => void }
  | { readonly ok: false; readonly reason: 'type-mismatch'; readonly at: string; readonly why: string }
  | { readonly ok: false; readonly reason: 'already-bound' }
  | { readonly ok: false; readonly reason: 'closed' };

/**
 * What `bind` reads of a source. Each value is tested against the port's type when it arrives.
 * A state port also reads `current` when the source begins to feed it.
 */
export type Bindable = Pick<Source<unknown>, 'name' | 'type' | 'stream' | 'current'>;

/** A port opened on a router. A rule names a port by this value. */
export type OpenedPort<T> = {
  readonly name: string;
  readonly type: Type<T>;
  /** Builds the port's stream from the sources bound now; it follows later bindings. */
  readonly stream: () => Stream<T>;
  readonly bind: (candidate: Bindable) => BindVerdict;
  /** Unbinds every source and frees the port's name. A later `bind` is refused. */
  readonly close: () => void;
};

/** What a rule reads of a level: a boolean source, on while it last produced true. */
export type Level = Pick<Source<boolean>, 'name' | 'type' | 'stream' | 'current'>;

/**
 * While `while` is on, `source` feeds `port`, and if `insteadOf` is given, no longer feeds `insteadOf`.
 * Without `insteadOf`, the source feeds both ports while the rule holds.
 */
export type RoutingRule = {
  readonly while: Level;
  readonly source: Bindable;
  readonly port: OpenedPort<unknown>;
  readonly insteadOf?: OpenedPort<unknown>;
};

/** One line of the rule table: the names of a rule's level, source and ports. */
export type RuleLine = {
  readonly while: string;
  readonly source: string;
  readonly port: string;
  readonly insteadOf?: string;
};

export type RuleVerdict =
  | { readonly ok: true; readonly revoke: () => void }
  | { readonly ok: false; readonly reason: 'type-mismatch'; readonly at: string; readonly why: string }
  | { readonly ok: false; readonly reason: 'closed' };

/** What the rule engine does to one port, beside the bindings that `bind` makes. */
type Routing = {
  /** Counts one more rule that keeps `source` feeding the port. */
  readonly add: (source: Bindable) => void;
  readonly unadd: (source: Bindable) => void;
  /** Counts one more rule that keeps a binding made by `bind` from feeding the port. */
  readonly suspend: (source: Bindable) => void;
  readonly resume: (source: Bindable) => void;
};

/** The value a source of a state port last produced, tagged with the source's name. */
type Tagged<T> = { readonly name: string; readonly value: T };

const byName = (a: Tagged<unknown>, b: Tagged<unknown>): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Equality of two joins. Numbers compare exactly: the rounding tolerance of `equalValues` makes Infinity equal to every number. */
const sameJoin = (a: unknown, b: unknown): boolean =>
  typeof a === 'number' || typeof b === 'number' ? Object.is(a, b) : equalValues(a, b);

const count = (counts: Map<string, number>, name: string, by: number): void => {
  const next = (counts.get(name) ?? 0) + by;
  if (next > 0) counts.set(name, next);
  else counts.delete(name);
};

/**
 * The routing between sources and ports. The table is data: `bindings` reads it, `changes` is its stream,
 * and `bind` and the `unbind` it returns change it while the program runs.
 * Rules change it too, by levels: `rules` reads the rule table and `ruleChanges` is its stream.
 */
export const createRouter = (m: Machine, name = 'router') => {
  // `lines` and `ruleLines` hold the tables at once: a value pushed during a step is delivered after it,
  // so a second change in the same step would otherwise start from a table that misses the first.
  let lines: readonly Binding[] = [];
  const table = m.bufferedPushChannel<readonly Binding[]>(`${name}:table`, lines);
  const routings = new Map<OpenedPort<unknown>, Routing>();

  const publish = (next: readonly Binding[]): void => {
    lines = next;
    table.push(next);
  };

  /** Opens a port: returns what builds the stream an action reads, and the function that binds a source to it. */
  const open = <T>(opened: Port<T>): OpenedPort<T> => {
    const orders = m.pushChannel<() => Stream<T>>(`${name}:port:${opened.name}`);
    // The bindings made by `bind`, by source name; the token tells one `bind` from a later one of the same source.
    const bound = new Map<string, { readonly source: Bindable; readonly token: object }>();
    const adds = new Map<string, number>();
    const suspensions = new Map<string, number>();
    // The sources that reach the port now, in the order in which they began to.
    let feeding: readonly Bindable[] = [];
    let closed = false;
    // For a state port: the last value of each source that feeds it, by source name.
    const last = new Map<string, T>();
    const fold = (): T => [...last.values()].reduce(opened.merge.concat, opened.merge.empty);
    const tags = bag<Tagged<T>>(byName);
    // A push of an empty list makes the state port's stream give the join of `last` in a step of its own.
    const nudges =
      opened.join === 'states' ? m.pushChannel<readonly Tagged<T>[]>(`${name}:port:${opened.name}:join`) : undefined;

    const changes = (): Stream<T> =>
      feeding
        .map((each) => refine(m, opened.type.is, each.stream()))
        .reduce((all, xs) => interleave(m, opened.merge, all, xs), never<T>(m));

    // The join of the states that feed the port. A step of `nudges` gives it when a source arrives or leaves.
    const states = (pushed: Channel<readonly Tagged<T>[]>): Stream<T> => {
      const tagged = feeding
        .map((each) =>
          map(m, (value: T): readonly Tagged<T>[] => [{ name: each.name, value }], refine(m, opened.type.is, each.stream())),
        )
        .reduce((all, xs) => interleave(m, tags, all, xs), never<readonly Tagged<T>[]>(m));
      // The state is `last` and not a fold's own state, since the stream is built anew at each order.
      const note = (arrived: readonly Tagged<T>[]): T => {
        // A stream built before a source stopped feeding may still carry its values until the next order.
        for (const each of arrived) if (feeding.some((one) => one.name === each.name)) last.set(each.name, each.value);
        return fold();
      };
      return map(m, note, interleave(m, tags, tagged, from(m, pushed)));
    };

    const joined = (): Stream<T> => (nudges === undefined ? changes() : states(nudges));

    /** Keeps `last` in line with the sources that feed a state port, and pushes a step when that changes the join. */
    const track = (candidate: Bindable, now: boolean): void => {
      if (nudges === undefined) return;
      const before = fold();
      if (now) {
        const value = candidate.current?.();
        last.set(candidate.name, opened.type.is(value) ? value : opened.merge.empty);
      } else last.delete(candidate.name);
      if (!sameJoin(fold(), before)) nudges.push([]);
    };

    // A rule that adds a source outranks a rule that suspends it: a source a rule routes here feeds the port.
    const feeds = (source: string): boolean =>
      adds.has(source) || (bound.has(source) && !suspensions.has(source));

    /** Brings the port's stream and the table in line with what feeds the port, after a change to `source`. */
    const settle = (candidate: Bindable): void => {
      const now = feeds(candidate.name);
      if (now === feeding.some((each) => each.name === candidate.name)) return;
      const line: Binding = { source: candidate.name, port: opened.name };
      const at = (each: Binding): boolean => each.source === line.source && each.port === line.port;
      feeding = now ? [...feeding, candidate] : feeding.filter((each) => each.name !== candidate.name);
      orders.push(joined);
      track(candidate, now);
      publish(now ? [...lines, line] : lines.filter((each) => !at(each)));
    };

    const bind = (candidate: Bindable): BindVerdict => {
      if (closed) return { ok: false, reason: 'closed' };
      const fit = compatible(candidate.type, opened.type);
      if (fit.ok === false) return { ok: false, reason: 'type-mismatch', at: fit.at, why: fit.why };
      if (bound.has(candidate.name)) return { ok: false, reason: 'already-bound' };
      const token = {};
      bound.set(candidate.name, { source: candidate, token });
      settle(candidate);
      return {
        ok: true,
        unbind: () => {
          if (closed || bound.get(candidate.name)?.token !== token) return;
          bound.delete(candidate.name);
          settle(candidate);
        },
      };
    };

    const result: OpenedPort<T> = {
      name: opened.name,
      type: opened.type,
      stream: (): Stream<T> => switchTo(m, joined(), from(m, orders)),
      bind,
      close: (): void => {
        if (closed) return;
        closed = true;
        routings.delete(result);
        bound.clear();
        adds.clear();
        suspensions.clear();
        feeding = [];
        last.clear();
        publish(lines.filter((each) => each.port !== opened.name));
        // A stream already built from this port follows the sources it had: one last order silences it.
        orders.push(() => never<T>(m));
        orders.close();
        nudges?.close();
      },
    };

    routings.set(result, {
      add: (source) => {
        count(adds, source.name, 1);
        settle(source);
      },
      unadd: (source) => {
        count(adds, source.name, -1);
        settle(source);
      },
      suspend: (source) => {
        count(suspensions, source.name, 1);
        settle(source);
      },
      resume: (source) => {
        count(suspensions, source.name, -1);
        settle(bound.get(source.name)?.source ?? source);
      },
    });
    return result;
  };

  type Held = { readonly rule: RoutingRule; readonly line: RuleLine; on: boolean };
  type Watched = { on: boolean; readonly holding: Set<Held>; readonly dispose: () => void };

  let ruleLines: readonly RuleLine[] = [];
  const ruleTable = m.bufferedPushChannel<readonly RuleLine[]>(`${name}:rules`, ruleLines);
  // The last value of each level a rule watches, by the level's name: a stream carries changes, a rule needs a state.
  const watched = new Map<string, Watched>();

  /** Applies a rule's bindings when its level turns on, and takes them back when it turns off. */
  const apply = (held: Held, on: boolean): void => {
    if (held.on === on) return;
    held.on = on;
    const { source, port: target, insteadOf } = held.rule;
    const to = routings.get(target);
    const left = insteadOf === undefined ? undefined : routings.get(insteadOf);
    if (on) {
      to?.add(source);
      left?.suspend(source);
    } else {
      left?.resume(source);
      to?.unadd(source);
    }
  };

  const watch = (level: Level): Watched => {
    const known = watched.get(level.name);
    if (known !== undefined) return known;
    const holding = new Set<Held>();
    const created: Watched = {
      // A level the engine did not watch before starts in its current state.
      // A level without `current` is taken as off until it produces a value.
      on: level.current?.() ?? false,
      holding,
      dispose: m.output(level.stream(), (value) => {
        if (value === created.on) return;
        created.on = value;
        for (const held of [...holding]) apply(held, value);
      }),
    };
    watched.set(level.name, created);
    return created;
  };

  const publishRules = (next: readonly RuleLine[]): void => {
    ruleLines = next;
    ruleTable.push(next);
  };

  const refusal = (candidate: Bindable, target: OpenedPort<unknown>): RuleVerdict | undefined => {
    if (!routings.has(target)) return { ok: false, reason: 'closed' };
    const fit = compatible(candidate.type, target.type);
    return fit.ok ? undefined : { ok: false, reason: 'type-mismatch', at: fit.at, why: fit.why };
  };

  /**
   * Declares a rule. Its source is checked against both its ports before any binding changes;
   * a port this router has not opened, or has closed, is refused as `closed`.
   * When the level is already watched by another rule and on, the rule applies at once.
   */
  const rule = (declared: RoutingRule): RuleVerdict => {
    const refused =
      refusal(declared.source, declared.port) ??
      (declared.insteadOf === undefined ? undefined : refusal(declared.source, declared.insteadOf));
    if (refused !== undefined) return refused;

    const line: RuleLine = {
      while: declared.while.name,
      source: declared.source.name,
      port: declared.port.name,
      ...(declared.insteadOf === undefined ? {} : { insteadOf: declared.insteadOf.name }),
    };
    const held: Held = { rule: declared, line, on: false };
    const watcher = watch(declared.while);
    watcher.holding.add(held);
    publishRules([...ruleLines, line]);
    apply(held, watcher.on);

    return {
      ok: true,
      revoke: () => {
        if (!watcher.holding.delete(held)) return;
        apply(held, false);
        if (watcher.holding.size === 0) {
          watcher.dispose();
          watched.delete(declared.while.name);
        }
        publishRules(ruleLines.filter((each) => each !== line));
      },
    };
  };

  return {
    open,
    bindings: (): readonly Binding[] => lines,
    changes: (): Stream<readonly Binding[]> => from(m, table),
    rule,
    rules: (): readonly RuleLine[] => ruleLines,
    ruleChanges: (): Stream<readonly RuleLine[]> => from(m, ruleTable),
  };
};

export type Router = ReturnType<typeof createRouter>;
