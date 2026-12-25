/**
 * Select, Move and Paint, as instruments: a state of their own, and a pure transfer function. They know the
 * views, since a gesture means something only in a view, and they know nothing of the solver.
 */
import { ABSENT, changesType, createSelection as createNamedSelection, from, gripType, pickUp, present, selectionGrip, type Addressed, type Changes, type Grip, type Instrument, type Machine, type Router, type SelectionCommand, type Stream, type Target } from "../../src/index";
import { meaning, N, place, shift, type Key, type Pixels, type View, type Wish } from "./app";
import type { Numbers } from "./field";
import { KEYS } from "./image";

export type Tool = "select" | "move" | "paint";
export type Point = { x: number; y: number };
export type Placed = ReturnType<typeof place>;
export type Chosen = Uint8Array | null;
export type Brush = { radius: number; wish: (p: Pixels, who: Uint8Array) => Wish };
/** What the hand does, and what it does it on. The page finds these; an instrument only reads them. */
export type Press = { kind: "press"; at: Point; index: number; view: View; placed: Placed; pixels: Pixels; chosen: Chosen; brush: Brush };
export type Input = Press | { kind: "move"; at: Point } | { kind: "release" };
/** The state of each of the three instruments: the gesture under way, if any. */
export type Gesture = Omit<Press, "kind" | "at"> & { from: Point; at: Point; who: Uint8Array; count: number; changed: Key[] };

type PixelGrip = Grip<Changes<Numbers>>;
type Effect = Addressed<PixelGrip>;
const IMAGE = "image.pixels";
export const near = (t: Placed, v: View, at: Point, radius: number, into: Uint8Array) => {
  const ratio = v.h / v.w; let n = 0;
  for (let i = 0; i < N; i++) { const dx = t.px[i]! - at.x, dy = (t.py[i]! - at.y) * ratio; if (dx * dx + dy * dy < radius * radius) into[i] = 1; n += into[i]!; }
  return n;
};
const ask = (wish: Wish): PixelGrip => ({ kind: "apply", command: Object.fromEntries(Object.entries(wish).map(([k, v]) => [k, () => v!])) });
const to = (effect: PixelGrip) => present({ to: IMAGE, effect });
const begun = ({ kind: _, ...press }: Press, who: Uint8Array, count: number): Gesture => ({ ...press, from: press.at, who, count, changed: [] });

const move: Instrument<Input, Gesture | null, Effect> = {
  initial: null,
  transfer: (input, g) => {
    if (input.kind === "press") {
      const who = input.chosen ?? new Uint8Array(N);
      return [begun(input, who, input.chosen ? who.reduce((a, b) => a + b, 0) : near(input.placed, input.view, input.at, input.brush.radius, who)), to({ kind: "begin" })];
    }
    if (!g) return [null, ABSENT];
    if (input.kind === "release") return [null, to({ kind: "end" })];
    const by = meaning(g.view, input.at.x - g.from.x, input.at.y - g.from.y), changed = (Object.entries(by) as [Key, number][]).filter(([, d]) => Math.abs(d) > 1e-9).map(([k]) => k);
    return [{ ...g, at: input.at, changed: g.count ? changed : [] }, g.count ? to(ask(shift(g.pixels, g.who, by))) : ABSENT];
  },
};
const paint: Instrument<Input, Gesture | null, Effect> = {
  initial: null,
  transfer: (input, g) => {
    if (input.kind === "press") return [begun(input, new Uint8Array(N), 0), to({ kind: "begin" })];
    if (!g) return [null, ABSENT];
    if (input.kind === "release") return [null, to({ kind: "end" })];
    // Every pixel near the path is painted, not only those near the points the pointer reported.
    const { at } = input, r = g.brush.radius, who = g.who.slice(), steps = Math.max(1, Math.ceil(Math.hypot(at.x - g.at.x, at.y - g.at.y) / (r / 1.5)));
    let count = 0; for (let k = 1; k <= steps; k++) count = near(g.placed, g.view, { x: g.at.x + ((at.x - g.at.x) * k) / steps, y: g.at.y + ((at.y - g.at.y) * k) / steps }, r, who);
    if (!count) return [{ ...g, at }, ABSENT];
    const wish = g.brush.wish(g.pixels, who);
    return [{ ...g, at, who, count, changed: Object.keys(wish) as Key[] }, to(ask(wish))];
  },
};
/** The selection holds the indices of the chosen pixels as names; no name chosen is `null`. */
const SELECTION = "selection";
const namesOf = (chosen: Chosen): ReadonlySet<string> => new Set(chosen ? Array.from(chosen.keys()).filter((i) => chosen[i]).map(String) : []);
const replace = (chosen: Chosen): SelectionCommand => ({ kind: "replace", names: namesOf(chosen) });
const select: Instrument<Input, Gesture | null, Addressed<Grip<SelectionCommand>>> = {
  initial: null,
  transfer: (input, g) => {
    if (input.kind === "press") return [begun(input, new Uint8Array(0), 0), ABSENT];
    if (!g) return [null, ABSENT];
    if (input.kind === "move") return [{ ...g, at: input.at }, ABSENT];
    const inside = (v: number, a: number, b: number) => v >= Math.min(a, b) && v <= Math.max(a, b);
    const who = Uint8Array.from(g.placed.px, (x, i) => (inside(x, g.from.x, g.at.x) && inside(g.placed.py[i]!, g.from.y, g.at.y) ? 1 : 0));
    return [null, present({ to: SELECTION, effect: { kind: "once", command: replace(who.includes(1) ? who : null) } })];
  },
};

/** The selection is a substrate too: Select writes to it, and Move reads it at a press. */
export const createSelection = (m: Machine, router: Router, chosen: Chosen) => {
  const held = createNamedSelection(m, router, SELECTION, namesOf(chosen));
  // The page's own buttons (Clear, Reset) act on it as one more source of commands.
  const page = m.pushChannel<Grip<SelectionCommand>>("page"); held.accept({ name: "page", type: selectionGrip, stream: () => from(m, page) });
  // The pixel mask is rebuilt only when the set of names changes.
  let names: ReadonlySet<string> | undefined, mask: Chosen = null;
  const maskOf = (next: ReadonlySet<string>): Chosen => {
    if (next === names) return mask;
    names = next; mask = next.size ? new Uint8Array(N) : null;
    for (const i of next) mask![Number(i)] = 1;
    return mask;
  };
  return { target: held as Target, chosen: () => maskOf(held.chosen()), set: (next: Chosen) => page.push({ kind: "once", command: replace(next) }) };
};

/** Takes a tool in hand. It reaches whatever accepts its effects. */
export const take = (m: Machine, tool: Tool, inputs: () => Stream<Input>, targets: readonly Target[]) =>
  tool === "select" ? pickUp(m, "hand", select, selectionGrip, inputs(), targets) : pickUp(m, "hand", tool === "move" ? move : paint, gripType(changesType<Numbers>(KEYS)), inputs(), targets);
