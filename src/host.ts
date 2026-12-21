/**
 * The hosting of instruments in an application: one machine, its router and the views, the containers the
 * application registers by what they can do, and the dispatch of the commands instruments send them.
 * Each call to `createHost` returns a host that shares no state with another.
 */
import { linearChart, offsetChart } from './chart';
import type { Chart } from './chart';
import { containerCommandType } from './container';
import type { ContainerInput, Hit, Kind, Marks, Place } from './container';
import { displacementOnPlane, marksOfDisplacement } from './displacement';
import type { Displacement, Freedom, PlaneInput, Pt } from './displacement';
import { takePointer } from './dom';
import { createMachine } from './machine';
import { createRouter } from './routing';
import { from } from './signal';
import { gripType, heldPerformer, pickUp } from './substrate';
import type { Target } from './substrate';
import { createViews } from './targeting';
import type { View } from './targeting';

/** A container that creates and removes elements. */
export type Container = {
  /** Empty when it can create nothing now. */
  kinds(): readonly Kind[];
  add(kind: string, place: Place): void;
  remove(ids: readonly string[]): void;
};

/** A container whose elements have a position. */
export type Placed = {
  position(id: string): Pt | undefined;
  move(id: string, to: Pt): void;
  /** Without it, both axes are in pixels of the view. */
  charts?(id: string): { readonly x: Chart<number> | null; readonly y: Chart<number> | null } | undefined;
};

/** A container whose elements are written to. */
export type Written = {
  /** False when the element refuses the text. */
  write(id: string, text: string): boolean;
};

/** Sets an entry under a name. Its disposer removes it unless a later entry has replaced it. */
const enrolIn =
  <E>(registry: Map<string, E>, same: (a: E, b: E) => boolean = (a, b) => a === b) =>
  (name: string, entry: E): (() => void) => {
    registry.set(name, entry);
    return () => {
      const found = registry.get(name);
      if (found !== undefined && same(found, entry)) registry.delete(name);
    };
  };

/** One pixel per unit. */
const pixels = (origin: number, extent: number, value: number): Freedom => ({
  chart: offsetChart(linearChart([0, Math.max(extent, 1)], [0, Math.max(extent, 1)]), origin),
  value,
});

