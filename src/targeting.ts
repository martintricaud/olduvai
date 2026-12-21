/**
 * Targeting. A widget declares one relation through its view: the graph, a list of pairs "this rectangle
 * draws this element". Every operator is derived here from the graph and never supplied: the image and the
 * upper inverse of the correspondence from elements to the plane, and of its converse.
 * Every rectangle and region is in the coordinates of the viewport.
 */

export type Rect = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/** The footprint of an instrument: a rectangle, or a disc. A point is a disc of radius 0. */
export type Region =
  | ({ readonly kind: 'rect' } & Rect)
  | { readonly kind: 'disc'; readonly x: number; readonly y: number; readonly radius: number };

export const pointRegion = (x: number, y: number): Region => ({ kind: 'disc', x, y, radius: 0 });

export const rectRegion = (rect: Rect): Region => ({ kind: 'rect', ...rect });

const clampTo = (lo: number, hi: number, v: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * Whether the region and the rectangle share a place. A point belongs to a rectangle on its left and
 * top edges and not on its right and bottom ones, so that two adjacent rows never both hold it.
 */
export const meets = (region: Region, rect: Rect): boolean => {
  if (region.kind === 'rect')
    return region.left < rect.right && rect.left < region.right && region.top < rect.bottom && rect.top < region.bottom;
  if (region.radius === 0)
    return rect.left <= region.x && region.x < rect.right && rect.top <= region.y && region.y < rect.bottom;
  const dx = region.x - clampTo(rect.left, rect.right, region.x);
  const dy = region.y - clampTo(rect.top, rect.bottom, region.y);
  return Math.hypot(dx, dy) <= region.radius;
};

/** Whether the whole rectangle lies in the region. */
export const encloses = (region: Region, rect: Rect): boolean => {
  if (region.kind === 'rect')
    return region.left <= rect.left && rect.right <= region.right && region.top <= rect.top && rect.bottom <= region.bottom;
  const far = (x: number, y: number): boolean => Math.hypot(x - region.x, y - region.y) <= region.radius;
  return far(rect.left, rect.top) && far(rect.right, rect.top) && far(rect.left, rect.bottom) && far(rect.right, rect.bottom);
};

/** What a widget declares about the container it shows. */
export type View = {
  /** The name of the container the widget shows. */
  readonly name: string;
  /** The widget's own place. */
  rect(): Rect;
  /**
   * The pairs of an element and a rectangle that draws it. An element drawn in several places has a pair
   * for each; an element the widget does not draw has none.
   */
  graph(): readonly (readonly [string, Rect])[];
  /** Whether the order of the elements on screen is their order in the data. False when absent. */
  readonly ordered?: boolean;
  /** The axis along which the elements follow one another. `y` when absent. */
  readonly axis?: 'x' | 'y';
};

/**
 * F, from the elements a view draws to the plane: F(i) is the union of the rectangles of i.
 * `image(ids)` covers exactly the places of the elements named. `upperInverse(region)` gives the elements
 * that lie wholly in the region: selection by enclosing. The image of a set of drawn elements lies in a
 * region exactly when the set is included in the upper inverse of the region.
 */
export const correspondence = (view: View) => ({
  image: (ids: readonly string[]): readonly Rect[] => view.graph().flatMap(([id, rect]) => (ids.includes(id) ? [rect] : [])),
  upperInverse: (region: Region): readonly string[] => {
    const graph = view.graph();
    const outside = new Set(graph.flatMap(([id, rect]) => (encloses(region, rect) ? [] : [id])));
    return [...new Set(graph.map(([id]) => id))].filter((id) => !outside.has(id));
  },
});

/**
 * The converse of F, from the plane to the elements. `image(region)` gives the elements with a rectangle
 * that meets the region: what an instrument is over, and selection by touching. `upperInverse(ids)` tests a
 * point: every element drawn there is among those named. The image of a region is included in a set exactly
 * when the upper inverse of the set holds at every point of the region.
 */
export const converse = (view: View) => ({
  image: (region: Region): readonly string[] => [
    ...new Set(view.graph().flatMap(([id, rect]) => (meets(region, rect) ? [id] : []))),
  ],
  upperInverse:
    (ids: readonly string[]) =>
    (x: number, y: number): boolean =>
      view.graph().every(([id, rect]) => ids.includes(id) || !meets(pointRegion(x, y), rect)),
});

const centreOf = (region: Region): { readonly x: number; readonly y: number } =>
  region.kind === 'disc' ? region : { x: (region.left + region.right) / 2, y: (region.top + region.bottom) / 2 };

/**
 * The element the region meets whose rectangle is closest to the region's centre, the first of the graph
 * on a tie. A rectangle that holds the centre is at distance 0.
 */
export const nearest = (view: View, region: Region): string | undefined => {
  const { x, y } = centreOf(region);
  let found: { readonly id: string; readonly distance: number } | undefined;
  for (const [id, rect] of view.graph()) {
    if (!meets(region, rect)) continue;
    const distance = Math.hypot(x - clampTo(rect.left, rect.right, x), y - clampTo(rect.top, rect.bottom, y));
    if (found === undefined || distance < found.distance) found = { id, distance };
  }
  return found?.id;
};

/**
 * The rank a new element would take at a point: the number of places, among those the view shows,
 * whose centre comes before the point along the view's axis. Meaningful only for an ordered view.
 */
export const rankAt = (view: View, x: number, y: number): number => {
  const axis = view.axis ?? 'y';
  const before = axis === 'y' ? y : x;
  return correspondence(view)
    .image(converse(view).image(rectRegion(view.rect())))
    .filter((rect) => (axis === 'y' ? (rect.top + rect.bottom) / 2 : (rect.left + rect.right) / 2) < before).length;
};

/** The views of an interface, by the name of the container each shows. */
export const createViews = () => {
  const views = new Map<string, View>();
  return {
    /** Declares a view. A second view under one name replaces the first. Returns the disposer. */
    register: (view: View): (() => void) => {
      views.set(view.name, view);
      return () => {
        if (views.get(view.name) === view) views.delete(view.name);
      };
    },
    get: (name: string): View | undefined => views.get(name),
    all: (): readonly View[] => [...views.values()],
  };
};

export type Views = ReturnType<typeof createViews>;
