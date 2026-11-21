import { describe, expect, it } from 'vitest';
import { linearChart, offsetChart } from '../src/chart';
import { containerCommandType, containerSubstrate, NO_MARKS } from '../src/container';
import {
  displace,
  displacementEngaged,
  displacementOnPlane,
  marksOfDisplacement,
} from '../src/displacement';
import type { Displacement, Freedom, PlaneInput, Pt } from '../src/displacement';
import { lifecycleViolations } from '../src/instrument';
import { createMachine } from '../src/machine';
import { createRouter } from '../src/routing';
import { from } from '../src/signal';
import { gripType, pickUp } from '../src/substrate';

type Panel = { readonly id: string; readonly at: Pt };

const GRIPS = gripType(containerCommandType);

/** The container's origin is at (20, 30) on the screen, and one unit of position is one pixel. */
const ORIGIN = { x: 20, y: 30 };
const freedom = (origin: number, value: number): Freedom => ({
  chart: offsetChart(linearChart([0, 1000], [0, 1000]), origin),
  value,
});

/** A container of two panels, and displacement instruments in hand over it. */
const setup = () => {
  const m = createMachine();
  const panels = containerSubstrate<Panel>(
    m,
    createRouter(m),
    'panels',
    [
      { id: 'a', at: { x: 100, y: 50 } },
      { id: 'b', at: { x: 400, y: 50 } },
    ],
    (_kind, place, id) => ({ id, at: { x: place.x, y: place.y } }),
    (panel) => panel.id,
    (panel, to) => ({ ...panel, at: to(panel.at) }),
  );
  const inHand = <A>(name: string, definition: Displacement<A>) => {
    const inputs = m.pushChannel<PlaneInput>(`${name}:inputs`);
    const hand = pickUp(m, name, displacementOnPlane(definition), GRIPS, from(m, inputs), [panels]);
    return { hand, feed: (...sequence: PlaneInput[]): void => sequence.forEach(inputs.push) };
  };
  const at = (id: string): Pt | undefined => panels.items().find((panel) => panel.id === id)?.at;
  return { panels, inHand, at };
};

const move = (x: number, y: number, over?: string): PlaneInput => ({
  kind: 'move',
  p: { x, y },
  over: over === undefined ? undefined : { container: 'panels', element: over },
});
/** A press on a panel at the position `at`, free along both axes unless `axes` says otherwise. */
const press = (element: string, at: Pt, axes: readonly ('x' | 'y')[] = ['x', 'y']): PlaneInput => ({
  kind: 'press',
  target: {
    container: 'panels',
    element,
    x: axes.includes('x') ? freedom(ORIGIN.x, at.x) : null,
    y: axes.includes('y') ? freedom(ORIGIN.y, at.y) : null,
  },
});
const RELEASE: PlaneInput = { kind: 'release' };

describe('displace on the elements of a container', () => {
  it('moves an element along both axes, and keeps the pointer where it took the element', () => {
    const { inHand, at } = setup();
    const { feed } = inHand('displace', displace);

    feed(move(125, 85), press('a', { x: 100, y: 50 }), move(135, 80));
    expect(at('a')).toEqual({ x: 110, y: 45 });

    feed(move(125, 85));
    expect(at('a')).toEqual({ x: 100, y: 50 });
    expect(at('b')).toEqual({ x: 400, y: 50 });
  });

  it('moves an element that has one axis along that axis only', () => {
    const { inHand, at } = setup();
    const { feed } = inHand('displace', displace);

    feed(move(125, 85), press('a', { x: 100, y: 50 }, ['x']), move(140, 300));

    expect(at('a')).toEqual({ x: 115, y: 50 });
  });

  it('moves nothing before a press, after the release, or after a press on no element', () => {
    const { inHand, at, panels } = setup();
    const { hand, feed } = inHand('displace', displace);

    feed(move(125, 85), move(300, 300));
    feed(press('a', { x: 100, y: 50 }), RELEASE, move(10, 10));
    feed({ kind: 'press', target: null }, move(200, 200), RELEASE);

    expect(panels.items().map((panel) => panel.at)).toEqual([
      { x: 100, y: 50 },
      { x: 400, y: 50 },
    ]);
    expect(at('a')).toEqual({ x: 100, y: 50 });
    // The state follows the pointer whether or not an element is held.
    expect(hand.attrs().x.p).toEqual({ x: 200, y: 200 });
    expect(hand.attrs().y.p).toEqual({ x: 200, y: 200 });
  });

  it('gives each run the pointer with its own axis first', () => {
    const { inHand } = setup();
    const { hand, feed } = inHand('displace', displace);

    feed(move(7, 3));

    expect(hand.attrs().x.p).toEqual({ x: 7, y: 3 });
    expect(hand.attrs().y.p).toEqual({ x: 3, y: 7 });
  });

  it('cannot move an element of a container that another instrument holds', () => {
    const { inHand, at } = setup();
    const first = inHand('first', displace);
    const second = inHand('second', displace);

    first.feed(move(125, 85), press('a', { x: 100, y: 50 }));
    second.feed(move(425, 85), press('b', { x: 400, y: 50 }), move(500, 85), RELEASE);
    expect(at('b')).toEqual({ x: 400, y: 50 });

    first.feed(RELEASE);
    second.feed(move(425, 85), press('b', { x: 400, y: 50 }), move(435, 85));
    expect(at('b')).toEqual({ x: 410, y: 50 });
  });
});

describe('the marks of displace', () => {
  const instrument = displacementOnPlane(displace);
  const after = (...inputs: PlaneInput[]) =>
    inputs.reduce((attrs, input) => instrument.transfer(input, attrs)[0], instrument.initial);

  it('name the element under the pointer, and none when there is none', () => {
    expect(marksOfDisplacement(after(move(1, 1, 'a')))).toEqual({ ...NO_MARKS, container: 'panels', hovered: 'a' });
    expect(marksOfDisplacement(after(move(1, 1, 'a'), move(2, 2)))).toEqual(NO_MARKS);
  });

  it('name the element held while the pointer is over another one or over none', () => {
    const held = after(move(1, 1, 'a'), press('a', { x: 0, y: 0 }), move(500, 1, 'b'));
    expect(marksOfDisplacement(held)).toEqual({ ...NO_MARKS, container: 'panels', hovered: 'a' });
    expect(marksOfDisplacement(after(move(1, 1, 'a'), press('a', { x: 0, y: 0 }), move(9, 9), RELEASE))).toEqual(NO_MARKS);
  });
});

describe('the lifecycle of displace', () => {
  it('can take an element from every state it reaches, and release it', () => {
    const report = lifecycleViolations(displacementOnPlane(displace), {
      inputs: [move(1, 1, 'a'), move(2, 2), press('a', { x: 0, y: 0 }), { kind: 'press', target: null }, RELEASE],
      engaged: displacementEngaged,
      depth: 4,
      key: (attrs) => JSON.stringify([attrs.held, attrs.over, attrs.x.p]),
    });

    expect(report).toEqual({ cannotEngage: [], cannotRelease: [] });
  });
});
