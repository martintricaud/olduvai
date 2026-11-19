import { describe, expect, it } from 'vitest';
import { ABSENT, createMachine, joinClocks, present } from '../src/machine';
import type { Channel, Machine, Stream } from '../src/machine';

/** The inputs of a channel, written with the machine's primitives only. */
const inputsOf = <A>(m: Machine, channel: Channel<A>): Stream<A> =>
  m.delay(channel.clock, () => ({ head: present(channel.current()), tail: inputsOf(m, channel) }));

const collected = <A>(m: Machine, stream: Stream<A>): A[] => {
  const seen: A[] = [];
  m.output(stream, (value) => seen.push(value));
  return seen;
};

describe('a step', () => {
  it('delivers an input to the outputs that wait on its channel, in the step of the push', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const seen = collected(m, inputsOf(m, pen));

    pen.push(1);
    expect(seen).toEqual([1]);
    pen.push(2);
    expect(seen).toEqual([1, 2]);
  });

  it('runs nothing and emits nothing for an input on a channel outside an output clock', () => {
    const m = createMachine();
    const knob = m.pushChannel<number>('knob');
    const other = m.pushChannel<number>('other');
    let runs = 0;
    const counted = (): Stream<number> =>
      m.delay(knob.clock, () => {
        runs++;
        return { head: present(knob.current()), tail: counted() };
      });
    const seen = collected(m, counted());

    knob.push(5);
    for (let i = 0; i < 1000; i++) other.push(i);

    expect(runs).toBe(1);
    expect(seen).toEqual([5]);
  });

  it('emits nothing for a cell whose head is absent', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const odd = (): Stream<number> =>
      m.delay(pen.clock, () => ({ head: pen.current() % 2 ? present(pen.current()) : ABSENT, tail: odd() }));
    const seen = collected(m, odd());

    for (const value of [1, 2, 3, 4]) pen.push(value);

    expect(seen).toEqual([1, 3]);
  });

  it('handles an input pushed from an output after the current step, not inside it', () => {
    const m = createMachine();
    const a = m.pushChannel<number>('a');
    const b = m.pushChannel<number>('b');
    const order: string[] = [];
    m.output(inputsOf(m, a), (value) => {
      order.push(`a${value} starts`);
      b.push(value * 10);
      order.push(`a${value} ends`);
    });
    m.output(inputsOf(m, b), (value) => order.push(`b${value}`));

    a.push(1);

    expect(order).toEqual(['a1 starts', 'a1 ends', 'b10']);
  });

  it('stops calling an output once it is disposed', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const seen: number[] = [];
    const dispose = m.output(inputsOf(m, pen), (value) => seen.push(value));

    pen.push(1);
    dispose();
    pen.push(2);

    expect(seen).toEqual([1]);
  });

  it('keeps working after a computation throws in a step', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const fragile = (): Stream<number> =>
      m.delay(pen.clock, () => {
        if (pen.current() < 0) throw new Error('negative');
        return { head: present(pen.current()), tail: fragile() };
      });
    const seen = collected(m, inputsOf(m, pen));
    const dispose = m.output(fragile(), () => {});

    expect(() => pen.push(-1)).toThrow('negative');
    dispose();
    pen.push(3);

    expect(seen).toContain(3);
  });
});

describe('the heap', () => {
  it('holds the same number of computations after 10 and after 100000 steps', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    m.output(inputsOf(m, pen), () => {});

    for (let i = 0; i < 10; i++) pen.push(i);
    const early = m.heapSize();
    for (let i = 0; i < 100000; i++) pen.push(i);

    expect(m.heapSize()).toBe(early);
  });

  it('deletes a computation that could have run in a step and did not', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    m.delay(pen.clock, () => 0);
    expect(m.heapSize()).toBe(1);

    pen.push(1);

    expect(m.heapSize()).toBe(0);
  });

  it('keeps a computation whose clock did not tick', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const knob = m.pushChannel<number>('knob');
    m.delay(knob.clock, () => 0);

    pen.push(1);

    expect(m.heapSize()).toBe(1);
  });
});

