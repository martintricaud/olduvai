import { ABSENT, joinClocks, present } from './machine';
import type { Cell, Channel, Machine, Occurrence, Stream } from './machine';
import type { Monoid } from './monoid';

/** The stream of the inputs of a channel. */
export const from = <A>(m: Machine, channel: Channel<A>): Stream<A> =>
  m.delay(channel.clock, () => ({ head: present(channel.current()), tail: from(m, channel) }));

/** The stream that never produces a value. */
export const never = <A>(m: Machine): Stream<A> =>
  m.delay(new Set<string>(), (): Cell<A> => {
    throw new Error('a stream that waits on no channel was advanced');
  });

const mapOccurrence = <A, B>(f: (a: A) => B, head: Occurrence<A>): Occurrence<B> =>
  head.present ? present(f(head.value)) : ABSENT;

export const map = <A, B>(m: Machine, f: (a: A) => B, xs: Stream<A>): Stream<B> =>
  m.delay(xs.clock, () => {
    const cell = m.adv(xs);
    return { head: mapOccurrence(f, cell.head), tail: map(m, f, cell.tail) };
  });

export const filter = <A>(m: Machine, keep: (a: A) => boolean, xs: Stream<A>): Stream<A> =>
  m.delay(xs.clock, () => {
    const cell = m.adv(xs);
    return {
      head: cell.head.present && keep(cell.head.value) ? cell.head : ABSENT,
      tail: filter(m, keep, cell.tail),
    };
  });

/** For each value of `xs`, the value `f` gives for it, when it gives one. */
export const filterMap = <A, B>(m: Machine, f: (a: A) => Occurrence<B>, xs: Stream<A>): Stream<B> =>
  m.delay(xs.clock, () => {
    const cell = m.adv(xs);
    return { head: cell.head.present ? f(cell.head.value) : ABSENT, tail: filterMap(m, f, cell.tail) };
  });

/** The values of `xs` that pass the test `is`, typed by it. */
export const refine = <A, B extends A>(m: Machine, is: (a: A) => a is B, xs: Stream<A>): Stream<B> =>
  m.delay(xs.clock, () => {
    const cell = m.adv(xs);
    return {
      head: cell.head.present && is(cell.head.value) ? present(cell.head.value) : ABSENT,
      tail: refine(m, is, cell.tail),
    };
  });

/** The stream of the successive states obtained by applying `f` to the state and each value. */
export const scan = <A, B>(m: Machine, f: (state: B, a: A) => B, state: B, xs: Stream<A>): Stream<B> =>
  m.delay(xs.clock, () => {
    const cell = m.adv(xs);
    if (!cell.head.present) return { head: ABSENT, tail: scan(m, f, state, cell.tail) };
    const next = f(state, cell.head.value);
    return { head: present(next), tail: scan(m, f, next, cell.tail) };
  });

const mergeOccurrences = <A>(merge: Monoid<A>, a: Occurrence<A>, b: Occurrence<A>): Occurrence<A> =>
  a.present && b.present ? present(merge.concat(a.value, b.value)) : a.present ? a : b;

/**
 * The stream that holds every value of both streams. When one step produces a value on both,
 * which happens only when both wait on the step's channel, the two values are merged by `merge`.
 * `merge` must be a commutative monoid: see `declared`.
 */
export const interleave = <A>(m: Machine, merge: Monoid<A>, xs: Stream<A>, ys: Stream<A>): Stream<A> =>
  m.delay(joinClocks(xs.clock, ys.clock), () => {
    const waited = m.select(xs, ys);
    switch (waited.kind) {
      case 'left':
        return { head: waited.value.head, tail: interleave(m, merge, waited.value.tail, waited.rest) };
      case 'right':
        return { head: waited.value.head, tail: interleave(m, merge, waited.rest, waited.value.tail) };
      case 'both':
        return {
          head: mergeOccurrences(merge, waited.left.head, waited.right.head),
          tail: interleave(m, merge, waited.left.tail, waited.right.tail),
        };
    }
  });

const latestOf = <A>(previous: A, head: Occurrence<A>): A => (head.present ? head.value : previous);

/**
 * For each value of `xs`, `f` of that value and the latest value of `ys`, which starts at `latest`.
 * A value of `ys` alone produces nothing. When one step produces both, the new value of `ys` is used.
 */
