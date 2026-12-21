/** Draws the method graph. Rounded boxes are variables, square boxes are constraints. ELK routes the arrows; the boxes keep their places. */
import { W, H, AXES, type View, type Pixels, type Key, type Axis } from "./app";
import { methodGraph, KEYS, type Gesture, type Method } from "./method-graph";

export type AxisName = "across" | "up";
export type Wiring = { view: number; axis: AxisName };
export type Scene = { views: View[]; pixels: Pixels; gesture: Gesture; colour: boolean; wiring: Wiring | null; held: boolean; average: number };
const GAP = 6, TOP = 78, BOX = 26, STEM = 18, HEAD = BOX + STEM, AT = { across: 0.2, colour: 0.5, up: 0.8 };
const SHORT: Record<Key, string> = { x: "x position", y: "y position", bright: "brightness", sat: "saturation", hue: "hue" };
export const viewName = (v: View, i: number) => (v.across === "x" && v.up === "y" ? "image" : v.up === "stack" ? `${AXES[v.across].name} histogram` : `view ${i + 1}`);
/** What an axis would show if it were connected to this box. Null: it cannot be. */
export const target = (axis: AxisName, box: string): Axis | null => (box === "count" ? (axis === "up" ? "stack" : null) : (box as Key));

type Edge = { id: string; prop: Key; method: Method; out: boolean };
type P = { x: number; y: number };
const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector(q) as unknown as T;
const key = (v: string) => v.split(".")[0] as Key, isKey = (v: string) => KEYS.includes(key(v));

export const skeleton = () => `<svg id="edges" aria-hidden="true"></svg><div id="g-hold" class="con">hold</div><div id="g-average" class="box avg"></div><div id="g-mean" class="con">mean</div><div id="g-hand" class="con">hand</div><span id="g-edited" class="part">edited</span><span id="g-others" class="part">others</span>
  <button id="d-count" class="con can" data-box="count">count</button>
  ${KEYS.map((k) => `<button id="d-${k}" class="box prop" data-box="${k}"><canvas id="m-${k}" width="${W}" height="${H}"></canvas><b>${SHORT[k]}</b></button>`).join("")}
  ${[0, 1, 2].map((i) => `<div id="d-v${i}" class="box vw"><canvas id="m-v${i}"></canvas><b></b></div><div id="l${i}-colour" class="con tone" title="colour" aria-label="colour"></div>${(["across", "up"] as const).map((a) => `<button id="l${i}-${a}" class="con axis" data-view="${i}" data-axis="${a}"></button>`).join("")}`).join("")}`;

/** Colours are left out unless asked for, or unless the gesture paints. */
export const shown = (s: Scene) => methodGraph(s.views, s.gesture, s.held).filter((m) => m.port !== "colour" || s.colour || (s.gesture?.paints && s.gesture.view === m.view));
export const edgesOf = (s: Scene, methods: Method[]): Edge[] => methods.filter((m) => m.port && !(s.wiring?.view === m.view && s.wiring?.axis === m.port))
  .flatMap((m) => [...m.reads.filter(isKey).map((v) => ({ v, out: false })), ...m.writes.filter(isKey).map((v) => ({ v, out: true }))].sort((a, b) => KEYS.indexOf(key(a.v)) - KEYS.indexOf(key(b.v))).map(({ v, out }) => ({ id: `${m.id}-${key(v)}`, prop: key(v), method: m, out })));

declare const ELK: undefined | (new () => { layout(g: unknown): Promise<any> });
let elk: { layout(g: unknown): Promise<any> } | null = null, shape = "", routes = new Map<string, P[]>(), between = 46, latest: Scene | null = null;
const sizes = (U: number) => { const pw = (U - 4 * GAP) / 5, vw = (U - 2 * GAP) / 3; return { pw, vw, ph: (pw - 8) * (H / W) + 40, vh: (vw - 10) * (H / W) + 42 }; };

