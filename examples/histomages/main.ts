/** The page. What it shows is read from three places, which never overlap: the image, the instrument in hand, and `ui`. */
import { createMachine, createRouter, from } from "../../src/index";
import { N, W, H, AXES, place, meaning, shift, fromRGB, toRGB, type View, type Pixels, type Key, type Axis, type Wish } from "./app";
import { diagram, interact, skeleton, viewName, type Wiring, type AxisName } from "./diagram";
import { createImage, KEYS } from "./image";
import { createSelection, take, type Chosen, type Gesture, type Input, type Placed, type Point, type Tool } from "./tools";

/** What belongs to the page alone. */
type Ui = { views: View[]; tool: Tool; paint: string; size: number; wiring: Wiring | null; undo: Pixels[]; redo: Pixels[]; error: string;
  /** The diagram: the view being edited, if any, and whether colours are drawn. */
  show: { edit: number | null; colour: boolean } };
type State = Ui & { pixels: Pixels; held: boolean; average: number; chosen: Chosen; gesture: Gesture | null; behind: number; refused: string | undefined };
const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector(q) as unknown as T;
const PAINTS: Record<string, { name: string; wish: (p: Pixels, who: Uint8Array) => Wish; css: string }> = Object.fromEntries([
  ...([["red", 4], ["yellow", 46], ["green", 140], ["blue", 212], ["violet", 285]] as const).map(([name, hue]) => [name, {
    name, css: `hsl(${hue} 80% 55%)`, wish: (p: Pixels, who: Uint8Array) => ({ hue: p.hue.map((_, i) => (who[i] ? hue : NaN)), sat: p.sat.map((_, i) => (who[i] ? 200 : NaN)) }) }] as const),
  ["lighten", { name: "lighten", css: "#fff", wish: (p: Pixels, w: Uint8Array) => shift(p, w, { bright: 45 }) }],
  ["darken", { name: "darken", css: "#000", wish: (p: Pixels, w: Uint8Array) => shift(p, w, { bright: -45 }) }],
]);