describe('adv', () => {
  it('throws on a computation that was collected', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const past = inputsOf(m, pen);
    pen.push(1);
    // A reference kept from before the step: the calculus rejects this program, the machine refuses it here.
    const late: Stream<number> = m.delay(pen.clock, () => m.adv(past));
    m.output(late, () => {});

    expect(() => pen.push(2)).toThrow(/collected/);
  });

  it('refuses at once an output on a stream that was already collected', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const past = inputsOf(m, pen);
    m.output(past, () => {});
    pen.push(1);

    expect(() => m.output(past, () => {})).toThrow(/collected/);
  });

  it('throws on a computation whose clock has not ticked', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');

    expect(() => m.adv(inputsOf(m, pen))).toThrow(/not ticked/);
  });

  it('runs a computation once in a step, however many times it is advanced', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    let runs = 0;
    const shared = m.delay(pen.clock, () => ++runs);
    const twice: Stream<number> = m.delay(pen.clock, () => ({
      head: present(m.adv(shared) + m.adv(shared)),
      tail: twice,
    }));
    const seen = collected(m, twice);

    pen.push(0);

    expect(runs).toBe(1);
    expect(seen).toEqual([2]);
  });
});

describe('select', () => {
  const waitedOn = (m: Machine, a: Channel<number>, b: Channel<number>): string[] => {
    const kinds: string[] = [];
    m.output(watchFrom(m, a, b, kinds), () => {});
    return kinds;
  };

  it('reports which of two channels received the input', () => {
    const m = createMachine();
    const left = m.pushChannel<number>('left');
    const right = m.pushChannel<number>('right');
    const kinds = waitedOn(m, left, right);

    left.push(1);
    right.push(2);

    expect(kinds).toEqual(['left', 'right']);
  });

  it('reports both when the two computations wait on the channel of the step', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const kinds = waitedOn(m, pen, pen);

    pen.push(1);

    expect(kinds).toEqual(['both']);
  });
});

/** Waits on the inputs of both channels, records which arrived, and waits again. */
function watchFrom(m: Machine, a: Channel<number>, b: Channel<number>, kinds: string[]): Stream<number> {
  const xs = inputsOf(m, a);
  const ys = inputsOf(m, b);
  return m.delay(joinClocks(a.clock, b.clock), () => {
    kinds.push(m.select(xs, ys).kind);
    return { head: ABSENT, tail: watchFrom(m, a, b, kinds) };
  });
}

describe('channels', () => {
  it('refuses to read a push-only channel outside its step', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    pen.push(1);

    expect(() => pen.current()).toThrow(/outside its step/);
  });

  it('keeps the last value of a buffered channel readable, and steps for none of its inputs', () => {
    const m = createMachine();
    const gain = m.bufferedChannel('gain', 1);
    const seen = collected(m, inputsOf(m, gain));
    expect(gain.current()).toBe(1);

    gain.push(0.5);

    expect(gain.current()).toBe(0.5);
    expect(seen).toEqual([]);
  });

  it('keeps the last value of a buffered-push channel readable, and steps for each input', () => {
    const m = createMachine();
    const gain = m.bufferedPushChannel('gain', 1);
    const seen = collected(m, inputsOf(m, gain));

    gain.push(0.5);

    expect(gain.current()).toBe(0.5);
    expect(seen).toEqual([0.5]);
  });

  it('frees its name and what waits on it alone when closed, and ignores later inputs', () => {
    const m = createMachine();
    const pen = m.pushChannel<number>('pen');
    const seen = collected(m, inputsOf(m, pen));
    pen.push(1);
    expect(m.heapSize()).toBe(1);

    pen.close();
    pen.push(2);

    expect(seen).toEqual([1]);
    expect(m.heapSize()).toBe(0);
    expect(() => m.pushChannel<number>('pen')).not.toThrow();
  });

  it('does not wake what waited on a closed channel when another channel takes its name', () => {
    const m = createMachine();
    const old = m.pushChannel<number>('pen');
    const waitedOnBoth = m.pushChannel<number>('other');
    const seen: number[] = [];
    // This output waits on the old channel and on another, so closing the old one does not delete it.
    const both = (): Stream<number> =>
      m.delay(joinClocks(old.clock, waitedOnBoth.clock), () => ({ head: present(1), tail: both() }));
    m.output(both(), (value) => seen.push(value));

    old.close();
    const renewed = m.pushChannel<number>('pen');
    renewed.push(5);

    expect(seen).toEqual([]);
    expect(renewed.clock).not.toEqual(old.clock);
  });

  it('refuses a second channel of the same name', () => {
    const m = createMachine();
    m.pushChannel<number>('pen');

    expect(() => m.bufferedChannel('pen', 0)).toThrow(/already exists/);
  });
});