export const elkGraph = (edges: Edge[], U: number) => {
  const { pw, vw, ph, vh } = sizes(U), at = (f: number) => vw * f;
  return { id: "root", layoutOptions: { "elk.algorithm": "layered", "elk.direction": "DOWN", "elk.edgeRouting": "ORTHOGONAL", "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      "elk.separateConnectedComponents": "false", "elk.partitioning.activate": "true", "elk.layered.crossingMinimization.strategy": "INTERACTIVE", "elk.layered.crossingMinimization.semiInteractive": "true",
      "elk.layered.nodePlacement.strategy": "SIMPLE", "elk.spacing.nodeNode": String(GAP), "elk.layered.spacing.nodeNodeBetweenLayers": "44", "elk.layered.spacing.edgeNodeBetweenLayers": "18", "elk.layered.spacing.edgeEdgeBetweenLayers": "9" },
    children: [
      ...KEYS.map((id, i) => ({ id, x: i * (pw + GAP), y: 0, width: pw, height: ph, layoutOptions: { "elk.position": `(${i * (pw + GAP)},0)`, "elk.partitioning.partition": "0", "elk.portConstraints": "FIXED_SIDE" } })),
      ...[0, 1, 2].map((i) => ({ id: `v${i}`, x: i * (vw + GAP), y: 200, width: vw, height: vh + HEAD, layoutOptions: { "elk.position": `(${i * (vw + GAP)},200)`, "elk.partitioning.partition": "1", "elk.portConstraints": "FIXED_POS" },
        ports: (Object.entries(AT)).map(([p, f]) => ({ id: `v${i}.${p}`, x: at(f), y: 0, width: 0, height: 0, layoutOptions: { "elk.port.side": "NORTH" } })) }))],
    edges: edges.map((e) => ({ id: e.id, sources: [e.prop], targets: [e.method.id] })) };
};
const route = async (edges: Edge[], U: number) => {
  const { pw, vw, ph } = sizes(U), at = (f: number) => vw * f;
  if (!elk && typeof ELK !== "undefined") elk = new ELK();
  if (!elk) { // Until the library has loaded, straight lines.
    routes = new Map(edges.map((e) => [e.id, [{ x: KEYS.indexOf(e.prop) * (pw + GAP) + pw / 2, y: ph }, { x: e.method.view! * (vw + GAP) + at(AT[e.method.port!]), y: ph + 44 }]]));
    between = 44; return;
  }
  const out = await elk.layout(elkGraph(edges, U));
  routes = new Map(out.edges.map((e: any) => [e.id, [e.sections[0].startPoint, ...(e.sections[0].bendPoints ?? []), e.sections[0].endPoint]]));
  between = out.children.find((c: any) => c.id === "v0").y - ph;
};

/** A path with rounded corners. */
const path = (p: P[]) => p.map((q, i) => {
  if (!i) return `M${q.x} ${q.y}`; const a = p[i - 1]!, b = p[i + 1]; if (!b) return `L${q.x} ${q.y}`;
  const r = Math.min(6, Math.hypot(q.x - a.x, q.y - a.y) / 2, Math.hypot(b.x - q.x, b.y - q.y) / 2), to = (c: P) => { const d = Math.hypot(c.x - q.x, c.y - q.y) || 1; return `${q.x + ((c.x - q.x) * r) / d} ${q.y + ((c.y - q.y) * r) / d}`; };
  return `L${to(a)}Q${q.x} ${q.y} ${to(b)}`;
}).join("");
const move = (el: HTMLElement, x: number, y: number, w?: number, h?: number) => { el.style.transform = `translate(${x}px,${y}px)`; if (w) el.style.width = `${w}px`; if (h) el.style.height = `${h}px`; };

