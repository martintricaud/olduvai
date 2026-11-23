/**
 * Add and Delete over container substrates.
 * A container holds elements, creates one of a kind it declares, and gives up the ones named.
 * A container whose elements have a position also moves the one named, and one whose elements carry a
 * text also writes the one named.
 * The two instruments know no container: they read what the environment resolved under the pointer,
 * and send commands that every container obeys.
 */
import type { Endo, Pt } from './displacement';
import type { Instrument } from './instrument';
import { ABSENT, present } from './machine';
import type { Machine, Occurrence } from './machine';
import type { Router } from './routing';
import { heldSubstrate } from './substrate';
import type { Addressed, Grip } from './substrate';
import { opaqueType } from './type';

/**
 * Where a new element goes: a position in the widget, and a rank among its elements.
 * The rank is absent where the order of the elements on screen is not their order in the data.
 */
export type Place = { readonly x: number; readonly y: number; readonly index: number | undefined };

export type Kind = { readonly id: string; readonly label: string };

/** What the environment resolved under the pointer: a container, what it can create, and an element. */
export type Hit = {
  readonly container: string;
  readonly kinds: readonly Kind[];
  readonly element: string | undefined;
  readonly place: Place;
};

export type ContainerCommand =
  | { readonly kind: 'add'; readonly of: string; readonly place: Place }
  | { readonly kind: 'remove'; readonly ids: readonly string[] }
  /** `to` gives the element's next position from its current one, in the container's coordinates. */
  | { readonly kind: 'move'; readonly id: string; readonly to: Endo<Pt> }
  /** The element decides what the text means to it, and may refuse it. */
  | { readonly kind: 'write'; readonly id: string; readonly text: string };

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

export const containerCommandType = opaqueType(
  'container command',
  (value): value is ContainerCommand =>
    isObject(value) &&
    (value.kind === 'add' || value.kind === 'remove' || value.kind === 'move' || value.kind === 'write'),
);

/**
 * A container of items. `create` builds an item of a kind at a place, under the id it is given;
 * `idOf` reads an item's id back. `moved` gives an item its next position; a container without it
 * ignores a `move`. `written` gives an item the text it is sent; a container without it ignores a `write`.
 * Commands are obeyed one instrument at a time.
 */
export const containerSubstrate = <T>(
  m: Machine,
  router: Router,
  name: string,
  initial: readonly T[],
  create: (kind: string, place: Place, id: string) => T,
  idOf: (item: T) => string,
  moved?: (item: T, to: Endo<Pt>) => T,
  written?: (item: T, text: string) => T,
) => {
  type Shelf = { readonly items: readonly T[]; readonly made: number };
  const obey = (shelf: Shelf, command: ContainerCommand): Shelf => {
    if (command.kind === 'remove')
      return { ...shelf, items: shelf.items.filter((item) => !command.ids.includes(idOf(item))) };
    if (command.kind === 'move')
      return moved === undefined
        ? shelf
        : { ...shelf, items: shelf.items.map((item) => (idOf(item) === command.id ? moved(item, command.to) : item)) };
    if (command.kind === 'write')
      return written === undefined
        ? shelf
        : { ...shelf, items: shelf.items.map((item) => (idOf(item) === command.id ? written(item, command.text) : item)) };
    const at = Math.max(0, Math.min(command.place.index ?? shelf.items.length, shelf.items.length));
    const item = create(command.of, command.place, `${name}-${shelf.made + 1}`);
    return { items: [...shelf.items.slice(0, at), item, ...shelf.items.slice(at)], made: shelf.made + 1 };
  };
  const held = heldSubstrate(m, router, name, containerCommandType, { items: initial, made: 0 }, obey);
  return { name: held.name, accept: held.accept, items: (): readonly T[] => held.current().items };
};

export type ContainerInput =
  | {
      readonly kind: 'down' | 'move' | 'up';
      readonly hit: Hit | undefined;
      /** The pointer on the page, where a prompt opens. */
      readonly x: number;
      readonly y: number;
    }
  | { readonly kind: 'choose'; readonly of: string }
  | { readonly kind: 'confirm' }
  | { readonly kind: 'cancel' };

const send = (to: string, command: ContainerCommand): Occurrence<Addressed<Grip<ContainerCommand>>> =>
  present({ to, effect: { kind: 'once', command } });

/** What a widget draws for the instrument in hand. */
export type Marks = {
  readonly container: string | undefined;
  readonly insertion: Place | undefined;
  readonly hovered: string | undefined;
  readonly pending: readonly string[];
};

export const NO_MARKS: Marks = { container: undefined, insertion: undefined, hovered: undefined, pending: [] };

export type AddAttrs =
  | { readonly phase: 'idle'; readonly over: Hit | undefined }
  | { readonly phase: 'choosing'; readonly hit: Hit; readonly x: number; readonly y: number };

