import { run } from './instrument';
import type { Instrument } from './instrument';
import { ABSENT, present } from './machine';
import type { Machine, Occurrence, Stream } from './machine';
import { bag, equalValues } from './monoid';
import type { Monoid } from './monoid';
import { port } from './routing';
import type { BindVerdict, Bindable, Router } from './routing';
import { filter, filterMap, from, interleave, map, refine, scan } from './signal';
import { compatible, opaqueType, signature } from './type';
import type { Signature, Type } from './type';

export type ActionLaw = 'neutral change' | 'action';

/**
 * The laws `act` breaks on the samples. `act` must be an action of the monoid of changes:
 * the empty change changes nothing, and applying `a` then `b` equals applying their merge.
 * Without the second law, a commutative merge does not make the state independent of arrival order.
 */
export const actionViolations = <S, C>(
  act: (state: S, change: C) => S,
  merge: Monoid<C>,
  states: readonly S[],
  changes: readonly C[],
  equals: (a: S, b: S) => boolean = equalValues,
): ActionLaw[] => {
  const neutral = states.every((s) => equals(act(s, merge.empty), s));
  const action = states.every((s) =>
    changes.every((a) => changes.every((b) => equals(act(act(s, a), b), act(s, merge.concat(a, b))))),
  );
  const laws: readonly (readonly [ActionLaw, boolean])[] = [
    ['neutral change', neutral],
    ['action', action],
  ];
  return laws.flatMap(([law, holds]) => (holds ? [] : [law]));
};

/** What an instrument can be bound to. */
export type Target = {
  readonly name: string;
  /** Binds a stream of effects addressed to this target. The shapes are compared when it is called. */
  accept(candidate: Bindable): BindVerdict;
};

/**
 * A substrate whose state is the fold of changes with a commutative merge.
 * Several instruments may act on it at once, and every arrival order gives the same state.
 * Throws when `act` breaks a law of monoid actions on the samples.
 */
export const mergedSubstrate = <S, C>(
  m: Machine,
  router: Router,
  name: string,
  declared: Signature<C>,
  initial: S,
  act: (state: S, change: C) => S,
  samples: { readonly states: readonly S[]; readonly changes: readonly C[] },
) => {
  const broken = actionViolations(act, declared.merge, samples.states, samples.changes);
  if (broken.length > 0)
    throw new Error(`the fold of "${name}" is not an action of its merge on the samples: it breaks ${broken.join(', ')}`);
  const inlet = router.open(port(name, declared));
  let state = initial;
  const stop = m.output(scan(m, act, initial, inlet.stream()), (next) => (state = next));
  const target: Target = { name, accept: inlet.bind };
  return {
    ...target,
    /** Stops the substrate and frees its name. */
    dispose: (): void => {
      stop();
      inlet.close();
    },
    current: (): S => state,
    /** Builds the stream of the states that follow the current one. */
    states: (): Stream<S> => scan(m, act, state, inlet.stream()),
  };
};

/**
 * What an instrument sends to a held substrate. Over a gesture it begins, applies commands, and ends.
 * For a single command with no gesture around it, it sends `once`.
 */
export type Grip<C> =
  | { readonly kind: 'begin' }
  | { readonly kind: 'apply'; readonly command: C }
  | { readonly kind: 'end' }
  | { readonly kind: 'once'; readonly command: C };

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

/** The type of the grips whose commands have the type `command`. Compared by name. */
export const gripType = <C>(command: Type<C>): Type<Grip<C>> =>
  opaqueType(
    `grip ${JSON.stringify(command.shape)}`,
    (value): value is Grip<C> =>
      isObject(value) &&
      (value.kind === 'begin' ||
        value.kind === 'end' ||
        ((value.kind === 'apply' || value.kind === 'once') && command.is(value.command))),
  );

/**
 * The type of the lists of grips whose commands have the type `command`. An instrument that must send
 * two grips in one step, such as an `apply` followed by an `end`, sends them as one list.
 */
export const gripListType = <C>(command: Type<C>): Type<readonly Grip<C>[]> => {
  const single = gripType(command);
  return opaqueType(
    `grip list ${JSON.stringify(command.shape)}`,
    (value): value is readonly Grip<C>[] => Array.isArray(value) && value.every(single.is),
  );
};

export type Signed<C> = { readonly by: string; readonly grip: Grip<C> };

