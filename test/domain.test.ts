import { describe, expect, it } from 'vitest';
import { displace } from '../src/displacement';
import { atLeast, cyclic, interval, member, ratio, reals, whole } from '../src/domain';
import type { Domain } from '../src/domain';

const DOMAINS: readonly Domain[] = [
  reals(0.5),
  atLeast(0),
  interval(0, 10),
  ratio(1, 100),
  whole(interval(1, 2000)),
  whole(atLeast(0)),
  cyclic(12),
];
const SAMPLES = [-250.4, -3, -1, -0.2, 0, 0.5, 1, 2.6, 7, 11.5, 12, 14.6, 99.9, 2000.4, 1e6];

/** The value after a press on `from` and a drag of `pixels`, as the target stores it. */
const dragged = (domain: Domain, from: number, pixels: number): number => {
  const { transfer, attrs } = displace.instrument;
  const [pressed] = transfer({ kind: 'press', target: { chart: domain.chart, value: from } }, attrs);
  const [, endo] = transfer({ kind: 'move', p: { x: pixels, y: 0 } }, pressed);
  return domain.into(endo(from));
};

describe('every domain', () => {
  it('brings a number into the set in one application', () => {
    for (const domain of DOMAINS)
      for (const v of SAMPLES) expect(domain.into(domain.into(v)), `${domain.name}, ${v}`).toBe(domain.into(v));
  });

  it('has a chart that maps a member to a pixel and back', () => {
    for (const domain of DOMAINS)
      for (const v of SAMPLES.map(domain.into))
        expect(domain.chart.fromPixel(domain.chart.toPixel(v)), `${domain.name}, ${v}`).toBeCloseTo(v, 6);
  });

  it('counts a number as a member when `into` leaves it unchanged', () => {
    expect(member(interval(0, 10), 4.2)).toBe(true);
    expect(member(interval(0, 10), 12)).toBe(false);
    expect(member(whole(interval(1, 2000)), 2.5)).toBe(false);
    expect(member(reals(), Number.NaN)).toBe(false);
  });
});

describe('the sets', () => {
  it('stops an interval at its bounds', () => {
    expect(interval(0, 10).into(-3)).toBe(0);
    expect(interval(0, 10).into(12)).toBe(10);
    expect(atLeast(0).into(-3)).toBe(0);
    expect(atLeast(0).into(1e9)).toBe(1e9);
  });

  it('rounds to the integers of a domain, and stays inside it', () => {
    expect(whole(interval(1, 2000)).into(2.6)).toBe(3);
    expect(whole(interval(1, 2000)).into(2000.4)).toBe(2000);
    expect(whole(interval(0.5, 3.2)).into(0.1)).toBe(1);
    expect(whole(interval(0.5, 3.2)).into(3.9)).toBe(3);
  });

  it('wraps the integers modulo n', () => {
    expect(cyclic(12).into(-1)).toBe(11);
    expect(cyclic(12).into(12)).toBe(0);
    expect(cyclic(12).into(14.6)).toBe(3);
  });
});

describe('a drag with displace', () => {
  it('adds half of an interval over half of its track', () => {
    expect(dragged(interval(0, 10), 2, 100)).toBeCloseTo(7, 9);
    expect(dragged(interval(0, 10), 2, -100)).toBe(0);
  });

  it('multiplies a ratio by the same factor over drags of the same length', () => {
    const domain = ratio(1, 100);
    const once = dragged(domain, 2, 50);
    const twice = dragged(domain, once, 50);

    expect(once / 2).toBeCloseTo(twice / once, 9);
    expect(once / 2).toBeCloseTo(Math.sqrt(10), 9);
  });

  it('gives integers only in a whole domain', () => {
    expect(dragged(whole(interval(1, 2000)), 100, 3)).toBe(130);
    expect(Number.isInteger(dragged(whole(interval(1, 2000)), 100, 0.37))).toBe(true);
  });

  it('continues from 0 past the last integer modulo n', () => {
    expect(dragged(cyclic(12), 10, 50)).toBe(1);
    expect(dragged(cyclic(12), 1, -50)).toBe(10);
  });
});
