/**
 * Targeting. A widget declares one relation: "this place on the screen shows this element".
 * Two maps come from it. `under` gives the elements shown in a region: what an instrument is over.
 * `whereShown` gives the places that show some elements: where an instrument's marks are drawn.
 * Each has an adjoint, derived here and never supplied: `within` and `only`.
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
  /** Whether the order of the elements on screen is their order in the data. */
  readonly ordered: boolean;
  /** The axis along which the elements follow one another. */
  readonly axis: 'x' | 'y';
  /** The elements shown somewhere in the region. */
  under(region: Region): readonly string[];
  /** The places that show the elements named. An element shown nowhere gives no place. */
  whereShown(ids: readonly string[]): readonly Rect[];
};

/**
 * The elements shown only inside the region: every place that shows one lies in it.
 * `under` is selection by touching; this is selection by enclosing.
 */
export const within = (view: View, region: Region): readonly string[] =>
  view.under(region).filter((id) => view.whereShown([id]).every((rect) => encloses(region, rect)));

/** Whether the point shows nothing outside the elements named. */
export const only = (view: View, ids: readonly string[], x: number, y: number): boolean =>
  view.under(pointRegion(x, y)).every((id) => ids.includes(id));

/**
 * The samples on which the two maps of a view disagree. They are images of one relation, so an element
 * is under a region exactly when one of the places that show it meets the region.
 * An empty result proves nothing about other regions and elements.
 */
export const viewViolations = (
  view: View,
  regions: readonly Region[],
  ids: readonly string[],
): readonly { readonly region: Region; readonly id: string; readonly under: boolean; readonly shown: boolean }[] =>
  regions.flatMap((region) => {
    const found = view.under(region);
    return ids.flatMap((id) => {
      const under = found.includes(id);
      const shown = view.whereShown([id]).some((rect) => meets(region, rect));
      return under === shown ? [] : [{ region, id, under, shown }];
    });
  });

/**
 * The rank a new element would take at a point: the number of places, among those the view shows,
 * whose centre comes before the point along the view's axis. Meaningful only for an ordered view.
 */
export const rankAt = (view: View, x: number, y: number): number => {
  const before = view.axis === 'y' ? y : x;
  return view
    .whereShown(view.under(rectRegion(view.rect())))
    .filter((rect) => (view.axis === 'y' ? (rect.top + rect.bottom) / 2 : (rect.left + rect.right) / 2) < before).length;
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
    /**
     * For each view the region reaches, the elements under it. Views that overlap on screen are all
     * returned: which one is in front is known to the interface, not to this module.
     */
    under: (region: Region): readonly { readonly view: View; readonly ids: readonly string[] }[] =>
      [...views.values()]
        .filter((view) => meets(region, view.rect()))
        .map((view) => ({ view, ids: view.under(region) })),
    whereShown: (name: string, ids: readonly string[]): readonly Rect[] => views.get(name)?.whereShown(ids) ?? [],
  };
};

export type Views = ReturnType<typeof createViews>;
