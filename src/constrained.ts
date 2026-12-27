/**
 * A substrate made of several values related by rules. Each value is a held target of its own, so a
 * displacement instrument acts on a number unchanged, and several instruments may hold different values
 * at once. A group is a held target over several values, for an instrument that moves them together.
 */
import { equal, Range, settle } from './constraint';
import type { Allowed, Constrained, Rule, Wish } from './constraint';
import type { Endo } from './displacement';
import type { Machine, Stream } from './machine';
import { bag } from './monoid';
import type { Router } from './routing';
import { from, interleave, map, scan } from './signal';
import { admit, heldPort } from './substrate';
import type { Signed, Target } from './substrate';
import { endoType, opaqueType, scalarType } from './type';
import type { Type } from './type';

/**
 * Rules that can be added and removed while the program runs, and that can break.
 * A link breaks when the distance between a hand and what it holds exceeds `strength` and the link
 * is a cause of that distance. Infinity never breaks.
 */
export type Link = { readonly id: string; readonly rules: readonly Rule[]; readonly strength: number };

export type Values<V> = Readonly<Record<string, V>>;

/** What an instrument asks of a group: for each value it moves, a function to the value it wants. */
export type Changes<V> = Readonly<Record<string, Endo<V>>>;

/** The type of the commands a group obeys. Compared by the names of the values. */
export const changesType = <V>(ids: readonly string[]): Type<Changes<V>> =>
  opaqueType(
    `changes ${JSON.stringify([...ids].sort())}`,
    (value): value is Changes<V> =>
      typeof value === 'object' &&
      value !== null &&
      Object.entries(value).every(([id, change]) => ids.includes(id) && typeof change === 'function'),
  );

type Hold<V> = {
  readonly by: string;
  readonly targets: Values<V>;
  /**
   * The values the hold has: those of the value or group held that no other hold had when it began.
   * Absent on a hold written by hand, which has them all.
   */
  readonly ids?: readonly string[];
};

export type ConstrainedState<V = number> = {
  readonly values: Values<V>;
  /** The values when a hold last began or ended. Moves settle from these, so a hand that goes back undoes its move. */
  readonly rest: Values<V>;
  readonly links: readonly Link[];
  /** What each instrument holds, by the name of the value or group. */
  readonly holds: Readonly<Record<string, Hold<V>>>;
  /** The distance between the hands and what they hold, after the last move. */
  readonly gap: number;
  /** The links that broke in the last step. A hold that broke has the name of what was held. */
  readonly broken: readonly string[];
  /** Why the last step changed nothing, if it did not. */
  readonly refused: string | undefined;
};

export type Relations = {
  readonly allowed: Readonly<Record<string, Allowed>>;
  readonly rules: readonly Rule[];
  readonly stay?: Readonly<Record<string, number>>;
  readonly groups?: Readonly<Record<string, readonly string[]>>;
  /** The type of a value that is not a number. */
  readonly types?: Readonly<Record<string, Type<any>>>;
  /** How far a hand may get from the value or group it holds before it loses it. Never, unless given. Numbers only. */
  readonly grip?: (held: string) => number;
  /**
   * How far what a hand asks may get from what it holds. Beyond it, what the hand asks follows what it
   * holds, value by value, so a hand that comes back from a limit moves the value after `slack` and not
   * after the whole way back. Infinity, unless given: what the hand asks is then never changed, and the
   * same position of the hand always gives the same value. It is read at each move.
   */
  readonly slack?: (held: string) => number;
};

export type ConstrainedEvent<V = number> =
  | { readonly kind: 'grip'; readonly on: string; readonly signed: Signed<Changes<V>> }
  | { readonly kind: 'link'; readonly link: Link }
  | { readonly kind: 'unlink'; readonly id: string }
  | { readonly kind: 'put'; readonly values: Values<V> };

const HAND = 1e6;

type Round = { readonly values: Values<any>; readonly gap: number; readonly why: string | undefined };

const round = (state: Constrained, links: readonly Link[], wishes: readonly Wish[]): Round => {
  const out = settle({ ...state, rules: [...state.rules, ...links.flatMap((link) => link.rules)] }, wishes);
  return out.ok
    ? {
        values: out.values,
        gap: Math.hypot(...wishes.map(({ on, target }) => state.allowed[on].distance(out.values[on], target))),
        why: undefined,
      }
    : { values: state.values, gap: Infinity, why: out.why };
};

/** The values that the rules relate to `some`, directly or not, and `some`. */
const connected = (rules: readonly Rule[], some: ReadonlySet<string>): ReadonlySet<string> => {
  const more = new Set([...some, ...rules.filter((rule) => rule.on.some((id) => some.has(id))).flatMap((rule) => rule.on)]);
  return more.size === some.size ? some : connected(rules, more);
};