export const snapshot = <A, B, C>(
  m: Machine,
  f: (a: A, b: B) => C,
  xs: Stream<A>,
  latest: B,
  ys: Stream<B>,
): Stream<C> =>
  m.delay(joinClocks(xs.clock, ys.clock), () => {
    const waited = m.select(xs, ys);
    switch (waited.kind) {
      case 'left':
        return {
          head: mapOccurrence((a) => f(a, latest), waited.value.head),
          tail: snapshot(m, f, waited.value.tail, latest, waited.rest),
        };
      case 'right':
        return {
          head: ABSENT,
          tail: snapshot(m, f, waited.rest, latestOf(latest, waited.value.head), waited.value.tail),
        };
      case 'both': {
        const updated = latestOf(latest, waited.right.head);
        return {
          head: mapOccurrence((a) => f(a, updated), waited.left.head),
          tail: snapshot(m, f, waited.left.tail, updated, waited.right.tail),
        };
      }
    }
  });

/** `f` of the latest values of both streams, each time either produces a value. */
export const zipWith = <A, B, C>(
  m: Machine,
  f: (a: A, b: B) => C,
  a: A,
  xs: Stream<A>,
  b: B,
  ys: Stream<B>,
): Stream<C> =>
  m.delay(joinClocks(xs.clock, ys.clock), () => {
    const waited = m.select(xs, ys);
    const left = waited.kind === 'right' ? ABSENT : waited.kind === 'left' ? waited.value.head : waited.left.head;
    const right = waited.kind === 'left' ? ABSENT : waited.kind === 'right' ? waited.value.head : waited.right.head;
    const nextA = latestOf(a, left);
    const nextB = latestOf(b, right);
    return {
      head: left.present || right.present ? present(f(nextA, nextB)) : ABSENT,
      tail: zipWith(
        m,
        f,
        nextA,
        waited.kind === 'right' ? waited.rest : waited.kind === 'left' ? waited.value.tail : waited.left.tail,
        nextB,
        waited.kind === 'left' ? waited.rest : waited.kind === 'right' ? waited.value.tail : waited.right.tail,
      ),
    };
  });

/**
 * Follows `xs` until `next` produces a function, then follows the stream that function builds.
 * `next` carries functions, not streams: a stream built in an earlier step may have been collected,
 * while one built in the step of the switch cannot have been.
 */
export const switchTo = <A>(m: Machine, xs: Stream<A>, next: Stream<() => Stream<A>>): Stream<A> =>
  m.delay(joinClocks(xs.clock, next.clock), () => {
    const waited = m.select(xs, next);
    if (waited.kind === 'left')
      return { head: waited.value.head, tail: switchTo(m, waited.value.tail, waited.rest) };
    const order = waited.kind === 'right' ? waited.value : waited.right;
    if (order.head.present) return { head: ABSENT, tail: switchTo(m, order.head.value(), order.tail) };
    return waited.kind === 'right'
      ? { head: ABSENT, tail: switchTo(m, waited.rest, order.tail) }
      : { head: waited.left.head, tail: switchTo(m, waited.left.tail, order.tail) };
  });

const sampling = <A>(
  m: Machine,
  merge: Monoid<A>,
  held: Occurrence<A>,
  xs: Stream<A>,
  ticks: Stream<unknown>,
): Stream<A> =>
  m.delay(joinClocks(xs.clock, ticks.clock), () => {
    const waited = m.select(xs, ticks);
    if (waited.kind === 'left')
      return {
        head: ABSENT,
        tail: sampling(m, merge, mergeOccurrences(merge, held, waited.value.head), waited.value.tail, waited.rest),
      };
    const tick = waited.kind === 'right' ? waited.value : waited.right;
    const gathered = waited.kind === 'right' ? held : mergeOccurrences(merge, held, waited.left.head);
    const rest = waited.kind === 'right' ? waited.rest : waited.left.tail;
    return tick.head.present
      ? { head: gathered, tail: sampling(m, merge, ABSENT, rest, tick.tail) }
      : { head: ABSENT, tail: sampling(m, merge, gathered, rest, tick.tail) };
  });

/**
 * At each value of `ticks`, the merge of the values `xs` produced since the previous one,
 * and nothing when it produced none. For a consumer with its own rate: one that draws per frame, for example.
 */
export const sampledBy = <A>(m: Machine, merge: Monoid<A>, xs: Stream<A>, ticks: Stream<unknown>): Stream<A> =>
  sampling(m, merge, ABSENT, xs, ticks);