const arrange = (s: Scene, U: number) => {
  const { pw, vw, ph, vh } = sizes(U), cy = TOP + ph + between, vy = cy + HEAD, mx = 2 * (pw + GAP) + pw / 2, methods = shown(s), find = (id: string) => methods.find((m) => m.id === id);
  KEYS.forEach((k, i) => move($(`#d-${k}`), i * (pw + GAP), TOP, pw, ph));
  const bx = (i: number, port: keyof typeof AT) => i * (vw + GAP) + vw * AT[port];
  [0, 1, 2].forEach((i) => { move($(`#d-v${i}`), i * (vw + GAP), vy, vw, vh);
    (["across", "up"] as const).forEach((a) => { const el = $(`#l${i}-${a}`), w = s.views[i]![a] === "stack" ? 40 : 28; move(el, bx(i, a) - w / 2, cy, w, BOX); });
    const c = $(`#l${i}-colour`); c.hidden = !find(`v${i}.colour`); move(c, bx(i, "colour") - 11, cy, 22, BOX); });
  move($("#g-mean"), mx - 25, 4, 50, BOX); move($("#g-average"), mx - 25 - 18 - 62, 0, 62, 34); move($("#g-hold"), mx - 25 - 18 - 62 - 18 - 38, 4, 38, BOX); move($("#d-count"), U - 56, 4, 56, BOX);
  const hand = find("hand"), hold = find("hold"), mean = find("mean")!, split = mean.writes[0] === "bright.others", hy = vy + vh + 22, edge = s.gesture ? (s.gesture.view + 0.5) * (vw + GAP) - GAP / 2 : 0;
  $("#g-hand").hidden = !hand; $("#g-hold").hidden = !hold; move($("#g-hand"), edge - 26, hy, 52, BOX);
  $("#g-edited").hidden = $("#g-others").hidden = !split; move($("#g-edited"), mx - 10 - 54, 46, 48); move($("#g-others"), mx + 16, 46, 48);
  const height = hy + BOX + 2, svg = $<SVGSVGElement>("#edges"); $("#graph").style.height = `${height}px`; svg.setAttribute("viewBox", `0 0 ${U} ${height}`); svg.style.height = `${height}px`;
  // Orange: what the gesture computes. Everything else is computed from that, or not at all.
  const out: { p: P[]; hot: boolean; tint?: boolean }[] = [];
  for (const m of methods) {
    if (!m.port) continue; const hot = m.reads.includes(m.id), x = bx(m.view!, m.port), up = { x, y: vy - 1 }, box = { x, y: cy + BOX + 1 };
    out.push({ p: hot ? [up, box] : [box, up], hot, tint: m.port === "colour" });
  }
  for (const e of edgesOf(s, methods)) {
    const r = routes.get(e.id); if (!r) continue; const pts = r.map((q) => ({ x: q.x, y: q.y + TOP })); pts[0]!.y += 1; pts[pts.length - 1]!.y -= 1;
    out.push({ p: e.out ? pts.reverse() : pts, hot: e.out, tint: e.method.port === "colour" });
  }
  if (hand) out.push({ p: [{ x: edge, y: hy - 1 }, { x: edge, y: vy + vh + 1 }], hot: true });
  const left = { x: mx - 25 - 1, y: 17 }, right = { x: mx - 25 - 17, y: 17 }, top = (dx: number) => ({ x: mx + dx, y: 31 }), low = (dx: number) => ({ x: mx + dx, y: TOP - 1 });
  if (hold) { const x = mx - 25 - 18 - 62; out.push({ p: [{ x: x - 17, y: 17 }, { x: x - 1, y: 17 }], hot: false }, { p: [right, left], hot: false }, { p: split ? [top(9), low(9)] : [top(0), low(0)], hot: split }); if (split) out.push({ p: [low(-9), top(-9)], hot: true }); }
  else out.push({ p: [low(0), top(0)], hot: false }, { p: [left, right], hot: false });
  svg.innerHTML = `<defs>${[["cold", "#a3a3aa"], ["hot", "#ff7a59"]].map(([id, c]) => `<marker id="${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1L9 5L1 9Z" style="fill:${c};stroke:none"/></marker>`).join("")}</defs>${out.sort((a, b) => +a.hot - +b.hot).map((l) => `<path d="${path(l.p)}" class="${l.hot ? "used" : ""} ${l.tint ? "tint" : ""}" marker-end="url(#${l.hot ? "hot" : "cold"})"/>`).join("")}<path id="hang" class="used"/>`;
};

const miniatures = (s: Scene) => {
  const p = s.pixels, n = p.x.length, clip = (x: number) => (x < 0 ? 0 : x > 255 ? 255 : x);
  for (const q of KEYS) {
    const g = $<HTMLCanvasElement>(`#m-${q}`).getContext("2d")!, img = g.createImageData(W, H), d = img.data;
    for (let i = 0; i < n; i++) {
      const x = Math.round(p.x[i]!), y = Math.round(p.y[i]!); if (x < 0 || y < 0 || x >= W || y >= H) continue; const k = 4 * (y * W + x); d[k + 3] = 255;
      if (q === "x" || q === "y") d[k] = d[k + 1] = d[k + 2] = 30 + 210 * (q === "x" ? (i % W) / W : Math.floor(i / W) / H);
      else if (q === "hue") { const h = (((p.hue[i]! % 360) + 360) % 360) / 60, f = (m: number) => { const c = (m + h) % 6; return 225 - 170 * Math.max(0, Math.min(c, 4 - c, 1)); }; d[k] = f(5); d[k + 1] = f(3); d[k + 2] = f(1); }
      else d[k] = d[k + 1] = d[k + 2] = clip(q === "bright" ? p.bright[i]! : p.sat[i]!);
    }
    g.putImageData(img, 0, 0);
  }
  [0, 1, 2].forEach((i) => { const from = $<HTMLCanvasElement>(`#c${i}`), to = $<HTMLCanvasElement>(`#m-v${i}`); if (to.width !== from.width) { to.width = from.width; to.height = from.height; } to.getContext("2d")!.drawImage(from, 0, 0); });
};

