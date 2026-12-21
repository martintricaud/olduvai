import type { Numbers } from "./field";

export const W = 128, H = 96, N = W * H;
export type Key = "x" | "y" | "hue" | "sat" | "bright";
export type Pixels = Readonly<Record<Key, Numbers>>;
/** An axis shows a field, or piles up the dots ("stack"). */
export type Axis = Key | "stack";
export type View = { id: string; across: Key; up: Axis; w: number; h: number };
export const AXES: Record<Key, { name: string; lo: number; hi: number; wrap?: number; down?: boolean }> = {
  x: { name: "x position", lo: -0.5, hi: W - 0.5 },
  y: { name: "y position", lo: -0.5, hi: H - 0.5, down: true },
  hue: { name: "hue", lo: 0, hi: 360, wrap: 360 },
  sat: { name: "saturation", lo: -40, hi: 295 },
  bright: { name: "brightness", lo: -40, hi: 295 },
};

/** Where each dot is on screen, from 0 to 1. This is all a view is. */
export const place = (v: View, p: Pixels) => {
  const coord = (k: Key) => {
    const a = AXES[k], f = p[k], out = new Float64Array(f.length);
    for (let i = 0; i < f.length; i++) { const x = a.wrap ? ((f[i]! % a.wrap) + a.wrap) % a.wrap : f[i]!; out[i] = (x - a.lo) / (a.hi - a.lo); }
    return out;
  };
  const px = coord(v.across);
  if (v.up !== "stack") {
    const py = coord(v.up);
    if (!AXES[v.up].down) for (let i = 0; i < py.length; i++) py[i] = 1 - py[i]!;
    return { px, py, size: 0 };
  }
  const count = new Int32Array(v.w), rank = new Int32Array(px.length);
  for (let i = px.length - 1; i >= 0; i--) { const c = Math.min(v.w - 1, Math.max(0, Math.floor(px[i]! * v.w))); rank[i] = count[c]!++; }
  const most = Math.max(...count), py = new Float64Array(px.length);
  for (let i = 0; i < py.length; i++) py[i] = 1 - (rank[i]! + 0.5) / most;
  return { px, py, size: 1 / most };
};

/** The binding: what a movement on screen means in the data. Null: it means nothing there. */
export const meaning = (v: View, dx: number, dy: number): Partial<Record<Key, number>> => {
  const a = AXES[v.across], out: Partial<Record<Key, number>> = { [v.across]: dx * (a.hi - a.lo) };
  if (v.up !== "stack") { const b = AXES[v.up]; out[v.up] = (out[v.up] ?? 0) + dy * (b.hi - b.lo) * (b.down ? 1 : -1); }
  return out;
};

export type Wish = Partial<Record<Key, Numbers>>;
/** These pixels, moved by this much: the same wish whatever the view. NaN asks for nothing. */
export const shift = (from: Pixels, who: Uint8Array, by: Partial<Record<Key, number>>): Wish =>
  Object.fromEntries(Object.entries(by).map(([k, d]) => [k, from[k as Key].map((x, i) => (who[i] ? x + d! : NaN))]));

export const toRGB = (h: number, s: number, v: number, out: Uint8ClampedArray, at: number) => {
  h = (((h % 360) + 360) % 360) / 60; s = Math.min(255, Math.max(0, s)) / 255; v = Math.min(255, Math.max(0, v));
  const f = (n: number) => { const k = (n + h) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  out[at] = f(5); out[at + 1] = f(3); out[at + 2] = f(1); out[at + 3] = 255;
};
export const fromRGB = (d: ArrayLike<number>): Pixels => {
  const n = d.length / 4, p = { x: new Float64Array(n), y: new Float64Array(n), hue: new Float64Array(n), sat: new Float64Array(n), bright: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    const r = d[4 * i]!, g = d[4 * i + 1]!, b = d[4 * i + 2]!, v = Math.max(r, g, b), c = v - Math.min(r, g, b);
    p.x[i] = i % W; p.y[i] = Math.floor(i / W); p.bright[i] = v; p.sat[i] = v ? (255 * c) / v : 0;
    p.hue[i] = c ? (60 * (v === r ? ((g - b) / c + 6) % 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4)) : 0;
  }
  return p;
};