/** `onWrite` learns, after each `write` command, whether the element took the text. */
export const createHost = (options: { readonly onWrite?: (accepted: boolean) => void } = {}) => {
  const machine = createMachine();
  const router = createRouter(machine);
  const views = createViews();

  const containers = new Map<string, Container>();
  const placed = new Map<string, { readonly placed: Placed; readonly always: boolean }>();
  const written = new Map<string, Written>();
  const claims = new Set<string>();

  const enrol = enrolIn(containers);
  const enrolled = (name: string): Container | undefined => containers.get(name);
  const holds = (hit: { readonly container: string }): boolean => containers.has(hit.container);

  const placeEntry = enrolIn(placed, (a, b) => a.placed === b.placed);
  /** With `always`, a press on an element moves it whatever instrument is chosen. */
  const enrolPlaced = (name: string, container: Placed, always = false): (() => void) =>
    placeEntry(name, { placed: container, always });
  const placedIn = (name: string) => placed.get(name);

  const enrolWritten = enrolIn(written);
  const writtenIn = (name: string): Written | undefined => written.get(name);
  const writtenNames = (): readonly string[] => [...written.keys()];

  /** The instrument in hand acts on these itself: a default instrument leaves them. */
  const claim = (names: readonly string[]): (() => void) => {
    for (const name of names) claims.add(name);
    return () => {
      for (const name of names) claims.delete(name);
    };
  };
  const claimed = (name: string): boolean => claims.has(name);

  const performers = new Map<string, Target>();

  // The containers are mutated in place, so each command is performed once, not folded.
  const perform = (name: string): void => {
    if (performers.has(name)) return;
    performers.set(
      name,
      heldPerformer(machine, router, name, containerCommandType, (command) => {
        if (command.kind === 'add') return enrolled(name)?.add(command.of, command.place);
        if (command.kind === 'remove') return enrolled(name)?.remove(command.ids);
        if (command.kind === 'write') return options.onWrite?.(writtenIn(name)?.write(command.id, command.text) ?? false);
        const reached = placedIn(name)?.placed;
        const at = reached?.position(command.id);
        if (at !== undefined) reached?.move(command.id, command.to(at));
      }),
    );
  };

  const registerContainer = (name: string, container: Container): (() => void) => {
    perform(name);
    return enrol(name, container);
  };

  const registerPlaced = (name: string, container: Placed, always = false): (() => void) => {
    perform(name);
    return enrolPlaced(name, container, always);
  };

  const registerWritten = (name: string, container: Written): (() => void) => {
    perform(name);
    return enrolWritten(name, container);
  };

  const targets = (): readonly Target[] => [...performers.values()];

  const registerView = (view: View): (() => void) => views.register(view);

  const listen = (
    target: EventTarget,
    onInput: (input: ContainerInput) => void,
    options: Parameters<typeof takePointer>[4] = {},
  ): (() => void) => takePointer(target, views, (name) => enrolled(name)?.kinds() ?? [], onInput, options);

  /**
   * Hosts a displacement instrument over the containers whose elements have a position. It takes those
   * registered with `always` from the moment it is attached, and every other one while it is selected.
   * `radius` is the radius of its footprint, which `listen` receives.
   */
  const displacement = <A>(name: string, definition: Displacement<A>, options: { readonly radius?: number } = {}) => {
    const instrument = displacementOnPlane(definition);
    let selected = false;
    let feed: ((input: PlaneInput) => void) | undefined;

    const takes = (hit: Hit): boolean => {
      const reached = placedIn(hit.container);
      return reached !== undefined && !claimed(hit.container) && (reached.always || selected);
    };

    const pressOn = (hit: Hit | undefined): PlaneInput => {
      const element = hit?.element;
      const reached = hit === undefined ? undefined : placedIn(hit.container)?.placed;
      const at = element === undefined ? undefined : reached?.position(element);
      const frame = hit === undefined ? undefined : views.get(hit.container)?.rect();
      if (hit === undefined || element === undefined || at === undefined || frame === undefined)
        return { kind: 'press', target: null };
      const own = reached?.charts?.(element);
      const along = (chart: Chart<number> | null, value: number): Freedom | null => chart && { chart, value };
      return {
        kind: 'press',
        target: {
          container: hit.container,
          element,
          x: own ? along(own.x, at.x) : pixels(frame.left, frame.right - frame.left, at.x),
          y: own ? along(own.y, at.y) : pixels(frame.top, frame.bottom - frame.top, at.y),
        },
      };
    };

    // A press comes after the move to its point.
    const planeInputs = (input: ContainerInput): readonly PlaneInput[] => {
      if (input.kind !== 'down' && input.kind !== 'move' && input.kind !== 'up') return [];
      if (input.kind === 'up') return [{ kind: 'release' }];
      const { hit } = input;
      const over = hit?.element === undefined ? undefined : { container: hit.container, element: hit.element };
      const move: PlaneInput = { kind: 'move', p: { x: input.x, y: input.y }, over };
      return input.kind === 'move' ? [move] : [move, pressOn(hit)];
    };

    /** Does nothing while the instrument is not attached. */
    const input = (each: ContainerInput): void => planeInputs(each).forEach((plane) => feed?.(plane));

    /** Picks the instrument up onto the targets registered so far. `show` receives its marks while it is selected. */
    const attach = (target: EventTarget, show: (marks: Marks) => void = () => {}): (() => void) => {
      const inputs = machine.pushChannel<PlaneInput>(`${name}:inputs`);
      const held = pickUp(machine, name, instrument, gripType(containerCommandType), from(machine, inputs), targets());
      const unwatch = machine.output(held.attrsStream(), (attrs) => {
        if (selected) show(marksOfDisplacement(attrs));
      });
      feed = inputs.push;
      const release = listen(target, input, { accepts: takes, capture: true, radius: options.radius });
      return () => {
        release();
        feed = undefined;
        unwatch();
        held.drop();
        inputs.close();
      };
    };

    /** Returns the function that deselects it. */
    const select = (): (() => void) => {
      selected = true;
      return () => {
        selected = false;
      };
    };

    return { takes, input, attach, select };
  };

  return {
    machine,
    router,
    views,
    enrol,
    enrolled,
    holds,
    enrolPlaced,
    placedIn,
    enrolWritten,
    writtenIn,
    writtenNames,
    claim,
    claimed,
    registerContainer,
    registerPlaced,
    registerWritten,
    registerView,
    targets,
    listen,
    displacement,
  };
};

export type Host = ReturnType<typeof createHost>;
