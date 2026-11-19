import { describe, expect, it } from 'vitest';
import { createViews, encloses, meets, only, pointRegion, rectRegion, viewViolations, within } from '../src/targeting';
import type { Rect, Region, View } from '../src/targeting';

const box = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom });

/** A view given by the table of the places that show each element. */
const tableView = (name: string, places: Readonly<Record<string, readonly Rect[]>>, frame: Rect): View => ({
  name,
  rect: () => frame,
  ordered: true,
  axis: 'y',
  under: (region) => Object.keys(places).filter((id) => places[id].some((rect) => meets(region, rect))),
  whereShown: (ids) => ids.flatMap((id) => places[id] ?? []),
});

/** Three rows 20 high stacked from y = 100, and a fourth element shown in two places. */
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

describe('under', () => {
  it('gives the elements a point, a disc and a rectangle reach, and none outside the view', () => {
    expect(ROWS.under(pointRegion(50, 130))).toEqual(['b']);
    expect(ROWS.under({ kind: 'disc', x: 50, y: 120, radius: 3 })).toEqual(['a', 'b']);
    expect(ROWS.under(rectRegion(box(10, 110, 20, 150)))).toEqual(['a', 'b', 'c']);
    expect(ROWS.under(pointRegion(500, 500))).toEqual([]);
  });

  it('finds an element shown in two places from either one', () => {
    expect(ROWS.under(pointRegion(310, 110))).toEqual(['twice']);
    expect(ROWS.under(pointRegion(310, 210))).toEqual(['twice']);
  });
});

describe('within', () => {
  it('gives the elements every place of which lies inside the region', () => {
    const lasso = rectRegion(box(0, 115, 250, 165));

    expect(ROWS.under(lasso)).toEqual(['a', 'b', 'c']);
    expect(within(ROWS, lasso)).toEqual(['b', 'c']);
  });

  it('leaves out an element one of whose places is outside the region', () => {
    const lasso = rectRegion(box(290, 90, 330, 130));

    expect(ROWS.under(lasso)).toEqual(['twice']);
    expect(within(ROWS, lasso)).toEqual([]);
    expect(within(ROWS, rectRegion(box(290, 90, 330, 230)))).toEqual(['twice']);
  });

  it('is included in under for every sample region', () => {
    const regions: Region[] = [
      rectRegion(box(0, 0, 400, 400)),
      rectRegion(box(0, 110, 100, 130)),
      { kind: 'disc', x: 100, y: 130, radius: 40 },
      pointRegion(50, 130),
    ];

    for (const region of regions)
      expect(within(ROWS, region).every((id) => ROWS.under(region).includes(id))).toBe(true);
  });
});

describe('only', () => {
  it('is true where the point shows nothing outside the elements named, and where it shows nothing', () => {
    expect(only(ROWS, ['b'], 50, 130)).toBe(true);
    expect(only(ROWS, ['a', 'c'], 50, 130)).toBe(false);
    expect(only(ROWS, [], 500, 500)).toBe(true);
  });
});

describe('the adjunction between under and only', () => {
  const pointsOf = (rect: Rect): [number, number][] => {
    const points: [number, number][] = [];
    for (let x = rect.left; x < rect.right; x += 5) for (let y = rect.top; y < rect.bottom; y++) points.push([x, y]);
    return points;
  };

  it('holds on samples: what is under a region is among some elements exactly when each of its points shows only those', () => {
    const areas = [box(0, 100, 50, 120), box(0, 110, 50, 150), box(290, 190, 330, 230), box(400, 400, 420, 420)];
    const sets = [[], ['a'], ['a', 'b'], ['a', 'b', 'c'], ['twice'], ['a', 'b', 'c', 'twice']];

    for (const area of areas)
      for (const set of sets) {
        const left = ROWS.under(rectRegion(area)).every((id) => set.includes(id));
        const right = pointsOf(area).every(([x, y]) => only(ROWS, set, x, y));
        expect([area, set, left]).toEqual([area, set, right]);
      }
  });
});

describe('viewViolations', () => {
  const REGIONS: Region[] = [
    pointRegion(50, 110),
    pointRegion(50, 130),
    rectRegion(box(0, 110, 100, 150)),
    { kind: 'disc', x: 310, y: 160, radius: 45 },
    rectRegion(box(400, 400, 500, 500)),
  ];

  it('reports nothing for a view whose two maps agree', () => {
    expect(viewViolations(ROWS, REGIONS, ['a', 'b', 'c', 'twice'])).toEqual([]);
  });

  it('reports a view that shows an element at a place where its under does not find it', () => {
    const lying: View = { ...ROWS, whereShown: (ids) => [...ROWS.whereShown(ids), ...(ids.includes('a') ? [box(400, 400, 450, 450)] : [])] };

    expect(viewViolations(lying, REGIONS, ['a', 'b'])).toEqual([
      { region: REGIONS[4], id: 'a', under: false, shown: true },
    ]);
  });

  it('reports a view whose under finds an element where no place shows it', () => {
    const lying: View = { ...ROWS, under: (region) => [...ROWS.under(region), 'c'] };

    expect(viewViolations(lying, [pointRegion(50, 110)], ['c'])).toEqual([
      { region: pointRegion(50, 110), id: 'c', under: true, shown: false },
    ]);
  });
});

describe('createViews', () => {
  const OTHER = tableView('points', { p: [box(600, 100, 610, 110)] }, box(500, 0, 800, 300));

  it('gives, for each view a region reaches, the elements under it', () => {
    const views = createViews();
    views.register(ROWS);
    views.register(OTHER);

    expect(views.under(pointRegion(50, 130)).map(({ view, ids }) => [view.name, ids])).toEqual([['rows', ['b']]]);
    expect(views.under(pointRegion(605, 105)).map(({ view, ids }) => [view.name, ids])).toEqual([['points', ['p']]]);
    expect(views.under(pointRegion(900, 900))).toEqual([]);
  });

  it('gives the places of the elements of a named container, and none for an unknown name', () => {
    const views = createViews();
    views.register(ROWS);

    expect(views.whereShown('rows', ['b'])).toEqual([box(0, 120, 200, 140)]);
    expect(views.whereShown('unknown', ['b'])).toEqual([]);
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