const byName = (a: Signed<unknown>, b: Signed<unknown>): number => (a.by < b.by ? -1 : a.by > b.by ? 1 : 0);

const SAMPLE_BAGS: readonly (readonly Signed<never>[])[] = [
  [{ by: 'a', grip: { kind: 'begin' } }],
  [{ by: 'b', grip: { kind: 'end' } }],
];

/**
 * What one signed grip does to a hold: who holds afterwards, and the command to obey, if one is.
 * `begin` takes the hold when it is free and `end` from the holder frees it. `apply` is obeyed from the
 * holder only, so an instrument whose `begin` was refused does not take over when the holder ends.
 * `once` is obeyed while nobody else holds.
 */
export const admit = <C>(
  holder: string | undefined,
  { by, grip }: Signed<C>,
): { readonly holder: string | undefined; readonly obeyed: Occurrence<C> } => {
  switch (grip.kind) {
    case 'begin':
      return { holder: holder ?? by, obeyed: ABSENT };
    case 'end':
      return { holder: holder === by ? undefined : holder, obeyed: ABSENT };
    case 'apply':
      return { holder, obeyed: holder === by ? present(grip.command) : ABSENT };
    case 'once':
      return { holder, obeyed: holder === undefined || holder === by ? present(grip.command) : ABSENT };
  }
};

/**
 * The port of a held target, and the function that binds an instrument's grips to it. An instrument
 * sends either one grip per step or one list of grips per step; the grips of a list are obeyed in
 * their order.
 */
export const heldPort = <C>(m: Machine, router: Router, name: string, command: Type<C>) => {
  const single = gripType(command);
  const list = gripListType(command);
  const bags = signature(
    opaqueType(`grips ${JSON.stringify(command.shape)}`, (value): value is readonly Signed<C>[] => Array.isArray(value)),
    bag<Signed<C>>(byName),
    SAMPLE_BAGS,
  );
  const inlet = router.open(port(name, bags));
  // An instrument that is unbound gives up its hold: its unbinding arrives as an `end` signed by it.
  const departures = m.pushChannel<readonly Signed<C>[]>(`${name}:departures`);
  let open = true;
  const target: Target = {
    name,
    // The instrument's type is compared with one grip and with a list of grips; the port itself carries
    // bags of signed grips. The bag's merge sorts by name with a stable sort, so the grips of one list
    // keep their order.
    accept: (candidate) => {
      const fit = compatible(candidate.type, single);
      const fitsList = compatible(candidate.type, list).ok;
      if (fit.ok === false && !fitsList) return { ok: false, reason: 'type-mismatch', at: fit.at, why: fit.why };
      const sign = (grip: Grip<C>): Signed<C> => ({ by: candidate.name, grip });
      const verdict = inlet.bind({
        name: candidate.name,
        type: bags.type,
        stream: () =>
          fitsList
            ? map(m, (grips: readonly Grip<C>[]): readonly Signed<C>[] => grips.map(sign), refine(m, list.is, candidate.stream()))
            : map(m, (grip: Grip<C>): readonly Signed<C>[] => [sign(grip)], refine(m, single.is, candidate.stream())),
      });
      if (verdict.ok === false) return verdict;
      return {
        ok: true,
        unbind: () => {
          verdict.unbind();
          if (open) departures.push([{ by: candidate.name, grip: { kind: 'end' } }]);
        },
      };
    },
  };
  return {
    target,
    grips: (): Stream<readonly Signed<C>[]> => interleave(m, bags.merge, inlet.stream(), from(m, departures)),
    close: (): void => {
      open = false;
      inlet.close();
      departures.close();
    },
  };
};

/**
 * A substrate that obeys one instrument at a time, and whose state the machine holds: the fold of the
 * commands it obeyed. The commands need no merge: the hold is what excludes concurrent inputs.
 * When grips of several instruments arrive in one step, they are handled in the order of the
 * instruments' names. An instrument sends at most one grip, or one list of grips, per step.
 */