/** The number of links between the hands and each link. */
const distances = (rules: readonly Rule[], links: readonly Link[], hands: readonly string[]): ReadonlyMap<string, number> => {
  const walk = (reached: ReadonlySet<string>, found: ReadonlyMap<string, number>, steps: number): ReadonlyMap<string, number> => {
    const next = links.filter((link) => !found.has(link.id) && link.rules.some((rule) => rule.on.some((id) => reached.has(id))));
    if (next.length === 0) return found;
    const ids = next.flatMap((link) => link.rules.flatMap((rule) => rule.on));
    return walk(
      connected(rules, new Set([...reached, ...ids])),
      new Map([...found, ...next.map((link): [string, number] => [link.id, steps])]),
      steps + 1,
    );
  };
  return walk(connected(rules, new Set(hands)), new Map(), 0);
};

/**
 * The links that give way to a gap: the weakest first and, between equal ones, the furthest from the hand.
 * Only links whose absence lets a hand come closer are kept.
 */
const yielding = (state: Constrained, links: readonly Link[], wishes: readonly Wish[], gap: number): readonly Link[] => {
  const weak = links.filter((link) => link.strength < gap);
  if (weak.length === 0) return [];
  const far = distances(state.rules, links, wishes.map((wish) => wish.on));
  const frees = (cut: readonly Link[]): boolean =>
    round(state, links.filter((link) => !cut.includes(link)), wishes).gap < gap - 1e-6;
  const order = weak.sort((a, b) => a.strength - b.strength || (far.get(b.id) ?? 0) - (far.get(a.id) ?? 0));
  const enough = order.findIndex((_, i) => frees(order.slice(0, i + 1)));
  const cut = order.slice(0, enough + 1);
  return cut.reduceRight<readonly Link[]>((kept, link) => {
    const rest = kept.filter((each) => each !== link);
    return rest.length > 0 && frees(rest) ? rest : kept;
  }, cut);
};

type SettledLinks = Round & { readonly links: readonly Link[]; readonly broken: readonly string[] };

/** Settles, breaks the links that yield, and starts again from there until none does. */
const settleLinks = (
  state: Constrained,
  links: readonly Link[],
  wishes: readonly Wish[],
  broken: readonly string[] = [],
): SettledLinks => {
  const now = round(state, links, wishes);
  const cut = yielding(state, links, wishes, now.gap);
  if (cut.length === 0) return { ...now, links, broken };
  return settleLinks({ ...state, values: now.values }, links.filter((link) => !cut.includes(link)), wishes, [
    ...broken,
    ...cut.map((link) => link.id),
  ]);
};

const without = <T>(table: Readonly<Record<string, T>>, keys: readonly string[]): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(table).filter(([key]) => !keys.includes(key)));

const pick = <T>(table: Readonly<Record<string, T>>, keys: ReadonlySet<string>): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(table).filter(([key]) => keys.has(key)));

const handOn = (held: string): string => `hand on ${held}`;

/**
 * Settles what the hands ask. A hand that can lose what it holds is a number of its own, joined to it by a
 * link. Values that no rule relates to a hand, or to `also`, are left as they are.
 */
const solve = <V>(
  relations: Relations,
  start: Values<V>,
  links: readonly Link[],
  holds: ConstrainedState<V>['holds'],
  also: readonly string[] = [],
): SettledLinks => {
  const asked = Object.entries(holds).flatMap(([held, { targets }]) =>
    Object.entries(targets).map(([on, target]) => ({ held, on, target, hand: `${handOn(held)}: ${on}` })),
  );
  const scope = connected(
    [...relations.rules, ...links.flatMap((link) => link.rules)],
    new Set([...also, ...asked.map(({ on }) => on)]),
  );
  const near = (rule: Rule): boolean => rule.on.some((id) => scope.has(id));
  const inScope = links.filter((link) => link.rules.some(near));
  const strength = (held: string): number => relations.grip?.(held) ?? Infinity;
  const loose = asked.filter(({ held }) => strength(held) < Infinity);
  const grips = [...new Set(loose.map(({ held }) => held))].map((held) => ({
    id: handOn(held),
    strength: strength(held),
    rules: loose.filter((each) => each.held === held).map(({ hand, on }) => equal(hand, hand, on)),
  }));
  const out = settleLinks(
    {
      values: { ...pick(start, scope), ...Object.fromEntries(loose.map(({ hand, on }) => [hand, start[on]])) },
      allowed: { ...pick(relations.allowed, scope), ...Object.fromEntries(loose.map(({ hand }) => [hand, new Range()])) },
      rules: relations.rules.filter(near),
      stay: relations.stay,
    },
    [...inScope, ...grips],
    asked.map(({ held, on, hand, target }) => ({ on: strength(held) < Infinity ? hand : on, target, rank: HAND })),
  );
  return {
    ...out,
    values: { ...start, ...pick(out.values, scope) },
    links: links.filter((link) => !out.broken.includes(link.id)),
  };
};

