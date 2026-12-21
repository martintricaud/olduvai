import { describe, expect, it } from 'vitest';
import { converse, correspondence, createViews, encloses, meets, nearest, pointRegion, rectRegion } from '../src/targeting';
import type { Rect, View } from '../src/targeting';

const box = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom });

/** A view given by the table of the places that draw each element. */
const tableView = (name: string, places: Readonly<Record<string, readonly Rect[]>>, frame: Rect): View => ({
  name,
  rect: () => frame,
  graph: () => Object.entries(places).flatMap(([id, rects]) => rects.map((rect) => [id, rect] as const)),
  ordered: true,
  axis: 'y',
});

/** Three rows 20 high stacked from y = 100, and a fourth element drawn in two places. */
const ROWS = tableView(
  'rows',
  {
    a: [box(0, 100, 200, 120)],
    b: [box(0, 120, 200, 140)],
    c: [box(0, 140, 200, 160)],
    twice: [box(300, 100, 320, 120), box(300, 200, 320, 220)],
  },
  box(0, 100, 320, 220),
);

const IDS = ['a', 'b', 'c', 'twice'];

/** Every subset of the elements of ROWS. */
const SETS: readonly (readonly string[])[] = IDS.reduce<string[][]>(
  (sets, id) => [...sets, ...sets.map((set) => [...set, id])],
  [[]],
);

const AREAS = [
  box(0, 100, 50, 120),
  box(0, 110, 50, 150),
  box(0, 115, 250, 165),
  box(290, 90, 330, 130),
  box(290, 90, 330, 230),
  box(290, 190, 330, 230),
  box(0, 0, 400, 400),
  box(400, 400, 420, 420),
];

const pointsOf = (rect: Rect): [number, number][] => {
  const points: [number, number][] = [];
  for (let x = rect.left; x < rect.right; x += 5) for (let y = rect.top; y < rect.bottom; y++) points.push([x, y]);
  return points;
};

describe('meets and encloses', () => {
  it('holds a point in a rectangle on its left and top edges, and not on its right and bottom ones', () => {
    const row = box(0, 100, 200, 120);

    expect(meets(pointRegion(0, 100), row)).toBe(true);
    expect(meets(pointRegion(199, 119), row)).toBe(true);
    expect(meets(pointRegion(200, 110), row)).toBe(false);
    expect(meets(pointRegion(50, 120), row)).toBe(false);
  });

  it('holds a disc to meet a rectangle within its radius, and to enclose one whose corners it reaches', () => {
    const square = box(10, 10, 20, 20);

    expect(meets({ kind: 'disc', x: 25, y: 15, radius: 5 }, square)).toBe(true);
    expect(meets({ kind: 'disc', x: 26, y: 15, radius: 5 }, square)).toBe(false);
    expect(encloses({ kind: 'disc', x: 15, y: 15, radius: 8 }, square)).toBe(true);
    expect(encloses({ kind: 'disc', x: 15, y: 15, radius: 6 }, square)).toBe(false);
  });

  it('holds a rectangle to meet another that overlaps it, and to enclose one that lies inside', () => {
    const region = rectRegion(box(0, 0, 100, 100));

    expect(meets(region, box(90, 90, 150, 150))).toBe(true);
    expect(meets(region, box(100, 0, 150, 50))).toBe(false);
    expect(encloses(region, box(10, 10, 100, 100))).toBe(true);
    expect(encloses(region, box(90, 90, 150, 150))).toBe(false);
  });
});

describe('the correspondence of a view', () => {
  it('gives the rectangles of the elements named, and none for an element not drawn', () => {
    const { image } = correspondence(ROWS);

    expect(image(['b'])).toEqual([box(0, 120, 200, 140)]);
    expect(image(['twice'])).toEqual([box(300, 100, 320, 120), box(300, 200, 320, 220)]);
    expect(image(['absent'])).toEqual([]);
  });

  it('gives as its upper inverse the elements every rectangle of which lies inside the region', () => {
    const { upperInverse } = correspondence(ROWS);

    expect(upperInverse(rectRegion(box(0, 115, 250, 165)))).toEqual(['b', 'c']);
    expect(upperInverse(rectRegion(box(290, 90, 330, 130)))).toEqual([]);
    expect(upperInverse(rectRegion(box(290, 90, 330, 230)))).toEqual(['twice']);
  });

  it('holds on samples: the image of a set lies in a region exactly when the set is in its upper inverse', () => {
    const { image, upperInverse } = correspondence(ROWS);

    for (const area of AREAS)
      for (const set of SETS) {
        const region = rectRegion(area);
        const left = image(set).every((rect) => encloses(region, rect));
        const right = set.every((id) => upperInverse(region).includes(id));
        expect([area, set, left]).toEqual([area, set, right]);
      }
  });
});

