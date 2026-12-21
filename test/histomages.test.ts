import { describe, expect, it } from 'vitest';
import { AXES, meaning, N, place, shift, W } from '../examples/histomages/app';
import type { Key, Pixels, View } from '../examples/histomages/app';
import { meanOf } from '../examples/histomages/field';
import { createImage, KEYS } from '../examples/histomages/image';
import { invalid, methodGraph } from '../examples/histomages/method-graph';
import { createSelection, take } from '../examples/histomages/tools';
import type { Input, Point, Tool } from '../examples/histomages/tools';
import { createMachine } from '../src/machine';
import { createRouter } from '../src/routing';
import { from } from '../src/signal';

let seed = 5;
const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
const field = (f: (i: number) => number): Float64Array => Float64Array.from({ length: N }, (_, i) => f(i));
const pixels: Pixels = {
  x: field((i) => i % W),
  y: field((i) => Math.floor(i / W)),
  hue: field(() => random() * 360),
  sat: field(() => random() * 255),
  bright: field(() => 20 + random() * 200),
};
const some = Uint8Array.from({ length: N }, (_, i) => (i % 3 === 0 ? 1 : 0));
const views: Readonly<Record<string, View>> = {
  image: { id: 'v0', across: 'x', up: 'y', w: 128, h: 96 },
  bright: { id: 'v1', across: 'bright', up: 'stack', w: 168, h: 72 },
  scatter: { id: 'v2', across: 'sat', up: 'hue', w: 168, h: 72 },
};

const bench = (tool: Tool) => {
  const m = createMachine();
  const router = createRouter(m);
  const image = createImage(m, router, pixels);
  const selection = createSelection(m, router, some);
  const inputs = m.pushChannel<Input>('pointer');
  const hand = take(m, tool, () => from(m, inputs), [...image.targets, selection.target]);
  const press = (view: View, at: Point): void =>
    inputs.push({
      kind: 'press', at, index: 0, view, placed: place(view, image.pixels()), pixels: image.pixels(), chosen: selection.chosen(),
      brush: { radius: 0.08, wish: (p, who) => shift(p, who, { bright: 45 }) },
    });
  const to = (at: Point): void => inputs.push({ kind: 'move', at });
  const release = (): void => inputs.push({ kind: 'release' });
  return { image, selection, hand, press, to, release };
};
const centre = { x: 0.5, y: 0.5 };
const worst = (a: Float64Array, f: (i: number) => number): number => a.reduce((most, v, i) => Math.max(most, Math.abs(v - f(i))), 0);

