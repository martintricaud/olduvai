import { describe, expect, it } from 'vitest';
import type { ContainerInput, Kind } from '../src/container';
import { domView, hitAt, nestingViolations, takePointer, viewAmong } from '../src/dom';
import type { Marked } from '../src/dom';
import { converse, correspondence, createViews, pointRegion, rectRegion } from '../src/targeting';
import type { Rect } from '../src/targeting';

const box = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom });

/** A plain object standing for a DOM element: its marks, its box, its children. It can receive events. */
class Node extends EventTarget implements Marked {
  parentElement: Node | null = null;
  readonly children: Node[] = [];
  constructor(
    readonly marks: Readonly<Record<string, string>>,
    readonly rect: Rect,
    children: readonly Node[] = [],
  ) {
    super();
    for (const child of children) {
      child.parentElement = this;
      this.children.push(child);
    }
  }
  getAttribute(name: string): string | null {
    return this.marks[name] ?? null;
  }
  getBoundingClientRect(): Rect {
    return this.rect;
  }
  querySelectorAll(selector: string): Node[] {
    const attribute = selector.slice(1, -1);
    return this.children.flatMap((child) => [
      ...(child.getAttribute(attribute) === null ? [] : [child]),
      ...child.querySelectorAll(selector),
    ]);
  }
}

/** A list at (100, 40) holding three rows 20 high; each row holds an inner node, like a label. */
const list = () => {
  const inners = [0, 1, 2].map((i) => new Node({}, box(110, 42 + i * 20, 150, 58 + i * 20)));
  const rows = inners.map((inner, i) => new Node({ 'data-element': `row-${i}` }, box(100, 40 + i * 20, 300, 60 + i * 20), [inner]));
  const root = new Node({ 'data-container': 'rows' }, box(100, 40, 300, 140), rows);
  return { root, rows, inners };
};

const KINDS: readonly Kind[] = [{ id: 'row', label: 'Row' }];
const kindsOf = (): readonly Kind[] => KINDS;

describe('domView', () => {
  it('pairs each marked node with its box, so that its operators find the rows', () => {
    const view = domView(list().root);

    expect(view.name).toBe('rows');
    expect(view.graph()).toEqual([
      ['row-0', box(100, 40, 300, 60)],
      ['row-1', box(100, 60, 300, 80)],
      ['row-2', box(100, 80, 300, 100)],
    ]);
    expect(converse(view).image(pointRegion(120, 70))).toEqual(['row-1']);
    expect(converse(view).image(rectRegion(box(100, 55, 120, 85)))).toEqual(['row-0', 'row-1', 'row-2']);
    expect(correspondence(view).image(['row-2'])).toEqual([box(100, 80, 300, 100)]);
  });

  it('is ordered along y unless told otherwise, and refuses a root with no container mark', () => {
    expect(domView(list().root)).toMatchObject({ ordered: true, axis: 'y' });
    expect(domView(list().root, { ordered: false, axis: 'x' })).toMatchObject({ ordered: false, axis: 'x' });
    expect(() => domView(new Node({}, box(0, 0, 1, 1)))).toThrow(/data-container/);
  });
});