const ADD_IDLE: AddAttrs = { phase: 'idle', over: undefined };

/**
 * Add. Over a container that can create something, it shows where the element would go. A press adds at
 * once when the container declares one kind, and asks which when it declares several.
 */
export const addInstrument: Instrument<ContainerInput, AddAttrs, Addressed<Grip<ContainerCommand>>> = {
  initial: ADD_IDLE,
  transfer: (input, attrs) => {
    switch (input.kind) {
      case 'move':
        return attrs.phase === 'idle'
          ? [input.hit !== undefined && input.hit.kinds.length > 0 ? { phase: 'idle', over: input.hit } : ADD_IDLE, ABSENT]
          : [attrs, ABSENT];
      case 'down': {
        const { hit } = input;
        if (hit === undefined) return [attrs, ABSENT];
        if (hit.kinds.length === 0) return [ADD_IDLE, ABSENT];
        if (hit.kinds.length > 1) return [{ phase: 'choosing', hit, x: input.x, y: input.y }, ABSENT];
        return [ADD_IDLE, send(hit.container, { kind: 'add', of: hit.kinds[0].id, place: hit.place })];
      }
      case 'choose':
        return attrs.phase === 'choosing'
          ? [ADD_IDLE, send(attrs.hit.container, { kind: 'add', of: input.of, place: attrs.hit.place })]
          : [attrs, ABSENT];
      case 'cancel':
        return [ADD_IDLE, ABSENT];
      case 'up':
      case 'confirm':
        return [attrs, ABSENT];
    }
  },
};

/** The ghost: it stays where the element will go while its kind is chosen. */
export const marksOfAdd = (attrs: AddAttrs): Marks => {
  const at = attrs.phase === 'idle' ? attrs.over : attrs.hit;
  return at === undefined ? NO_MARKS : { ...NO_MARKS, container: at.container, insertion: at.place };
};

export const addEngaged = (attrs: AddAttrs): boolean => attrs.phase === 'choosing';

export type DeleteAttrs =
  | { readonly phase: 'idle'; readonly hovered: { readonly container: string; readonly element: string } | undefined }
  | { readonly phase: 'collecting'; readonly container: string; readonly ids: readonly string[] }
  | {
      readonly phase: 'confirming';
      readonly container: string;
      readonly ids: readonly string[];
      readonly x: number;
      readonly y: number;
    };

const DELETE_IDLE: DeleteAttrs = { phase: 'idle', hovered: undefined };

/**
 * Delete. It marks the element under the pointer, collects the elements swept while pressed,
 * and at the release waits for a confirmation before removing them.
 */
export const removeInstrument: Instrument<ContainerInput, DeleteAttrs, Addressed<Grip<ContainerCommand>>> = {
  initial: DELETE_IDLE,
  transfer: (input, attrs) => {
    switch (input.kind) {
      case 'down': {
        const { hit } = input;
        if (hit === undefined) return [attrs, ABSENT];
        return [
          { phase: 'collecting', container: hit.container, ids: hit.element === undefined ? [] : [hit.element] },
          ABSENT,
        ];
      }
      case 'move': {
        const { hit } = input;
        if (attrs.phase === 'confirming') return [attrs, ABSENT];
        if (attrs.phase === 'collecting')
          return hit?.container !== attrs.container || hit.element === undefined || attrs.ids.includes(hit.element)
            ? [attrs, ABSENT]
            : [{ ...attrs, ids: [...attrs.ids, hit.element] }, ABSENT];
        return [
          hit?.element === undefined
            ? DELETE_IDLE
            : { phase: 'idle', hovered: { container: hit.container, element: hit.element } },
          ABSENT,
        ];
      }
      case 'up':
        if (attrs.phase !== 'collecting') return [attrs, ABSENT];
        return [
          attrs.ids.length === 0
            ? DELETE_IDLE
            : { phase: 'confirming', container: attrs.container, ids: attrs.ids, x: input.x, y: input.y },
          ABSENT,
        ];
      case 'confirm':
        return attrs.phase === 'confirming'
          ? [DELETE_IDLE, send(attrs.container, { kind: 'remove', ids: attrs.ids })]
          : [attrs, ABSENT];
      case 'cancel':
        return [DELETE_IDLE, ABSENT];
      case 'choose':
        return [attrs, ABSENT];
    }
  },
};

export const marksOfDelete = (attrs: DeleteAttrs): Marks =>
  attrs.phase === 'idle'
    ? attrs.hovered === undefined
      ? NO_MARKS
      : { ...NO_MARKS, container: attrs.hovered.container, hovered: attrs.hovered.element }
    : { ...NO_MARKS, container: attrs.container, pending: attrs.ids };

export const deleteEngaged = (attrs: DeleteAttrs): boolean => attrs.phase !== 'idle';