describe('Histomages (Chevalier, Dragicevic and Hurter 2012) on constraints', () => {
  it('an edit on screen is the same as an edit of the data, in every view', () => {
    for (const view of Object.values(views)) {
      const { image, press, to } = bench('move');
      press(view, centre);
      to({ x: 0.55, y: 0.46 });
      const by = meaning(view, 0.05, -0.04);
      for (const key of KEYS) expect(worst(image.pixels()[key], (i) => pixels[key][i] + (some[i] ? (by[key] ?? 0) : 0))).toBeLessThan(1e-9);
    }
  });

  it('properties the gesture does not reach are the same arrays, not copies', () => {
    const { image, press, to } = bench('move');
    const before = image.pixels();
    press(views.image, centre);
    to({ x: 0.6, y: 0.5 });
    expect(KEYS.filter((key) => image.pixels()[key] !== before[key])).toEqual(['x', 'y']);
  });

  it('a held average does not move, and the other pixels give way by one amount', () => {
    const { image, press, to } = bench('move');
    image.hold(true);
    const mean = image.average();
    press(views.bright, centre);
    to({ x: 0.55, y: 0.5 });
    const after = image.pixels().bright;
    expect(Math.abs(meanOf(after) - mean)).toBeLessThan(1e-3);
    const others = [...after].flatMap((v, i) => (some[i] || v <= 0.01 ? [] : [v - pixels.bright[i]]));
    expect(Math.max(...others) - Math.min(...others)).toBeLessThan(1e-3);
    expect(others[0]).toBeLessThan(0);
  });

  it('without a hold the average follows, and a hand that goes back restores the image', () => {
    const { image, press, to } = bench('move');
    const mean = image.average();
    press(views.bright, centre);
    to({ x: 0.6, y: 0.5 });
    expect(image.average()).toBeGreaterThan(mean + 1);
    expect(Math.abs(image.average() - meanOf(image.pixels().bright))).toBeLessThan(1e-3);
    to(centre);
    expect(worst(image.pixels().bright, (i) => pixels.bright[i])).toBeLessThan(1e-9);
  });

  it('dropping the tool in the middle of a gesture frees the image', () => {
    const { image, hand, press, to } = bench('move');
    press(views.bright, centre);
    expect(image.holder()).toBe('hand');
    hand.drop();
    expect(image.holder()).toBeUndefined();
    const kept = image.pixels();
    to({ x: 0.9, y: 0.5 });
    expect(image.pixels()).toBe(kept);
  });

  it('Paint reaches the colours through any view, and Select writes the selection', () => {
    const painting = bench('paint');
    painting.press(views.image, centre);
    painting.to({ x: 0.7, y: 0.5 });
    const painted = [...painting.image.pixels().bright].flatMap((v, i) => (Math.abs(v - pixels.bright[i] - 45) < 1e-9 ? [i] : []));
    expect(painted.length).toBeGreaterThan(300);
    expect(painted).toContain(48 * W + 76); // on the path, between the two points reported
    const choosing = bench('select');
    choosing.press(views.image, { x: 0, y: 0 });
    choosing.to({ x: 0.5, y: 1 });
    choosing.release();
    expect(choosing.selection.chosen()?.reduce((a, b) => a + b, 0)).toBe(N / 2);
  });

  it('showing another image under a held average takes its average', () => {
    const { image } = bench('move');
    image.hold(true);
    image.show({ ...pixels, bright: pixels.bright.map((v) => v / 2) });
    expect([image.held(), image.refused()]).toEqual([true, undefined]);
    expect(image.average()).toBeCloseTo(meanOf(pixels.bright) / 2, 3);
  });

  it('a long session never jams', () => {
    const { image, press, to, release } = bench('move');
    image.hold(true);
    const mean = image.average();
    for (let i = 0; i < 40; i++) {
      press(i % 3 ? views.bright : views.image, centre);
      to({ x: random(), y: random() });
      expect(image.refused()).toBeUndefined();
      expect(Math.abs(meanOf(image.pixels().bright) - mean)).toBeLessThan(1e-2);
      release();
    }
  });

  it('follows the hand at the rate of the screen', () => {
    for (const held of [false, true]) {
      const { image, press, to } = bench('move');
      image.hold(held);
      press(views.bright, centre);
      to({ x: 0.52, y: 0.5 });
      const began = performance.now();
      for (let i = 0; i < 20; i++) to({ x: 0.5 + i / 400, y: 0.5 });
      console.log(`${N} pixels, average ${held ? 'held' : 'free'}: ${((performance.now() - began) / 20).toFixed(1)} ms per move`);
    }
  });
});

describe('the method graph drawn under the views', () => {
  it('is valid for every wiring and gesture', () => {
    const axes = Object.keys(AXES) as readonly Key[];
    for (const across of axes)
      for (const up of [...axes, 'stack'] as const) {
        if (across === up) continue;
        const drawn = [{ ...views.image, across, up }, views.bright];
        for (const held of [false, true])
          for (const gesture of [null, { view: 0, paints: null }, { view: 1, paints: null }, { view: 0, paints: ['hue', 'sat'] as Key[] }])
            expect(invalid(methodGraph(drawn, gesture, held))).toBeNull();
      }
  });
});