describe('hitAt', () => {
  const setup = (options?: Parameters<typeof domView>[1]) => {
    const made = list();
    const views = createViews();
    views.register(domView(made.root, options));
    return { ...made, views };
  };

  it('finds the nearest marked element under the nearest container, in the coordinates of the widget', () => {
    const { views, inners } = setup();

    expect(hitAt(views, inners[1], 130, 70, kindsOf)).toEqual({
      container: 'rows',
      kinds: KINDS,
      element: 'row-1',
      // The pointer is at the centre of row 1: that row is not above it, so only row 0 is counted.
      place: { x: 30, y: 30, index: 1 },
    });
  });

  it('names no element for a point on the widget and on no row', () => {
    const { views, root } = setup();

    expect(hitAt(views, root, 120, 130, kindsOf)?.element).toBeUndefined();
  });

  it('gives the rank after every row whose centre is above the pointer', () => {
    const { views, root } = setup();
    const ranks = [30, 49, 51, 69, 71, 91, 400].map((y) => hitAt(views, root, 120, y, kindsOf)?.place.index);

    expect(ranks).toEqual([0, 0, 1, 1, 2, 3, 3]);
  });

  it('gives no rank for a view declared unordered', () => {
    const { views, rows } = setup({ ordered: false });

    expect(hitAt(views, rows[0], 120, 50, kindsOf)?.place).toEqual({ x: 20, y: 10, index: undefined });
  });

  it('asks a view that draws its elements itself for the nearest within the radius, when no node is marked', () => {
    const views = createViews();
    const canvas = new Node({ 'data-container': 'points' }, box(0, 0, 500, 500));
    views.register({
      name: 'points',
      rect: () => box(0, 0, 500, 500),
      graph: () => [
        ['p3', box(200, 100, 200, 100)],
        ['p4', box(210, 100, 210, 100)],
      ],
    });

    expect(hitAt(views, canvas, 203, 101, kindsOf, 6)?.element).toBe('p3');
    expect(hitAt(views, canvas, 206, 101, kindsOf, 6)?.element).toBe('p4');
    expect(hitAt(views, canvas, 220, 101, kindsOf, 6)?.element).toBeUndefined();
    expect(hitAt(views, canvas, 203, 101, kindsOf)?.element).toBeUndefined();
    expect(hitAt(views, canvas, 203, 101, kindsOf, 6)?.place.index).toBeUndefined();
  });

  it('takes the marked node before the view, whatever the radius', () => {
    const { views, inners } = setup();

    expect(hitAt(views, inners[1], 130, 61, kindsOf, 10)?.element).toBe('row-1');
  });

  it('resolves nothing outside every container, nor for a container no view is registered for', () => {
    const { rows } = setup();
    const stray = new Node({}, box(0, 0, 10, 10));

    expect(hitAt(createViews(), rows[0], 120, 50, kindsOf)).toBeUndefined();
    expect(hitAt(setup().views, stray, 5, 5, kindsOf)).toBeUndefined();
  });
});

describe('viewAmong', () => {
  it('gives the view of the first node, topmost first, that shows a registered container', () => {
    const views = createViews();
    const { root, rows } = list();
    const view = domView(root);
    views.register(view);
    const overlay = new Node({}, box(0, 0, 500, 500));
    const unknown = new Node({ 'data-container': 'unregistered' }, box(0, 0, 500, 500));

    expect(viewAmong(views, [overlay, unknown, rows[0], root])).toBe(view);
    expect(viewAmong(views, [overlay, rows[0]])).toBeUndefined();
    expect(viewAmong(views, [])).toBeUndefined();
  });
});

describe('nestingViolations', () => {
  it('reports nothing for elements marked inside their container', () => {
    const page = new Node({}, box(0, 0, 500, 500), [list().root]);

    expect(nestingViolations(page)).toEqual([]);
  });

  it('reports a marked element outside every container, and a container inside another', () => {
    const inner = new Node({ 'data-container': 'inner' }, box(0, 0, 10, 10));
    const outer = new Node({ 'data-container': 'outer' }, box(0, 0, 100, 100), [inner]);
    const stray = new Node({ 'data-element': 'lost' }, box(200, 0, 210, 10));
    const page = new Node({}, box(0, 0, 500, 500), [outer, stray]);

    expect(nestingViolations(page)).toEqual([
      { problem: 'element outside every container', mark: 'lost' },
      { problem: 'container inside another', mark: 'inner' },
    ]);
  });
});