/** The values a hold has. */
const idsOf = (relations: Relations, on: string, hold: Hold<any>): readonly string[] => hold.ids ?? relations.groups?.[on] ?? [on];

/**
 * Pulls what the hand on `on` asks back to within the slack of what it holds, value by value. The gap
 * is then measured again, over every hold.
 */
const follow = <V>(relations: Relations, state: ConstrainedState<V>, on: string): ConstrainedState<V> => {
  const slack = relations.slack?.(on) ?? Infinity;
  const hold = state.holds[on];
  if (slack === Infinity || hold === undefined) return state;
  const targets = Object.fromEntries(
    Object.entries(hold.targets).map(([id, asked]) => [id, relations.allowed[id].around(state.values[id], slack).nearest(asked).value]),
  );
  const holds = { ...state.holds, [on]: { ...hold, targets } };
  const gap = Object.values(holds).reduce(
    (most, each) => Object.entries(each.targets).reduce((m, [id, asked]) => Math.max(m, relations.allowed[id].distance(state.values[id], asked)), most),
    0,
  );
  return { ...state, holds, gap };
};

/**
 * What one event does. Beginning and ending a hold never call the solver: relations without a solution
 * can refuse a movement, but they cannot keep a value in the hand.
 */
export const reactConstrained = <V = number>(
  relations: Relations,
  state: ConstrainedState<V>,
  event: ConstrainedEvent<V>,
): ConstrainedState<V> => {
  const quiet = { ...state, broken: [], refused: undefined };
  const take = (start: Values<V>, links: readonly Link[], holds: ConstrainedState<V>['holds'], also: readonly string[] = []) => {
    const out = solve(relations, start, links, holds, also);
    if (out.why !== undefined) return { ...quiet, gap: Infinity, refused: out.why };
    const lost = Object.keys(holds).filter((held) => out.broken.includes(handOn(held)));
    return {
      values: out.values,
      rest: out.broken.length > 0 ? out.values : start,
      links: out.links,
      holds: without(holds, lost),
      gap: out.gap,
      broken: out.broken.map((id) => lost.find((held) => handOn(held) === id) ?? id),
      refused: undefined,
    };
  };
  switch (event.kind) {
    case 'unlink':
      return { ...quiet, links: state.links.filter((link) => link.id !== event.id), rest: state.values };
    case 'link': {
      const links = [...state.links.filter((link) => link.id !== event.link.id), event.link];
      const next = take(state.values, links, state.holds, event.link.rules.flatMap((rule) => rule.on));
      return next.refused === undefined ? { ...next, rest: next.values } : next;
    }
    case 'put': {
      const next = take(state.values, state.links, { put: { by: 'put', targets: event.values } });
      return { ...next, rest: next.values, holds: state.holds };
    }
    case 'grip': {
      const { on, signed } = event;
      const before = state.holds[on];
      const { holder, obeyed } = admit(before?.by, signed);
      // A value is in one hold at most: a hold on a group does not have the values another hold has.
      const elsewhere = new Set(Object.entries(state.holds).flatMap(([key, hold]) => (key === on ? [] : idsOf(relations, key, hold))));
      const free = (relations.groups?.[on] ?? [on]).filter((id) => !elsewhere.has(id));
      if (!obeyed.present) {
        if (holder === before?.by) return quiet;
        // A `begin` that finds every value held elsewhere takes nothing, as a `begin` on a held value does.
        if (holder !== undefined && free.length === 0) return quiet;
        const holds =
          holder === undefined ? without(state.holds, [on]) : { ...state.holds, [on]: { by: holder, targets: {}, ids: free } };
        return { ...quiet, holds, rest: state.values };
      }
      const mine = new Set(before === undefined ? free : idsOf(relations, on, before));
      const wanted = Object.entries(obeyed.value)
        .filter(([id]) => mine.has(id))
        .map(([id, change]) => [id, change(before?.targets[id] ?? state.values[id])]);
      if (wanted.length === 0 && before === undefined) return quiet;
      const hold = { ...before, by: signed.by, targets: { ...before?.targets, ...Object.fromEntries(wanted) } };
      const next = take(state.rest, state.links, { ...state.holds, [on]: hold });
      const refusing = next.refused === undefined ? next : { ...next, holds: { ...state.holds, [on]: hold } };
      if (holder === undefined) return { ...refusing, rest: refusing.values, holds: without(refusing.holds, [on]) };
      return next.refused === undefined ? follow(relations, refusing, on) : refusing;
    }
  }
};