const the = (v: View, i: number) => { const n = viewName(v, i); return n.startsWith("view") ? n : `the ${n}`; };
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const labels = (s: Scene) => {
  const w = s.wiring, methods = shown(s), hot = methods.filter((m) => m.port && m.reads.includes(m.id)), written = KEYS.filter((k) => hot.some((m) => m.writes.some((v) => key(v) === k)));
  for (const k of KEYS) { const el = $(`#d-${k}`); el.classList.toggle("can", !!w); el.classList.toggle("used", !w && written.includes(k)); el.tabIndex = w ? 0 : -1; }
  s.views.forEach((v, i) => { $(`#d-v${i} b`).textContent = viewName(v, i); $(`#d-v${i}`).classList.toggle("used", s.gesture?.view === i);
    (["across", "up"] as const).forEach((a) => { const el = $(`#l${i}-${a}`), n = a === "across" ? "x" : "y", on = w?.view === i && w.axis === a, what = v[a] === "stack" ? "count" : AXES[v[a] as Key].name;
      el.textContent = v[a] === "stack" ? "count" : n; el.classList.toggle("on", !!on); el.setAttribute("aria-pressed", String(!!on)); el.setAttribute("aria-label", `${n} axis of the ${viewName(v, i)}: ${what}. Change`); el.title = `${n} axis: ${what}`; }); });
  $("#d-count").hidden = w?.axis !== "up"; $("#g-average").innerHTML = `average<br>${s.average.toFixed(1)}`;
  const split = methods.some((m) => m.writes.includes("bright.others")), g = s.gesture, many = g && s.views[g.view]!.up === "stack" && !g.paints;
  $("#say").textContent = w ? `Select the variable for the ${w.axis === "across" ? "x" : "y"} axis of ${the(s.views[w.view]!, w.view)}.`
    : !g ? `Without a gesture, every view is computed from the five properties of the pixels.${s.held ? " The average is held, so the brightness is computed to match it." : ""}`
    : `${g.paints ? "Painting" : "Moving pixels"} in ${the(s.views[g.view]!, g.view)} reverses the orange arrows: ${list(written.map((k) => AXES[k].name))} ${written.length > 1 ? "are" : "is"} computed from the view. The other views are then computed as usual.${many ? " The count has no method in that direction, so vertical movement has no effect." : ""}${split ? " The average is held, so the brightness of the other pixels is computed from it." : ""}`;
};

export const diagram = (s: Scene) => {
  latest = s; labels(s); miniatures(s);
  const U = Math.min(560, $("#graph").parentElement!.clientWidth); if (U < 100) return; $("#graph").style.width = `${U}px`;
  const edges = edgesOf(s, shown(s)), next = JSON.stringify([U, edges.map((e) => e.id), typeof ELK !== "undefined"]);
  if (next === shape) return arrange(s, U);
  shape = next; void route(edges, U).then(() => { if (shape === next && latest) arrange(latest, U); });
};

/** A label is dragged onto a box, or selected first and the box second. */
export const interact = (now: () => Wiring | null, set: (w: Wiring | null) => void, connect: (w: Wiring, to: Axis) => void) => {
  const root = $("#graph"); let drag: { w: Wiring; x: number; y: number; far: boolean } | null = null;
  const drop = (w: Wiring, box: string | null) => { const to = box && target(w.axis, box); if (to) connect(w, to); else set(null); };
  const boxAt = (e: PointerEvent) => document.elementsFromPoint(e.clientX, e.clientY).map((n) => (n as HTMLElement).closest<HTMLElement>("[data-box]")?.dataset.box).find(Boolean) ?? null;
  root.addEventListener("pointerdown", (e) => {
    const l = (e.target as Element).closest<HTMLElement>("[data-axis]"); if (!l || e.button) return;
    root.setPointerCapture(e.pointerId); drag = { w: { view: +l.dataset.view!, axis: l.dataset.axis as AxisName }, x: e.clientX, y: e.clientY, far: false };
  });
  root.addEventListener("pointermove", (e) => {
    if (!drag) return; if (!drag.far && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    if (!drag.far) { drag.far = true; set(drag.w); }
    const r = root.getBoundingClientRect(), l = $(`#l${drag.w.view}-${drag.w.axis}`).getBoundingClientRect();
    $("#hang")?.setAttribute("d", `M${l.left + l.width / 2 - r.left} ${l.top - r.top}L${e.clientX - r.left} ${e.clientY - r.top}`);
  });
  root.addEventListener("pointerup", (e) => {
    const d = drag; drag = null; $("#hang")?.removeAttribute("d");
    if (d) { const w = now(); if (d.far) drop(d.w, boxAt(e)); else set(w?.view === d.w.view && w.axis === d.w.axis ? null : d.w); return; }
    const w = now(); if (w) drop(w, boxAt(e));
  });
  root.addEventListener("pointercancel", () => { drag = null; $("#hang")?.removeAttribute("d"); set(null); });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return set(null); if (e.key !== "Enter" && e.key !== " ") return; const t = e.target as HTMLElement, w = now();
    if (t.dataset.axis) { e.preventDefault(); set({ view: +t.dataset.view!, axis: t.dataset.axis as AxisName }); } else if (t.dataset.box && w) { e.preventDefault(); drop(w, t.dataset.box); }
  });
};