describe('takePointer', () => {
  const pointerEvent = (type: string, x: number, y: number): Event =>
    Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y });

  /** Listens on the row itself: in a real DOM the event reaches the window; here nothing bubbles. */
  const setup = () => {
    const made = list();
    const views = createViews();
    views.register(domView(made.root));
    const inputs: ContainerInput[] = [];
    const release = takePointer(made.rows[1], views, kindsOf, (input) => inputs.push(input));
    return { ...made, inputs, release };
  };

  it('turns a pointer event on a marked element into an input with its hit, and takes the event', () => {
    const { rows, inputs } = setup();
    const down = pointerEvent('pointerdown', 120, 70);

    rows[1].dispatchEvent(down);

    expect(inputs).toEqual([
      { kind: 'down', x: 120, y: 70, hit: { container: 'rows', kinds: KINDS, element: 'row-1', place: { x: 20, y: 30, index: 1 } } },
    ]);
    expect(down.defaultPrevented).toBe(true);
  });

  it('takes a click and a mousedown on a container without passing them on', () => {
    const { rows, inputs } = setup();
    const click = pointerEvent('click', 120, 70);

    rows[1].dispatchEvent(click);
    rows[1].dispatchEvent(pointerEvent('mousedown', 120, 70));

    expect(inputs).toEqual([]);
    expect(click.defaultPrevented).toBe(true);
  });

  it('passes a pointer event outside every container on with no hit, and leaves it alone', () => {
    const stray = new Node({}, box(0, 0, 10, 10));
    const inputs: ContainerInput[] = [];
    takePointer(stray, createViews(), kindsOf, (input) => inputs.push(input));
    const move = pointerEvent('pointermove', 5, 5);

    stray.dispatchEvent(move);

    expect(inputs).toEqual([{ kind: 'move', hit: undefined, x: 5, y: 5 }]);
    expect(move.defaultPrevented).toBe(false);
  });

  it('leaves alone an event whose hit the filter refuses, and passes it on with no hit', () => {
    const made = list();
    const views = createViews();
    views.register(domView(made.root));
    const inputs: ContainerInput[] = [];
    takePointer(made.rows[1], views, kindsOf, (input) => inputs.push(input), { accepts: (hit) => hit.element === 'row-0' });
    const down = pointerEvent('pointerdown', 120, 70);
    const click = pointerEvent('click', 120, 70);

    made.rows[1].dispatchEvent(down);
    made.rows[1].dispatchEvent(click);

    expect(inputs).toEqual([{ kind: 'down', hit: undefined, x: 120, y: 70 }]);
    expect([down.defaultPrevented, click.defaultPrevented]).toEqual([false, false]);
  });

  it('captures the pointer on the node pressed when asked to, and only for a press it takes', () => {
    const made = list();
    const views = createViews();
    views.register(domView(made.root));
    const captured: number[] = [];
    const row = Object.assign(made.rows[1], { setPointerCapture: (id: number) => void captured.push(id) });
    const press = (): Event => Object.assign(pointerEvent('pointerdown', 120, 70), { pointerId: 7 });

    const release = takePointer(row, views, kindsOf, () => {}, { capture: true });
    row.dispatchEvent(press());
    row.dispatchEvent(Object.assign(pointerEvent('pointermove', 121, 70), { pointerId: 7 }));
    release();
    expect(captured).toEqual([7]);

    takePointer(row, views, kindsOf, () => {}, { capture: true, accepts: () => false });
    row.dispatchEvent(press());
    expect(captured).toEqual([7]);
  });

  it('gives the nearest element within its radius on a view that draws its elements itself', () => {
    const views = createViews();
    const canvas = new Node({ 'data-container': 'points' }, box(0, 0, 500, 500));
    views.register({ name: 'points', rect: () => box(0, 0, 500, 500), graph: () => [['p', box(200, 100, 200, 100)]] });
    const inputs: ContainerInput[] = [];
    takePointer(canvas, views, kindsOf, (input) => inputs.push(input), { radius: 6 });
    takePointer(canvas, views, kindsOf, (input) => inputs.push(input));

    canvas.dispatchEvent(pointerEvent('pointerdown', 204, 100));

    expect(inputs.map((input) => (input.kind === 'down' ? input.hit?.element : null))).toEqual(['p', undefined]);
  });

  it('stops listening once released', () => {
    const { rows, inputs, release } = setup();

    release();
    rows[1].dispatchEvent(pointerEvent('pointerdown', 120, 70));

    expect(inputs).toEqual([]);
  });
});