const scene = (): { pixels: Pixels; sky: Uint8Array } => {
  const c = document.createElement("canvas"); c.width = W * 4; c.height = H * 4;
  const g = c.getContext("2d")!; g.scale(4, 4);
  const grad = (y0: number, y1: number, ...cs: string[]) => { const q = g.createLinearGradient(0, y0, 0, y1); cs.forEach((k, i) => q.addColorStop(i / (cs.length - 1), k)); return q; };
  g.fillStyle = grad(0, 54, "#2b5f8f", "#7fa6b8", "#f2b27a", "#f7d9a0"); g.fillRect(0, 0, W, 54);
  g.fillStyle = "#fff3cf"; g.beginPath(); g.arc(88, 41, 7, 0, 7); g.fill();
  const before = shrink(c, c.width, c.height);
  g.fillStyle = "#6b7f9c"; g.beginPath(); g.moveTo(0, 54); g.lineTo(0, 40); g.quadraticCurveTo(16, 24, 34, 39); g.quadraticCurveTo(48, 30, 66, 54); g.fill();
  g.fillStyle = "#3d5570"; g.beginPath(); g.moveTo(70, 54); g.quadraticCurveTo(100, 40, 128, 34); g.lineTo(128, 54); g.fill();
  g.fillStyle = grad(54, 96, "#d99a6b", "#4d7f93", "#173a52"); g.fillRect(0, 54, W, 42);
  g.fillStyle = "#ffe1ae"; for (let i = 0; i < 15; i++) g.fillRect(88 - (3 + i * 0.8) + (i % 3) * 2, 56 + i * 2.3, 6 + i * 1.5, 0.9);
  g.fillStyle = "rgba(10,30,45,.35)"; g.beginPath(); g.ellipse(45, 79, 18, 3, 0, 0, 7); g.fill();
  g.fillStyle = "#b8292f"; g.beginPath(); g.moveTo(28, 70); g.lineTo(63, 70); g.quadraticCurveTo(58, 79, 50, 79); g.lineTo(36, 79); g.closePath(); g.fill();
  g.fillStyle = "#e9e4d6"; g.beginPath(); g.moveTo(45, 32); g.quadraticCurveTo(64, 54, 62, 67); g.lineTo(45, 67); g.fill();
  g.fillStyle = "#cfc6b0"; g.beginPath(); g.moveTo(43, 38); g.lineTo(43, 67); g.lineTo(29, 67); g.fill();
  g.fillStyle = "#4a2d1c"; g.fillRect(43.2, 30, 1.6, 40);
  const clean = shrink(c, c.width, c.height);
  // The sky is whatever nothing was painted over. Grain makes it behave like a photo.
  const sky = Uint8Array.from(clean.y, (y, i) => (y < 53 && Math.abs(clean.bright[i]! - before.bright[i]!) + Math.abs(clean.sat[i]! - before.sat[i]!) < 1 ? 1 : 0));
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, grain = (k: number) => (rnd() + rnd() + rnd() - 1.5) * k;
  const wave = (i: number) => (clean.y[i]! > 54 ? 14 * Math.sin(clean.y[i]! * 1.9 + Math.sin(clean.x[i]! / 9) * 2) : 5 * Math.sin(clean.x[i]! / 13 + clean.y[i]! / 5));
  return { sky, pixels: { ...clean, bright: clean.bright.map((v, i) => Math.min(250, Math.max(6, v * 0.9 + wave(i) + grain(22)))), sat: clean.sat.map((v) => Math.min(250, Math.max(4, v + grain(26)))), hue: clean.hue.map((v) => v + grain(8)) } };
};
const shrink = (src: CanvasImageSource, w: number, h: number): Pixels => {
  const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d", { willReadFrequently: true })!;
  const k = Math.max(W / w, H / h); g.imageSmoothingQuality = "high"; g.drawImage(src, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
  return fromRGB(g.getImageData(0, 0, W, H).data);
};

const START_VIEWS: View[] = [
  { id: "v0", across: "x", up: "y", w: W, h: H },
  { id: "v1", across: "bright", up: "stack", w: 168, h: 72 },
  { id: "v2", across: "sat", up: "stack", w: 168, h: 72 },
];
const first = scene();
// Opens with the sky already selected. A photo of your own opens with nothing selected.
let original: { pixels: Pixels; sky: Chosen } = first;
const START: Ui = { views: START_VIEWS, tool: "move", paint: "red", size: 8, wiring: null, undo: [], redo: [], error: "", show: { edit: null, colour: false } };

const m = createMachine(), router = createRouter(m), inputs = m.pushChannel<Input>("pointer");
const image = createImage(m, router, original.pixels), selection = createSelection(m, router, original.sky);
let ui = START;
/** The instrument in hand. Changing tools drops it, even in the middle of a gesture, and what it held is free. */
const pick = (tool: Tool) => take(m, tool, () => from(m, inputs), [...image.targets, selection.target]);
let hand = pick(ui.tool);
const read = (): State => ({ ...ui, pixels: image.pixels(), held: image.held(), average: image.average(), chosen: selection.chosen(), gesture: hand.attrs(), behind: image.gap(), refused: image.refused() });

let state = read(), queued = false;
const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; state = read(); draw(); }); } };
const update = (f: (s: Ui) => Ui) => { const before = ui.tool; ui = f(ui); if (ui.tool !== before) { hand.drop(); hand = pick(ui.tool); } redraw(); };

// ------------------------------------------------------------- page skeleton
/** Two axes of one view cannot show the same property, since a gesture would compute it twice. The other axis then takes the old one. */
const connect = (s: Ui, view: number, axis: AxisName, to: Axis): Ui => ({ ...s, wiring: null, views: s.views.map((v, j) => {
  if (j !== view) return v; const other = axis === "across" ? "up" : "across", next = { ...v, [axis]: to } as View;
  return v[other] !== to || to === "stack" ? next : ({ ...next, [other]: v[axis] === "stack" ? (to === "bright" ? "sat" : "bright") : v[axis] } as View);
}) });
const ACROSS: Key[] = KEYS, UP: Axis[] = ["stack", ...KEYS];
const axisName = (a: Axis) => (a === "stack" ? "count" : AXES[a].name);
$("#views").innerHTML = START_VIEWS.map((v, i) => `<section class="view${i ? "" : " photo"}"><div class="axes">
  <label>x axis <select id="a${i}">${ACROSS.map((k) => `<option value="${k}">${axisName(k)}</option>`).join("")}</select></label>
  <label>y axis <select id="u${i}">${UP.map((k) => `<option value="${k}">${axisName(k)}</option>`).join("")}</select></label></div>
  <div class="stage"><canvas id="c${i}" width="${v.w}" height="${v.h}" tabindex="0" role="img" aria-label="View ${i + 1}. Arrow keys move the selected pixels."></canvas><canvas id="o${i}" class="over"></canvas></div></section>`).join("");
