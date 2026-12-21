/**
 * Targeting in a DOM. A widget marks the element that shows a container with `data-container`, and each
 * element it shows with `data-element`. This module reads those marks; it is the only one that knows them.
 */
import type { ContainerInput, Hit, Kind } from './container';
import { numericField } from './pointer';
import { nearest, rankAt } from './targeting';
import type { Rect, View, Views } from './targeting';

/** What this module reads of a DOM element, so that a plain object can stand for one in a test. */
export type Marked = {
  getAttribute(name: string): string | null;
  readonly parentElement: Marked | null;
  getBoundingClientRect(): Rect;
  querySelectorAll(selector: string): ArrayLike<Marked>;
};

const boxOf = (node: Marked): Rect => {
  const { left, top, right, bottom } = node.getBoundingClientRect();
  return { left, top, right, bottom };
};

/**
 * The view of a widget whose elements are DOM nodes. `root` carries `data-container`.
 * A list is ordered along `y` unless the options say otherwise.
 */
export const domView = (
  root: Marked,
  options: { readonly ordered?: boolean; readonly axis?: 'x' | 'y' } = {},
): View => {
  const name = root.getAttribute('data-container');
  if (name === null) throw new Error('the root of a DOM view carries no data-container attribute');
  return {
    name,
    rect: () => boxOf(root),
    graph: () =>
      Array.from(root.querySelectorAll('[data-element]')).flatMap((node): (readonly [string, Rect])[] => {
        const id = node.getAttribute('data-element');
        return id === null ? [] : [[id, boxOf(node)]];
      }),
    ordered: options.ordered ?? true,
    axis: options.axis ?? 'y',
  };
};

const hasMarkedAncestor = (node: Marked, root: Marked, attribute: string): boolean => {
  for (let up = node.parentElement; up !== null; up = up.parentElement) {
    if (up.getAttribute(attribute) !== null) return true;
    if (up === root) return false;
  }
  return false;
};

export type NestingViolation = {
  readonly problem: 'element outside every container' | 'container inside another';
  readonly mark: string;
};

/**
 * The marks under `root` for which walking up from the pointer gives a wrong target: an element outside
 * every container, and a container inside another, which this library has no data part to describe.
 */
export const nestingViolations = (root: Marked): readonly NestingViolation[] => [
  ...Array.from(root.querySelectorAll('[data-element]'))
    .filter((node) => !hasMarkedAncestor(node, root, 'data-container'))
    .map((node): NestingViolation => ({
      problem: 'element outside every container',
      mark: node.getAttribute('data-element') ?? '',
    })),
  ...Array.from(root.querySelectorAll('[data-container]'))
    .filter((node) => hasMarkedAncestor(node, root, 'data-container'))
    .map((node): NestingViolation => ({
      problem: 'container inside another',
      mark: node.getAttribute('data-container') ?? '',
    })),
];

/**
 * What is under a point, for the container instruments. `target` is the node the browser found at the
 * point, so the widget in front is the one that answers. `kindsOf` gives what a container can create
 * now: that belongs to the substrate, not to its view. `radius` is the reach of the instrument around the
 * point, for a view that draws its elements itself.
 */
export const hitAt = (
  views: Views,
  target: Marked,
  clientX: number,
  clientY: number,
  kindsOf: (container: string) => readonly Kind[],
  radius = 0,
): Hit | undefined => {
  let marked: string | undefined;
  for (let node: Marked | null = target; node !== null; node = node.parentElement) {
    marked ??= node.getAttribute('data-element') ?? undefined;
    const name = node.getAttribute('data-container');
    if (name === null) continue;
    const view = views.get(name);
    if (view === undefined) return undefined;
    const frame = view.rect();
    return {
      container: name,
      kinds: kindsOf(name),
      // A view that draws its elements itself has no node per element, and is asked.
      element: marked ?? nearest(view, { kind: 'disc', x: clientX, y: clientY, radius }),
      place: {
        x: clientX - frame.left,
        y: clientY - frame.top,
        index: view.ordered === true ? rankAt(view, clientX, clientY) : undefined,
      },
    };
  }
  return undefined;
};

/**
 * The first view among `nodes`, which the browser gives topmost first for a point
 * (`document.elementsFromPoint`). For a point of action that is not the pointer: no event leads to it.
 */
export const viewAmong = (views: Views, nodes: Iterable<Marked>): View | undefined => {
  for (const node of nodes) {
    const name = node.getAttribute('data-container');
    const view = name === null ? undefined : views.get(name);
    if (view !== undefined) return view;
  }
  return undefined;
};

const isMarked = (value: unknown): value is Marked =>
  typeof value === 'object' && value !== null && 'getAttribute' in value && 'getBoundingClientRect' in value;

// The object form: Node 24 does not remove a listener that was added with the boolean form.
const CAPTURE = { capture: true };

const POINTER: Readonly<Record<string, 'down' | 'move' | 'up'>> = {
  pointerdown: 'down',
  pointermove: 'move',
  pointerup: 'up',
};

const capturesPointer = (value: unknown): value is { setPointerCapture(pointerId: number): void } =>
  typeof value === 'object' &&
  value !== null &&
  'setPointerCapture' in value &&
  typeof value.setPointerCapture === 'function';

/**
 * Feeds `onInput` the pointer inputs of the container instruments, read from `target`.
 * While attached, an event aimed at a container's widget is taken: the widget's own controls do not act.
 * The listeners are in the capture phase, so they run before the widget's. Returns the function that detaches.
 * `accepts` limits what is taken: an event whose hit it refuses is left alone and passed on with no hit.
 * With `capture`, the node pressed keeps receiving the pointer until the release, wherever the pointer
 * goes; the hits of the moves are then those of that node. `radius`, 0 by default, is the radius of the
 * instrument's footprint, a disc around the pointer.
 */
export const takePointer = (
  target: EventTarget,
  views: Views,
  kindsOf: (container: string) => readonly Kind[],
  onInput: (input: ContainerInput) => void,
  options: { readonly accepts?: (hit: Hit) => boolean; readonly capture?: boolean; readonly radius?: number } = {},
): (() => void) => {
  const hitOf = (event: Event): Hit | undefined => {
    if (!isMarked(event.target)) return undefined;
    const x = numericField(event, 'clientX');
    const y = numericField(event, 'clientY');
    const hit = hitAt(views, event.target, x, y, kindsOf, options.radius);
    if (hit === undefined || options.accepts?.(hit) === false) return undefined;
    event.preventDefault();
    event.stopPropagation();
    if (options.capture === true && event.type === 'pointerdown' && capturesPointer(event.target)) {
      try {
        event.target.setPointerCapture(numericField(event, 'pointerId'));
      } catch {
        // A synthetic event can carry a pointer the browser does not know; the press works without capture.
      }
    }
    return hit;
  };
  const listen = (event: Event): void => {
    const kind = POINTER[event.type];
    const hit = hitOf(event);
    // A select opens on mousedown and a checkbox toggles on click: those two are taken and not passed on.
    if (kind !== undefined)
      onInput({ kind, hit, x: numericField(event, 'clientX'), y: numericField(event, 'clientY') });
  };
  const types = [...Object.keys(POINTER), 'mousedown', 'click'];
  for (const type of types) target.addEventListener(type, listen, CAPTURE);
  return () => {
    for (const type of types) target.removeEventListener(type, listen, CAPTURE);
  };
};