describe('the converse of a view', () => {
  it('gives the elements a point, a disc and a rectangle meet, and none outside the view', () => {
    const { image } = converse(ROWS);

    expect(image(pointRegion(50, 130))).toEqual(['b']);
    expect(image({ kind: 'disc', x: 50, y: 120, radius: 3 })).toEqual(['a', 'b']);
    expect(image(rectRegion(box(10, 110, 20, 150)))).toEqual(['a', 'b', 'c']);
    expect(image(pointRegion(500, 500))).toEqual([]);
  });

  it('finds an element drawn in two places from either one, and names it once', () => {
    const { image } = converse(ROWS);

    expect(image(pointRegion(310, 110))).toEqual(['twice']);
    expect(image(pointRegion(310, 210))).toEqual(['twice']);
    expect(image(rectRegion(box(290, 90, 330, 230)))).toEqual(['twice']);
  });

  it('gives as its upper inverse the points where nothing outside the elements named is drawn', () => {
    const { upperInverse } = converse(ROWS);

    expect(upperInverse(['b'])(50, 130)).toBe(true);
    expect(upperInverse(['a', 'c'])(50, 130)).toBe(false);
    expect(upperInverse([])(500, 500)).toBe(true);
  });

  it('holds on samples: the image of a region is in a set exactly when its upper inverse holds at every point of the region', () => {
    const { image, upperInverse } = converse(ROWS);

    for (const area of AREAS)
      for (const set of SETS) {
        const left = image(rectRegion(area)).every((id) => set.includes(id));
        const right = pointsOf(area).every(([x, y]) => upperInverse(set)(x, y));
        expect([area, set, left]).toEqual([area, set, right]);
      }
  });
});

describe('nearest', () => {
  /** Two points of zero size 8 apart, and a box that holds a third point. */
  const POINTS = tableView(
    'points',
    { p: [box(100, 100, 100, 100)], q: [box(108, 100, 108, 100)], r: [box(200, 100, 220, 120)], s: [box(200, 100, 220, 120)] },
    box(0, 0, 400, 400),
  );

  it('gives the element whose rectangle is closest to the centre of the region', () => {
    expect(nearest(POINTS, { kind: 'disc', x: 103, y: 101, radius: 6 })).toBe('p');
    expect(nearest(POINTS, { kind: 'disc', x: 105, y: 101, radius: 6 })).toBe('q');
    expect(nearest(POINTS, rectRegion(box(95, 95, 109, 105)))).toBe('p');
  });

  it('gives the first of the graph on a tie', () => {
    expect(nearest(POINTS, { kind: 'disc', x: 104, y: 100, radius: 6 })).toBe('p');
    expect(nearest(POINTS, pointRegion(210, 110))).toBe('r');
  });

  it('gives nothing when the region meets no rectangle', () => {
    expect(nearest(POINTS, { kind: 'disc', x: 150, y: 100, radius: 6 })).toBeUndefined();
    expect(nearest(POINTS, pointRegion(100, 100))).toBeUndefined();
  });
});

describe('createViews', () => {
  const OTHER = tableView('points', { p: [box(600, 100, 610, 110)] }, box(500, 0, 800, 300));

  it('gives the view registered under a name, and none for an unknown name', () => {
    const views = createViews();
    views.register(ROWS);
    views.register(OTHER);

    expect(views.get('points')).toBe(OTHER);
    expect(views.get('unknown')).toBeUndefined();
    expect(views.all()).toEqual([ROWS, OTHER]);
  });

  it('forgets a view once its registration is disposed, unless another took its name', () => {
    const views = createViews();
    const dispose = views.register(ROWS);
    const replacement = tableView('rows', {}, box(0, 0, 10, 10));
    views.register(replacement);

    dispose();

    expect(views.get('rows')).toBe(replacement);
    expect(views.all()).toEqual([replacement]);
  });
});
