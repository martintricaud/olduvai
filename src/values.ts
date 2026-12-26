/**
 * An instrument that holds a group of named numbers and has one movement port per number. A router
 * decides which source feeds which port, and its rules can change that during a hold: the hold is on
 * the group, so a change of routing never interrupts it.
 */
import { changesType } from './constrained';
import type { Changes, Values } from './constrained';
import type { Endo } from './displacement';
import type { Domain } from './domain';
import type { Instrument } from './instrument';
import { ABSENT, present } from './machine';
import type { Machine, Stream } from './machine';
import { bag, sum } from './monoid';
import { port } from './routing';
import type { OpenedPort, Router } from './routing';
import { interleave, map } from './signal';
import { gripListType } from './substrate';
import type { Addressed, Grip } from './substrate';
import { scalarType, signature } from './type';

/**
 * What the host sends besides movements. A `press` names the group target the instrument will hold
 * and carries the group's values at the press; an `abort` puts them back and ends the hold.
 */
export type ValuesControl =
  | { readonly kind: 'press'; readonly to: string; readonly values: Values<number> }
  | { readonly kind: 'release' }
  | { readonly kind: 'abort' };

/** One input: a control, or the pixels that the port of the number `name` received. */
export type ValuesEvent = ValuesControl | { readonly kind: 'move'; readonly name: string; readonly by: number };

/** The inputs of one machine step. Several ports can receive a movement in one step, from one pointer event. */
export type ValuesInput = readonly ValuesEvent[];

const RANK: Readonly<Record<ValuesEvent['kind'], number>> = { press: 0, move: 1, release: 2, abort: 3 };
const nameOf = (event: ValuesEvent): string => (event.kind === 'move' ? event.name : '');
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The inputs of one step are ordered: a press first, then the movements by name, then a release,
 * then an abort. A movement in the step of a press is applied during the hold, and one in the step of
 * a release before the hold ends. Equal ranks are ordered by content, so the merge is commutative.
 */
const byRank = (a: ValuesEvent, b: ValuesEvent): number =>
  RANK[a.kind] - RANK[b.kind] || compare(nameOf(a), nameOf(b)) || compare(JSON.stringify(a), JSON.stringify(b));

/** How the inputs of one step are merged. */
export const valuesInputMerge = bag<ValuesEvent>(byRank);

/**
 * The state of `displaceValues`. `held` names the group target held and keeps its values at the
 * press; `moved` lists the numbers that the last step changed.
 */
export type ValuesState = {
  readonly held: { readonly to: string; readonly values: Values<number> } | null;
  readonly moved: readonly string[];
};

/** The type of what `displaceValues` sends to the group of `names` in one step. */
export const valuesGrip = (names: readonly string[]) => gripListType(changesType<number>(names));

/** The change that moves a number by `by` pixels along its domain's chart, from wherever it is. */
const along =
  (domain: Domain, by: number): Endo<number> =>
  (v) =>
    domain.chart.fromPixel(domain.chart.toPixel(v) + by);

const pick = (values: Values<number>, names: readonly string[]): Values<number> =>
  Object.fromEntries(names.flatMap((name) => (name in values ? [[name, values[name]]] : [])));

/**
 * An instrument whose degrees of freedom are ports: one movement port per name in `names`, and one
 * domain per name. During a hold, the pixels received on the port of `k` become a change of `k`
 * through the chart of `domains[k]`. The change is relative: it moves `k` from its current value, so a
 * number whose port stops receiving movement stays where it is.
 *
 * Each step sends at most one list of grips to the group held: `begin` at a press, one `apply` with a
 * `Changes` command for the numbers that moved in the step, `end` at a release. An abort during a hold
 * sends an `apply` of the constant changes back to the values at the press, then an `end`.
 * A press during a hold is ignored, and so are movements outside a hold and movements of 0 pixels.
 * An abort restores only the numbers whose values the press carried.
 */