const orderOf = (event: ConstrainedEvent<any>): string => (event.kind === 'grip' ? `${event.on} ${event.signed.by}` : event.kind);
const byOrder = (a: ConstrainedEvent<any>, b: ConstrainedEvent<any>): number =>
  orderOf(a) < orderOf(b) ? -1 : orderOf(a) > orderOf(b) ? 1 : 0;

/**
 * Values related by rules, each open to one instrument at a time. Throws when the initial values and
 * the rules have no solution. Initial values that break a rule are moved until it holds.
 */
export const constrainedSubstrate = <V = number>(
  m: Machine,
  router: Router,
  name: string,
  initial: Values<V>,
  relations: Relations,
) => {
  const groups = Object.entries(relations.groups ?? {});
  const held = [...Object.keys(initial).map((id): [string, readonly string[]] => [id, [id]]), ...groups];
  for (const [each, ids] of groups) if (each in initial) throw new Error(`"${each}" names both a value and a group of ${ids.length}`);
  for (const [each, ids] of held)
    if ((relations.grip?.(each) ?? Infinity) < Infinity && !ids.every((id) => relations.allowed[id] instanceof Range))
      throw new Error(`the grip on "${each}" can only break if it holds numbers`);
  const first = settle({ values: initial, allowed: relations.allowed, rules: relations.rules, stay: relations.stay });
  if (!first.ok) throw new Error(`the rules of "${name}" have no solution: ${first.why}`);

  const changed = (on: string) => (signed: Signed<Changes<V>>): ConstrainedEvent<V> => ({ kind: 'grip', on, signed });
  const single = (id: string) => ({ by, grip }: Signed<Endo<V>>): Signed<Changes<V>> => ({
    by,
    grip: 'command' in grip ? { ...grip, command: { [id]: grip.command } } : grip,
  });
  const valuePorts = Object.keys(initial).map((id) => {
    const port = heldPort(m, router, `${name}.${id}`, endoType<V>(relations.types?.[id] ?? (scalarType as Type<any>)));
    return { on: id, target: port.target, close: port.close, grips: () => map(m, (some) => some.map(single(id)), port.grips()) };
  });
  const groupPorts = groups.map(([on, ids]) => ({ on, ...heldPort(m, router, `${name}.${on}`, changesType<V>(ids)) }));
  const ports = [...valuePorts, ...groupPorts];

  const edits = m.pushChannel<readonly ConstrainedEvent<V>[]>(`${name}:edits`);
  const events = ports.reduce(
    (all, { on, grips }) => interleave(m, bag(byOrder), all, map(m, (some) => some.map(changed(on)), grips())),
    from(m, edits),
  );
  let state: ConstrainedState<V> = {
    values: first.values,
    rest: first.values,
    links: [],
    holds: {},
    gap: 0,
    broken: [],
    refused: undefined,
  };
  const reached = m.bufferedPushChannel(`${name}:states`, state);
  const react = (before: ConstrainedState<V>, some: readonly ConstrainedEvent<V>[]): ConstrainedState<V> =>
    some.reduce((each, event) => reactConstrained(relations, each, event), before);
  const stop = m.output(scan(m, react, state, events), (next) => {
    state = next;
    reached.push(next);
  });

  return {
    /** One target per value and per group. An instrument is bound to them as to any held target. */
    targets: Object.fromEntries(ports.map(({ on, target }): [string, Target] => [on, target])),
    current: (): Values<V> => state.values,
    /** The name of the instrument that holds a value or a group, if one does. */
    holder: (on: string): string | undefined => state.holds[on]?.by,
    gap: (): number => state.gap,
    /** The links in place, the ones that broke in the last step, and why that step was refused. */
    links: (): readonly string[] => state.links.map((link) => link.id),
    broken: (): readonly string[] => state.broken,
    refused: (): string | undefined => state.refused,
    /** Adds a link, and moves the values until it holds. A link without a solution is refused. */
    link: (link: Link): void => edits.push([{ kind: 'link', link }]),
    unlink: (id: string): void => edits.push([{ kind: 'unlink', id }]),
    /** Asks for values, as a hand that lets go at once. The rules hold afterwards. */
    put: (values: Values<V>): void => edits.push([{ kind: 'put', values }]),
    /** Builds the stream of the states that follow. The rules are settled once, whatever the number of consumers. */
    states: (): Stream<ConstrainedState<V>> => from(m, reached),
    /** Stops the substrate and frees its names. */
    dispose: (): void => {
      stop();
      for (const { close } of ports) close();
      edits.close();
      reached.close();
    },
  };
};