export const heldSubstrate = <S, C>(
  m: Machine,
  router: Router,
  name: string,
  command: Type<C>,
  initial: S,
  act: (state: S, command: C) => S,
) => {
  const { target, grips, close } = heldPort(m, router, name, command);

  type Hold = { readonly value: S; readonly holder: string | undefined };
  const obey = (hold: Hold, signed: Signed<C>): Hold => {
    const { holder, obeyed } = admit(hold.holder, signed);
    return { holder, value: obeyed.present ? act(hold.value, obeyed.value) : hold.value };
  };
  const obeyAll = (hold: Hold, arrived: readonly Signed<C>[]): Hold => arrived.reduce(obey, hold);

  let state: Hold = { value: initial, holder: undefined };
  const stop = m.output(scan(m, obeyAll, state, grips()), (next) => (state = next));

  return {
    ...target,
    /** Stops the substrate and frees its name. */
    dispose: (): void => {
      stop();
      close();
    },
    current: (): S => state.value,
    /** The name of the instrument that holds the substrate, if one does. */
    holder: (): string | undefined => state.holder,
    /** Builds the stream of the values that follow the current one. */
    states: (): Stream<S> => map(m, (hold: Hold) => hold.value, scan(m, obeyAll, state, grips())),
  };
};

/**
 * A held target for a state the machine does not hold: something mutated in place, owned elsewhere.
 * It follows the hold protocol of `heldSubstrate`, and calls `perform` exactly once for each command it
 * obeys, in the step that obeys it. Use it where a fold would have to produce a side effect.
 */
export const heldPerformer = <C>(
  m: Machine,
  router: Router,
  name: string,
  command: Type<C>,
  perform: (command: C) => void,
) => {
  const { target, grips, close } = heldPort(m, router, name, command);

  type Turn = { readonly holder: string | undefined; readonly obeyed: readonly C[] };
  const obey = (turn: Turn, signed: Signed<C>): Turn => {
    const { holder, obeyed } = admit(turn.holder, signed);
    return { holder, obeyed: obeyed.present ? [...turn.obeyed, obeyed.value] : turn.obeyed };
  };
  // Each step starts with nothing obeyed, and keeps the holder.
  const obeyAll = (turn: Turn, arrived: readonly Signed<C>[]): Turn =>
    arrived.reduce(obey, { holder: turn.holder, obeyed: [] });

  let holder: string | undefined;
  const stop = m.output(scan(m, obeyAll, { holder, obeyed: [] }, grips()), (turn) => {
    holder = turn.holder;
    for (const obeyed of turn.obeyed) perform(obeyed);
  });

  return {
    ...target,
    /** The name of the instrument that holds the target, if one does. */
    holder: (): string | undefined => holder,
    /** Stops the target and frees its name. */
    dispose: (): void => {
      stop();
      close();
    },
  };
};

/**
 * A held target for a state owned elsewhere, held as a fold between `begin` and `end`. When a hold
 * begins, its value is read from the owner; each command the holder sends acts on that value, and the
 * result is written to the owner in the same step. The owner may project what it stores, for example
 * wrap an angle or round to a step: the hold keeps the value reached, so the next command acts on it
 * and the projection stays outside the action. A `once` with nobody holding acts on the owner's value
 * read at that moment, and is written and not kept. The hold forgets its value when it ends.
 */
