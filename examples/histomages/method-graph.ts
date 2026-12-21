/**
 * The method graph of the page, in the sense of DeltaBlue and SkyBlue (Sannella, UIST 1994).
 * A constraint relates variables. To satisfy it, one of its methods runs: it reads some of them and computes the others.
 * The method graph shows which method each constraint uses. It depends on the gesture, so there is one graph per gesture.
 */
import type { Axis, Key, View } from "./app";

export const KEYS: Key[] = ["x", "y", "bright", "sat", "hue"], COLOUR: Key[] = ["bright", "sat", "hue"];
/** A property; a property of the edited pixels or of the others; one of the three variables of a view; or the average. */
export type Variable = string;
export type Method = { id: string; name: string; reads: Variable[]; writes: Variable[]; view?: number; port?: "across" | "up" | "colour" };
export type Gesture = { view: number; paints: Key[] | null } | null;

export const methodGraph = (views: View[], gesture: Gesture, held: boolean): Method[] => {
  const v = gesture && views[gesture.view]!;
  const edited: Key[] = !gesture ? [] : gesture.paints ?? [v!.across, ...(v!.up === "stack" ? [] : [v!.up])];
  // The average relates the edited pixels to the others, so a held average splits the brightness in two.
  const split = held && edited.includes("bright"), written = (k: Key) => (split && k === "bright" ? "bright.edited" : k);
  const axis = (i: number, port: "across" | "up", shows: Axis): Method => {
    const on = `v${i}.${port}`, n = port === "across" ? "x" : "y", base = { id: on, view: i, port };
    if (shows === "stack") return { ...base, name: "count", reads: [views[i]!.across], writes: [on] };
    return gesture?.view === i && !gesture.paints ? { ...base, name: n, reads: [on], writes: [written(shows)] } : { ...base, name: n, reads: [shows], writes: [on] };
  };
  return [
    ...(gesture ? [{ id: "hand", name: "hand", reads: [], writes: gesture.paints ? [`v${gesture.view}.colour`] : [`v${gesture.view}.across`, ...(v!.up === "stack" ? [] : [`v${gesture.view}.up`])] }] : []),
    ...(held ? [{ id: "hold", name: "hold", reads: [], writes: ["average"] }] : []),
    { id: "mean", name: "mean", reads: held ? ["average", ...(split ? ["bright.edited"] : [])] : ["bright"], writes: [held ? (split ? "bright.others" : "bright") : "average"] },
    ...views.flatMap((w, i): Method[] => {
      const painted = gesture?.view === i ? gesture.paints : null, on = `v${i}.colour`;
      return [axis(i, "across", w.across), axis(i, "up", w.up), { id: on, name: "colour", view: i, port: "colour",
        reads: painted ? [on, ...COLOUR.filter((k) => !painted.includes(k))] : COLOUR, writes: painted ? painted.map(written) : [on] }];
    }),
  ];
};

/** The rules of the notation: one method per variable, and no cycle. Returns what is broken, or null. */
export const invalid = (methods: Method[]): string | null => {
  const parts = (v: Variable) => (v === "bright" ? ["bright.edited", "bright.others"] : [v]), by = new Map<string, Method>();
  for (const m of methods) for (const p of m.writes.flatMap(parts)) { if (by.has(p)) return `${p} is computed by ${by.get(p)!.id} and by ${m.id}`; by.set(p, m); }
  const state = new Map<Method, 1 | 2>();
  const visit = (m: Method): string | null => {
    if (state.get(m) === 2) return null; if (state.get(m) === 1) return `cycle through ${m.id}`; state.set(m, 1);
    for (const p of m.reads.flatMap(parts)) { const from = by.get(p), bad = from && visit(from); if (bad) return bad; }
    state.set(m, 2); return null;
  };
  for (const m of methods) { const bad = visit(m); if (bad) return bad; }
  return null;
};