export const displaceValues = <N extends string>(
  names: readonly N[],
  domains: Readonly<Record<N, Domain>>,
): Instrument<ValuesInput, ValuesState, Addressed<readonly Grip<Changes<number>>[]>> => {
  const byName = new Map<string, Domain>(names.map((name) => [name, domains[name]]));
  const domainOf = (name: string): Domain | undefined => byName.get(name);

  type Turn = {
    readonly held: ValuesState['held'];
    readonly to: string | null;
    readonly grips: readonly Grip<Changes<number>>[];
    readonly pending: Readonly<Record<string, number>>;
    readonly moved: readonly string[];
  };

  /** Sends the movements gathered since the last grip as one `apply`. */
  const flush = (turn: Turn): Turn => {
    const moving = Object.entries(turn.pending).filter(([, by]) => by !== 0);
    if (turn.held === null || moving.length === 0) return { ...turn, pending: {} };
    const command: Changes<number> = Object.fromEntries(
      moving.flatMap(([name, by]) => {
        const domain = domainOf(name);
        return domain === undefined ? [] : [[name, along(domain, by)]];
      }),
    );
    return {
      ...turn,
      pending: {},
      grips: [...turn.grips, { kind: 'apply', command }],
      moved: [...turn.moved, ...Object.keys(command)],
    };
  };

  const react = (turn: Turn, event: ValuesEvent): Turn => {
    switch (event.kind) {
      case 'press':
        if (turn.held !== null) return turn;
        return {
          ...turn,
          held: { to: event.to, values: pick(event.values, names) },
          to: event.to,
          grips: [...turn.grips, { kind: 'begin' }],
        };
      case 'move':
        if (turn.held === null || domainOf(event.name) === undefined) return turn;
        return { ...turn, pending: { ...turn.pending, [event.name]: (turn.pending[event.name] ?? 0) + event.by } };
      case 'release': {
        if (turn.held === null) return turn;
        const sent = flush(turn);
        return { ...sent, held: null, grips: [...sent.grips, { kind: 'end' }] };
      }
      case 'abort': {
        const { held } = turn;
        if (held === null) return turn;
        const back: Changes<number> = Object.fromEntries(Object.entries(held.values).map(([name, value]) => [name, () => value]));
        return { ...turn, held: null, pending: {}, grips: [...turn.grips, { kind: 'apply', command: back }, { kind: 'end' }] };
      }
    }
  };

  return {
    initial: { held: null, moved: [] },
    transfer: (input, state) => {
      const start: Turn = { held: state.held, to: state.held?.to ?? null, grips: [], pending: {}, moved: [] };
      const turn = flush([...input].sort(byRank).reduce(react, start));
      const next: ValuesState = { held: turn.held, moved: turn.moved };
      return [next, turn.to === null || turn.grips.length === 0 ? ABSENT : present({ to: turn.to, effect: turn.grips })];
    },
  };
};

export const valuesEngaged = (state: ValuesState): boolean => state.held !== null;

/** What a representation draws: the group held, and the numbers the last step moved, its active channels. */
export type ValuesMarks = { readonly held: string | undefined; readonly moved: readonly string[] };

export const marksOfValues = (state: ValuesState): ValuesMarks => ({ held: state.held?.to, moved: state.moved });

/** The signature of a movement port: pixels along one axis, summed. */
export const valueMovement = signature(scalarType, sum, [1, -2.5, 0]);

/**
 * Opens on `router` one movement port per name, named `${instrument}:${name}`, where `instrument` is
 * the name the instrument is picked up under. Bindings and rules then route sources to these ports.
 * `close` closes them all, at the drop.
 */
export const openValuePorts = <N extends string>(router: Router, instrument: string, names: readonly N[]) => {
  const opened: Partial<Record<N, OpenedPort<number>>> = {};
  for (const name of names) opened[name] = router.open(port(`${instrument}:${name}`, valueMovement));
  return {
    // Every name of `names` is assigned above, which TypeScript cannot see: the one assertion of this module.
    ports: opened as Readonly<Record<N, OpenedPort<number>>>,
    close: (): void => {
      for (const name of names) opened[name]?.close();
    },
  };
};

/**
 * The input stream of `displaceValues`: the stream of each port, tagged with its name, interleaved
 * with `controls`. Each port's stream follows the bindings and rules of the router as they change.
 * Build it in the step that consumes it, as any stream.
 */
export const inputsOf = (
  m: Machine,
  ports: Readonly<Record<string, OpenedPort<number>>>,
  controls: Stream<ValuesControl>,
): Stream<ValuesInput> =>
  Object.entries(ports).reduce(
    (all, [name, opened]) =>
      interleave(m, valuesInputMerge, all, map(m, (by: number): ValuesInput => [{ kind: 'move', name, by }], opened.stream())),
    map(m, (control: ValuesControl): ValuesInput => [control], controls),
  );