export const heldFold = <S, C>(
  m: Machine,
  router: Router,
  name: string,
  command: Type<C>,
  owner: { readonly read: () => S; readonly write: (state: S) => void; readonly act: (state: S, command: C) => S },
) => {
  const { target, grips, close } = heldPort(m, router, name, command);

  type Change = { readonly from: S; readonly to: S };
  type Held = { readonly holder: string; readonly value: S };
  type Turn = { readonly held: Held | undefined; readonly changes: readonly Change[] };

  const obey = (turn: Turn, signed: Signed<C>): Turn => {
    const { holder, obeyed } = admit(turn.held?.holder, signed);
    if (holder === undefined) {
      // Nobody holds afterwards: a hold that ends forgets its value, and a `once` acts on the owner's value.
      if (!obeyed.present) return { held: undefined, changes: turn.changes };
      const from = owner.read();
      const to = owner.act(from, obeyed.value);
      owner.write(to);
      return { held: undefined, changes: [...turn.changes, { from, to }] };
    }
    const from = turn.held === undefined ? owner.read() : turn.held.value;
    if (!obeyed.present) return { held: { holder, value: from }, changes: turn.changes };
    const to = owner.act(from, obeyed.value);
    owner.write(to);
    return { held: { holder, value: to }, changes: [...turn.changes, { from, to }] };
  };
  // Each step starts with no change, and keeps the hold.
  const obeyAll = (turn: Turn, arrived: readonly Signed<C>[]): Turn =>
    arrived.reduce(obey, { held: turn.held, changes: [] });

  let latest: Turn = { held: undefined, changes: [] };
  // The fold reads and writes the owner, so it must run once per step whatever the number of consumers.
  // A delayed step runs once and gives every consumer the same cell, so every consumer follows the one
  // chain of steps that starts at `ahead`.
  const turns = (turn: Turn, arrived: Stream<readonly Signed<C>[]>): Stream<Turn> =>
    m.delay(arrived.clock, () => {
      const cell = m.adv(arrived);
      const next = cell.head.present ? obeyAll(turn, cell.head.value) : turn;
      const tail = turns(next, cell.tail);
      latest = next;
      ahead = tail;
      return { head: cell.head.present ? present(next) : ABSENT, tail };
    });
  let ahead: Stream<Turn> = turns(latest, grips());
  const stop = m.output(ahead, () => undefined);

  // The changes of one step, as one change: from the value before the first command to the value after the last.
  const joined = (turn: Turn): Occurrence<Change> => {
    const first = turn.changes[0];
    const last = turn.changes[turn.changes.length - 1];
    return first === undefined || last === undefined ? ABSENT : present({ from: first.from, to: last.to });
  };

  return {
    ...target,
    /** Stops the target and frees its name. */
    dispose: (): void => {
      stop();
      close();
    },
    /** The hold's value during a hold, and the owner's value otherwise. */
    current: (): S => (latest.held === undefined ? owner.read() : latest.held.value),
    /** The name of the instrument that holds the target, if one does. */
    holder: (): string | undefined => latest.held?.holder,
    /**
     * Builds the stream of the changes that follow: one for each step that obeys a command, in that step,
     * from the value the command acted on to the value it gave.
     */
    changes: (): Stream<Change> => filterMap(m, joined, ahead),
  };
};

/** An effect together with the name of the target it is for. */
export type Addressed<E> = { readonly to: string; readonly effect: E };

/**
 * Picks an instrument up: runs it over `inputs`, and binds its effects to every target whose type is
 * compatible with `effect`. Each target receives the effects addressed to it. The instrument is run
 * once, whatever the number of targets, and its state is readable for its representation.
 * `drop` puts it down: it unbinds every target and stops the run.
 */
export const pickUp = <I, A, E>(
  m: Machine,
  name: string,
  instrument: Instrument<I, A, Addressed<E>>,
  effect: Type<E>,
  inputs: Stream<I>,
  targets: readonly Target[],
) => {
  const effects = m.pushChannel<Addressed<E>>(`${name}:effects`);
  const attrs = m.bufferedPushChannel(`${name}:attrs`, instrument.initial);
  const running = run(m, instrument, inputs);
  const disposals = [m.output(running.effects, effects.push), m.output(running.attrs, attrs.push)];

  const unbinds = new Map<string, () => void>();

  /** Binds the instrument's effects to one more target: a target may appear after the pick-up. */
  const reach = (target: Target): BindVerdict => {
    unbinds.get(target.name)?.();
    unbinds.delete(target.name);
    const verdict = target.accept({
      name,
      type: effect,
      stream: () =>
        map(
          m,
          (addressed: Addressed<E>) => addressed.effect,
          filter(m, (addressed: Addressed<E>) => addressed.to === target.name, from(m, effects)),
        ),
    });
    if (verdict.ok) unbinds.set(target.name, verdict.unbind);
    return verdict;
  };

  const verdicts = targets.map((target) => ({ target: target.name, verdict: reach(target) }));

  return {
    /** The names of the targets the instrument could act on at the pick-up. */
    bound: verdicts.flatMap(({ target, verdict }) => (verdict.ok ? [target] : [])),
    /** The targets that refused the binding at the pick-up, with the verdict that says why. */
    refused: verdicts.flatMap(({ target, verdict }) => (verdict.ok ? [] : [{ target, verdict }])),
    reach,
    /** Unbinds the instrument from the target of that name, which may have gone. */
    leave: (target: string): void => {
      unbinds.get(target)?.();
      unbinds.delete(target);
    },
    /** The instrument's state now. */
    attrs: (): A => attrs.current(),
    /** Builds the stream of the instrument's states. */
    attrsStream: (): Stream<A> => from(m, attrs),
    drop: (): void => {
      for (const dispose of disposals) dispose();
      for (const unbind of unbinds.values()) unbind();
      unbinds.clear();
      effects.close();
      attrs.close();
    },
  };
};