$("#paints").innerHTML = Object.entries(PAINTS).map(([k, p]) => `<button id="p-${k}" class="swatch" data-paint="${k}" aria-label="${p.name}" title="${p.name}" style="--c:${p.css}"></button>`).join("");

// ------------------------------------------------------------- drawing, all of it derived from the state
const cache: { key: unknown[]; placed: Placed }[] = [];
const placedOf = (i: number): Placed => {
  const v = state.views[i]!, p = state.pixels, key = [v, p[v.across], v.up === "stack" ? 0 : p[v.up]];
  if (!cache[i] || cache[i]!.key.some((k, j) => k !== key[j])) cache[i] = { key, placed: place(v, p) };
  return cache[i]!.placed;
};
const rgb = new Uint8ClampedArray(4 * N);
/** Where the pointer would be if it had stayed with the pixels. Null: it did. */
const reached = (s: State, g: Gesture): Point | null => {
  const one = g.who.indexOf(1); if (s.tool !== "move" || one < 0 || !(s.behind > 0.5)) return null;
  const moved = (k: Key) => (s.pixels[k][one]! - g.pixels[k][one]!) / (AXES[k].hi - AXES[k].lo), { across, up } = g.view;
  return { x: g.from.x + moved(across), y: up === "stack" ? g.at.y : g.from.y + moved(up) * (AXES[up].down ? 1 : -1) };
};
const drawView = (i: number) => {
  const v = state.views[i]!, { px, py, size } = placedOf(i), g = $<HTMLCanvasElement>(`#c${i}`).getContext("2d")!;
  const img = g.createImageData(v.w, v.h), d = img.data, dim = state.chosen && !state.gesture && state.tool !== "paint";
  for (let k = 0; k < d.length; k += 4) { d[k] = 34; d[k + 1] = 34; d[k + 2] = 36; d[k + 3] = 255; }
  // Black and white limits, so dots pushed past them stay visible.
  const a = AXES[v.across];
  if (a.lo === -40) for (const lim of [0, 255]) { const c = Math.floor(((lim - a.lo) / (a.hi - a.lo)) * v.w); for (let y = 0; y < v.h; y++) { const k = 4 * (y * v.w + c); d[k] = d[k + 1] = d[k + 2] = 74; } }
  for (let j = 0; j < N; j++) {
    const c = Math.floor(px[j]! * v.w); if (c < 0 || c >= v.w) continue;
    const top = size ? Math.floor((py[j]! - size / 2) * v.h + 1e-6) : Math.floor(py[j]! * v.h), end = size ? Math.max(top + 1, Math.floor((py[j]! + size / 2) * v.h + 1e-6)) : top + 1;
    const f = dim && !state.chosen![j] ? 0.34 : 1;
    for (let r = Math.max(0, top); r < end && r < v.h; r++) { const k = 4 * (r * v.w + c); d[k] = rgb[4 * j]! * f + 34 * (1 - f); d[k + 1] = rgb[4 * j + 1]! * f + 34 * (1 - f); d[k + 2] = rgb[4 * j + 2]! * f + 36 * (1 - f); }
  }
  g.putImageData(img, 0, 0);
  const o = $<HTMLCanvasElement>(`#o${i}`), w = o.clientWidth, h = o.clientHeight, r = devicePixelRatio || 1;
  if (o.width !== Math.round(w * r) || o.height !== Math.round(h * r)) { o.width = Math.round(w * r); o.height = Math.round(h * r); }
  const q = o.getContext("2d")!; q.setTransform(r, 0, 0, r, 0, 0); q.clearRect(0, 0, w, h);
  const t = state.gesture; if (!t || t.index !== i) return;
  q.strokeStyle = "#ff7a59"; q.lineWidth = 2;
  if (state.tool === "select") { q.setLineDash([5, 4]); q.strokeRect(t.from.x * w, t.from.y * h, (t.at.x - t.from.x) * w, (t.at.y - t.from.y) * h); }
  else if (state.tool === "paint") { q.beginPath(); q.arc(t.at.x * w, t.at.y * h, t.brush.radius * w, 0, 7); q.stroke(); }
  else {
    const stop = reached(state, t), e = stop ?? t.at; q.beginPath(); q.moveTo(t.from.x * w, t.from.y * h); q.lineTo(e.x * w, e.y * h); q.stroke();
    if (stop) { q.setLineDash([4, 5]); q.beginPath(); q.moveTo(e.x * w, e.y * h); q.lineTo(t.at.x * w, t.at.y * h); q.stroke(); q.setLineDash([]); }
    q.beginPath(); q.arc(t.at.x * w, t.at.y * h, 7, 0, 7); q.stroke();
  }
};
/** The properties that the current paint changes. */
const painted = Object.fromEntries(Object.entries(PAINTS).map(([k, p]) => [k, Object.keys(p.wish(first.pixels, new Uint8Array(N))) as Key[]]));
const drawGraph = () => {
  const { edit, colour } = state.show;
  diagram({ views: state.views, pixels: state.pixels, gesture: edit === null ? null : { view: edit, paints: state.tool === "paint" ? painted[state.paint]! : null }, colour, wiring: state.wiring, held: state.held, average: state.average });
  const menu = $<HTMLSelectElement>("#edit"); state.views.forEach((v, i) => { menu.options[i + 1]!.textContent = viewName(v, i); }); menu.value = edit === null ? "" : String(edit);
  $<HTMLInputElement>("#s-colour").checked = colour;
};
const draw = () => {
  const p = state.pixels; for (let i = 0; i < N; i++) toRGB(p.hue[i]!, p.sat[i]!, p.bright[i]!, rgb, 4 * i);
  state.views.forEach((v, i) => { $<HTMLSelectElement>(`#a${i}`).value = v.across; $<HTMLSelectElement>(`#u${i}`).value = v.up; drawView(i); });
  drawGraph();
  document.querySelectorAll<HTMLElement>("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === state.tool)));
  document.querySelectorAll<HTMLElement>("[data-paint]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.paint === state.paint)));
  $("#paintbar").hidden = state.tool !== "paint"; $<HTMLInputElement>("#size").value = String(state.size);
  $<HTMLInputElement>("#hold").checked = state.held; $("#avg").textContent = state.average.toFixed(1);
  $<HTMLButtonElement>("#undo").disabled = !state.undo.length; $<HTMLButtonElement>("#redo").disabled = !state.redo.length; $<HTMLButtonElement>("#clear").disabled = !state.chosen;
  $("#note").textContent = message(state);
};

// ------------------------------------------------------------- gestures
const size = (v: number) => Math.abs(Math.round(v)).toLocaleString("en");
const tell = (by: Partial<Record<Key, number>>) =>
  (Object.entries(by) as [Key, number][]).filter(([, d]) => Math.abs(d) >= 0.5).map(([k, d]) => `${AXES[k].name} ${d < 0 ? "−" : "+"}${size(d)}`).join(", ");
const count = (n: number) => n.toLocaleString("en");
const message = (s: State): string => {
  const g = s.gesture; if (s.error) return s.error;
  if (s.tool === "select") return "Draw a rectangle in any view to select pixels.";
  if (s.tool === "paint") return g?.count ? `${count(g.count)} pixels are being ${s.paint === "lighten" ? "lightened" : s.paint === "darken" ? "darkened" : `painted ${s.paint}`}.` : "Drag in any view to paint pixels.";
  if (!g) { const n = s.chosen?.reduce((a, b) => a + b, 0) ?? 0; return n ? `${count(n)} pixels are selected. Drag them in any view.` : "No pixels are selected. Dragging moves the pixels near the pointer."; }
  if (!g.count) return "There are no pixels near the pointer.";
  if (s.refused) return "The engine found no solution for this gesture. This is a bug in the engine.";
  const dx = g.at.x - g.from.x, dy = g.at.y - g.from.y, by = tell(meaning(g.view, dx, dy));
  if (g.view.up === "stack" && Math.abs(dy) > 0.12 && Math.abs(dy) * g.view.h > Math.abs(dx) * g.view.w) return "Vertical movement has no effect in this view, because the y axis only shows a count.";
  if (reached(s, g)) return `The selection cannot move further, because the average brightness is held. It is ${size(s.behind)} units behind the pointer.`;
  return `${count(g.count)} pixels are being moved${by && `: ${by}`}.`;
};
const send = (input: Input) => { inputs.push(input); redraw(); };
const begin = (index: number, at: Point) => {
  update((s) => ({ ...s, error: "", wiring: null, show: s.tool === "select" ? s.show : { ...s.show, edit: index } })); state = read();
  send({ kind: "press", at, index, view: ui.views[index]!, placed: placedOf(index), pixels: state.pixels, chosen: state.chosen, brush: { radius: ui.size / 100, wish: PAINTS[ui.paint]!.wish } });
  send({ kind: "move", at });
};
const finish = () => {
  const g = hand.attrs(); if (!g) return; send({ kind: "release" });
  if (ui.tool === "select") return update((s) => ({ ...s, tool: selection.chosen() ? "move" : "select" }));
  if (g.changed.length && KEYS.some((k) => image.pixels()[k] !== g.pixels[k])) update((s) => ({ ...s, undo: [...s.undo.slice(-29), g.pixels], redo: [] }));
};
START_VIEWS.forEach((_, i) => {
  const c = $<HTMLCanvasElement>(`#c${i}`);
  const at = (e: PointerEvent): Point => { const r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  c.addEventListener("pointerdown", (e) => { if (e.button || hand.attrs()) return; c.setPointerCapture(e.pointerId); e.preventDefault(); c.focus({ preventScroll: true }); begin(i, at(e)); });
  let next: Point | null = null;
  // At most one move per frame: the last one.
  const moved = () => { if (next && hand.attrs()?.index === i) send({ kind: "move", at: next }); next = null; };
  c.addEventListener("pointermove", (e) => { if (hand.attrs()?.index !== i) return; if (!next) requestAnimationFrame(moved); next = at(e); });
  for (const end of ["pointerup", "pointercancel"]) c.addEventListener(end, () => { moved(); finish(); });
  c.addEventListener("keydown", (e) => {
    const d = ({ ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] } as Record<string, number[]>)[e.key];
    if (!d || !selection.chosen() || hand.attrs()) return; e.preventDefault(); update((s) => ({ ...s, tool: "move" })); begin(i, { x: 0.5, y: 0.5 }); send({ kind: "move", at: { x: 0.5 + d[0]!, y: 0.5 + d[1]! } }); finish();
  });
  $(`#a${i}`).addEventListener("change", (e) => { const to = (e.target as HTMLSelectElement).value as Key; update((s) => connect(s, i, "across", to)); });
  $(`#u${i}`).addEventListener("change", (e) => { const to = (e.target as HTMLSelectElement).value as Axis; update((s) => connect(s, i, "up", to)); });
});
$("#graph").innerHTML = skeleton();
interact(() => ui.wiring, (wiring) => update((s) => ({ ...s, wiring })), (w, to) => update((s) => connect(s, w.view, w.axis, to)));
$("#edit").addEventListener("change", (e) => { const v = (e.target as HTMLSelectElement).value; update((s) => ({ ...s, show: { ...s.show, edit: v === "" ? null : +v } })); });
$("#s-colour").addEventListener("change", (e) => update((s) => ({ ...s, show: { ...s.show, colour: (e.target as HTMLInputElement).checked } })));
$("#elk").addEventListener("load", redraw);
document.querySelectorAll<HTMLElement>("[data-tool]").forEach((b) => b.addEventListener("click", () => update((s) => ({ ...s, tool: b.dataset.tool as Tool, error: "" }))));
document.querySelectorAll<HTMLElement>("[data-paint]").forEach((b) => b.addEventListener("click", () => update((s) => ({ ...s, paint: b.dataset.paint! }))));
$("#size").addEventListener("input", (e) => update((s) => ({ ...s, size: +(e.target as HTMLInputElement).value })));
$("#hold").addEventListener("change", (e) => { image.hold((e.target as HTMLInputElement).checked); redraw(); });
const back = (from: "undo" | "redo", into: "undo" | "redo") => { const to = ui[from].at(-1), now = image.pixels(); if (!to) return; image.show(to); update((s) => ({ ...s, [from]: s[from].slice(0, -1), [into]: [...s[into], now] })); };
$("#undo").addEventListener("click", () => back("undo", "redo"));
$("#redo").addEventListener("click", () => back("redo", "undo"));
$("#clear").addEventListener("click", () => { selection.set(null); redraw(); });
const restart = (tool: Tool) => { image.hold(false); image.show(original.pixels); selection.set(original.sky); update((s) => ({ ...START, tool, show: s.show })); };
$("#reset").addEventListener("click", () => restart("move"));
$("#file").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement, f = input.files?.[0]; if (!f) return;
  try { const b = await createImageBitmap(f); original = { pixels: shrink(b, b.width, b.height), sky: null }; restart("select"); }
  catch { update((s) => ({ ...s, error: "This file could not be read as an image. JPEG and PNG files are supported." })); }
  input.value = "";
});
new ResizeObserver(redraw).observe($("#views"));
draw();
