/**
 * A strictly monotone two-way map between a screen interval and a value domain.
 * `bounds` holds the smallest and the largest value of the domain, in that order.
 */
export type Chart<V> = {
  readonly toPixel: (v: V) => number;
  readonly fromPixel: (px: number) => V;
  readonly bounds: readonly [V, V];
};

/** Maps the values of `range` linearly onto the pixels of `track`. `range` must be increasing. */
export const linearChart = (range: readonly [number, number], track: readonly [number, number]): Chart<number> => {
  const slope = (track[1] - track[0]) / (range[1] - range[0]);
  return {
    toPixel: (v) => track[0] + (v - range[0]) * slope,
    fromPixel: (px) => range[0] + (px - track[0]) / slope,
    bounds: range,
  };
};

/** The same map, with every pixel shifted by `origin`: pixel 0 of `chart` becomes pixel `origin`. */
export const offsetChart = <V>(chart: Chart<V>, origin: number): Chart<V> => ({
  toPixel: (v) => chart.toPixel(v) + origin,
  fromPixel: (px) => chart.fromPixel(px - origin),
  bounds: chart.bounds,
});

export const clamp = (lo: number, hi: number, v: number): number => (v < lo ? lo : v > hi ? hi : v);

/** The value of the chart's domain that is closest to `v`. */
export const clampTo = (chart: Chart<number>, v: number): number => clamp(chart.bounds[0], chart.bounds[1], v);
