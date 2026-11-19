import { describe, expect, it } from 'vitest';
import { clamp, linearChart } from '../src/chart';
import { clampEndo, compose, displace, displacementGrip, displacementInstrument } from '../src/displacement';
import type { Displacement, DisplacementFeed, DisplacementInput, Endo, EndoInstrument } from '../src/displacement';
import { createMachine } from '../src/machine';
import { createRouter } from '../src/routing';
import { from } from '../src/signal';
import { heldSubstrate, pickUp } from '../src/substrate';
import { endoType, scalarType } from '../src/type';

/** 10 values per pixel, pixel 0 at value 0: the chart of the sandbox's tests. */
const chart = linearChart([0, 1000], [0, 100]);

describe('an endo instrument, used directly', () => {
  /** Its state counts its inputs and its endo adds the input to the target: the sandbox's contract test. */
  const counter: EndoInstrument<number, number, number> = {
    attrs: 0,
    transfer: (input, attrs) => [attrs + 1, (s) => s + input],
  };

  it('threads the state from one input to the next, and leaves the definition unchanged', () => {
    const [once, add2] = counter.transfer(2, counter.attrs);
    const [twice, add5] = counter.transfer(5, once);

    expect([counter.attrs, once, twice]).toEqual([0, 1, 2]);
    expect([add2(10), add5(10)]).toEqual([12, 15]);
  });
});

describe('compose and clampEndo', () => {
  const double: Endo<number> = (s) => s * 2;
  const inc: Endo<number> = (s) => s + 1;

  it('applies the endos from left to right, and is the identity for none', () => {
    expect(compose([double, inc])(3)).toBe(7);
    expect(compose([inc, double])(3)).toBe(8);
    expect(compose<number>([])(3)).toBe(3);
  });

  it('keeps a value inside the bounds', () => {
    expect([-5, 3, 50].map(clampEndo(0, 10))).toEqual([0, 3, 10]);
  });
});

/** One displacement instrument in hand over a slider from 0 to 1000 that starts at 200. */
const inHand = <A>(definition: Displacement<A>) => {
  const m = createMachine();
  const slider = heldSubstrate(m, createRouter(m), 'slider', endoType(scalarType), 200, (value: number, f: Endo<number>) =>
    clamp(0, 1000, f(value)),
  );
  const inputs = m.pushChannel<DisplacementFeed>('inputs');
  const hand = pickUp(m, 'hand', displacementInstrument(definition), displacementGrip, from(m, inputs), [slider]);
  const feed = (to: string | null, ...sequence: DisplacementInput[]): void => {
    for (const input of sequence) inputs.push({ kind: 'feed', input, to });
  };
  return { slider, inputs, hand, feed };
};

const move = (x: number, y = 0): DisplacementInput => ({ kind: 'move', p: { x, y } });
const pressOn = (value: number): DisplacementInput => ({ kind: 'press', target: { chart, value } });
const PRESS_NOTHING: DisplacementInput = { kind: 'press', target: null };
const RELEASE: DisplacementInput = { kind: 'release' };

describe('displace run on a held target: the cases of the sandbox', () => {
  it('changes nothing before a press', () => {
    const { slider, feed } = inHand(displace);

    feed(null, move(30, 5), move(45, 5));

    expect(slider.current()).toBe(200);
  });

  it('after a press on a target, makes the value follow the pointer with the offset of the press', () => {
    // The value 200 is at pixel 20; the press is at pixel 25, 5 pixels past it.
    const { slider, hand, feed } = inHand(displace);

    feed(null, move(25));
    feed('slider', pressOn(200));
    expect(slider.current()).toBe(200);
    expect(slider.holder()).toBe('hand');

    feed('slider', move(35, 8));
    expect(slider.current()).toBe(300);
    expect(displace.gain(hand.attrs())).toBe(1);
  });

  it('changes nothing after the release, and frees the hold', () => {
    const { slider, feed } = inHand(displace);
    feed(null, move(25));
    feed('slider', pressOn(200), RELEASE);

    feed(null, move(60));

    expect(slider.current()).toBe(200);
    expect(slider.holder()).toBeUndefined();
  });

  it('holds nothing after a press with no target', () => {
    const { slider, hand, feed } = inHand(displace);

    feed(null, move(25), PRESS_NOTHING, move(60));

    expect(slider.current()).toBe(200);
    expect(hand.attrs().held).toBeNull();
    expect(slider.holder()).toBeUndefined();
  });

  it('picks under the pointer and has gain 1', () => {
    const { hand } = inHand(displace);

    expect(displace.pick(hand.attrs(), { x: 4, y: 9 })).toEqual({ x: 4, y: 9 });
    expect(displace.gain(hand.attrs())).toBe(1);
  });
});

describe('displacementInstrument', () => {
  it('converts the points of the state on a reframe, and produces no effect', () => {
    const { slider, inputs, hand, feed } = inHand(displace);
    feed(null, move(25, 7));

    inputs.push({ kind: 'reframe', f: (p) => ({ x: p.y, y: p.x }) });

    expect(hand.attrs().p).toEqual({ x: 7, y: 25 });
    expect(slider.current()).toBe(200);
  });

  it('gives the state after an input at once, when the push returns', () => {
    const { hand, feed } = inHand(displace);

    feed(null, move(41, 3));

    expect(hand.attrs().p).toEqual({ x: 41, y: 3 });
  });

  it('sends no command for an input whose endo is the identity', () => {
    const calls: number[] = [];
    const m = createMachine();
    const slider = heldSubstrate(m, createRouter(m), 'slider', endoType(scalarType), 200, (value: number, f: Endo<number>) => {
      calls.push(value);
      return f(value);
    });
    const inputs = m.pushChannel<DisplacementFeed>('inputs');
    pickUp(m, 'hand', displacementInstrument(displace), displacementGrip, from(m, inputs), [slider]);
    const feed = (input: DisplacementInput): void => inputs.push({ kind: 'feed', input, to: 'slider' });

    feed(move(25));
    feed(pressOn(200));
    feed({ kind: 'frame', dt: 16 });
    feed({ kind: 'modifier', shift: true });
    expect(calls).toEqual([]);

    feed(move(35));
    expect(calls).toEqual([200]);
  });
});
