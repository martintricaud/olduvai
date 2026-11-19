/**
 * The reactive machine, after the reactive semantics of Async RaTT
 * (Bahr and Møgelberg, "Asynchronous Modal FRP", ICFP 2023).
 *
 * There is no global clock. One step handles one input on one channel. A delayed computation carries
 * a clock, the set of channels it waits on, and can run only in a step of one of those channels.
 * At the end of a step, every delayed computation that could have run in it is deleted, run or not.
 */

/**
 * The channels a delayed computation waits on, each by an identifier that no other channel ever has.
 * A channel's name is not that identifier: a name is free again once its channel is closed.
 */
export type Clock = ReadonlySet<string>;

const RUN = Symbol('run');

/** A computation that yields an `A` in a later step. Only `adv` and `select` can run it. */
export type Later<A> = {
  readonly clock: Clock;
  readonly [RUN]: () => A;
};

/** A value that is there in this step, or is not. */
export type Occurrence<A> = { readonly present: true; readonly value: A } | { readonly present: false };

export const ABSENT: { readonly present: false } = { present: false };

export const present = <A>(value: A): Occurrence<A> => ({ present: true, value });

/** What a stream holds in one step of its clock: at most one value, and the stream's continuation. */
export type Cell<A> = {
  readonly head: Occurrence<A>;
  readonly tail: Stream<A>;
};

/** A stream of `A`: it yields a cell each time its clock ticks. */
export type Stream<A> = Later<Cell<A>>;

/** The outcome of waiting on two delayed computations at once. */
export type Select<A, B> =
  | { readonly kind: 'left'; readonly value: A; readonly rest: Later<B> }
  | { readonly kind: 'right'; readonly rest: Later<A>; readonly value: B }
  | { readonly kind: 'both'; readonly left: A; readonly right: B };

/**
 * `push`: its value exists only during its own step.
 * `buffered`: its last value can always be read, and no computation can wait on it.
 * `buffered-push`: both.
 */
export type ChannelKind = 'push' | 'buffered' | 'buffered-push';

export type Channel<T> = {
  readonly name: string;
  readonly kind: ChannelKind;
  /** The channel's own identifier for the two pushing kinds; empty for `buffered`. */
  readonly clock: Clock;
  /** The value of the current step, or the last value of a buffered channel. */
  current(): T;
  /** Delivers one input. For the two pushing kinds this is one step of the machine. */
  push(value: T): void;
  /** Frees the name and deletes what waits on this channel alone. Inputs pushed afterwards are ignored. */
  close(): void;
};

export const joinClocks = (a: Clock, b: Clock): Clock => new Set([...a, ...b]);

const NO_CLOCK: Clock = new Set<string>();

export const createMachine = () => {
  const alive = new Set<Later<unknown>>();
  const waiting = new Map<string, Set<Later<unknown>>>();
  const names = new Set<string>();
  const outputs = new Set<(channel: string) => void>();
  const pending: Array<() => void> = [];
  let runnable: ReadonlySet<Later<unknown>> | undefined;
  let draining = false;

  const waitingOn = (name: string): Set<Later<unknown>> => {
    const found = waiting.get(name);
    if (found !== undefined) return found;
    const created = new Set<Later<unknown>>();
    waiting.set(name, created);
    return created;
  };

  /** Stores `thunk` until a channel of `clock` receives an input. */
  const delay = <A>(clock: Clock, thunk: () => A): Later<A> => {
    let cached: { readonly value: A } | undefined;
    const later: Later<A> = { clock, [RUN]: () => (cached ??= { value: thunk() }).value };
    // A computation that waits on no channel can never run, so it is not stored.
    if (clock.size === 0) return later;
    alive.add(later);
    for (const name of clock) waitingOn(name).add(later);
    return later;
  };

  const ticks = (later: Later<unknown>): boolean => runnable !== undefined && runnable.has(later);

  /**
   * Runs a delayed computation in a step of its clock.
   * TypeScript cannot check the two conditions the calculus checks statically, so they are refused here.
   */
  const adv = <A>(later: Later<A>): A => {
    if (!alive.has(later))
      throw new Error('advanced a delayed computation that was collected: a reference to a past signal was kept');
    if (!ticks(later)) throw new Error('advanced a delayed computation whose clock has not ticked');
    return later[RUN]();
  };

  /** Runs whichever of the two can run in this step, and both when the step's channel is in both clocks. */
  const select = <A, B>(a: Later<A>, b: Later<B>): Select<A, B> => {
    if (ticks(a) && ticks(b)) return { kind: 'both', left: adv(a), right: adv(b) };
    if (ticks(a)) return { kind: 'left', value: adv(a), rest: b };
    return { kind: 'right', rest: a, value: adv(b) };
  };

  const collect = (channel: string, ran: ReadonlySet<Later<unknown>>): void => {
    for (const later of ran) {
      alive.delete(later);
      for (const name of later.clock) if (name !== channel) waiting.get(name)?.delete(later);
    }
  };

  const step = (channel: string): void => {
    const ran = waitingOn(channel);
    waiting.set(channel, new Set());
    runnable = ran;
    try {
      for (const react of [...outputs]) react(channel);
    } finally {
      runnable = undefined;
      collect(channel, ran);
    }
  };

  /** An input that arrives during a step is handled after it: a step is never interrupted. */
  const schedule = (task: () => void): void => {
    pending.push(task);
    if (draining) return;
    draining = true;
    try {
      for (let next = pending.shift(); next !== undefined; next = pending.shift()) next();
    } finally {
      pending.length = 0;
      draining = false;
    }
  };

  let declared = 0;

  /** Reserves the name, and gives the identifier under which computations wait on the new channel. */
  const declare = (name: string): string => {
    if (names.has(name)) throw new Error(`a channel named "${name}" already exists`);
    names.add(name);
    return `${name}#${++declared}`;
  };

  /** After this, a computation that also waits on another channel stays, and loses nothing it could use. */
  const retire = (name: string, id: string): void => {
    names.delete(name);
    for (const later of waiting.get(id) ?? []) if (later.clock.size === 1) alive.delete(later);
    waiting.delete(id);
  };

  const pushChannel = <T>(name: string): Channel<T> => {
    const id = declare(name);
    let held: { readonly value: T } | undefined;
    let open = true;
    return {
      name,
      kind: 'push',
      clock: new Set([id]),
      current: () => {
        if (held === undefined) throw new Error(`read the push-only channel "${name}" outside its step`);
        return held.value;
      },
      push: (value) =>
        schedule(() => {
          if (!open) return;
          held = { value };
          try {
            step(id);
          } finally {
            held = undefined;
          }
        }),
      close: () =>
        schedule(() => {
          open = false;
          retire(name, id);
        }),
    };
  };

  const bufferedChannel = <T>(name: string, initial: T): Channel<T> => {
    const id = declare(name);
    let last = initial;
    return {
      name,
      kind: 'buffered',
      clock: NO_CLOCK,
      current: () => last,
      push: (value) => schedule(() => void (last = value)),
      close: () => schedule(() => retire(name, id)),
    };
  };

  const bufferedPushChannel = <T>(name: string, initial: T): Channel<T> => {
    const id = declare(name);
    let last = initial;
    let open = true;
    return {
      name,
      kind: 'buffered-push',
      clock: new Set([id]),
      current: () => last,
      push: (value) =>
        schedule(() => {
          if (!open) return;
          last = value;
          step(id);
        }),
      close: () =>
        schedule(() => {
          open = false;
          retire(name, id);
        }),
    };
  };

  /** Calls `emit` with each value of `stream`, in the step that produces it. Returns the disposer. */
  const output = <A>(stream: Stream<A>, emit: (value: A) => void): (() => void) => {
    if (stream.clock.size > 0 && !alive.has(stream))
      throw new Error('an output was given a stream that was collected: build the stream where it is consumed');
    let tail = stream;
    const react = (channel: string): void => {
      if (!tail.clock.has(channel)) return;
      const cell = adv(tail);
      tail = cell.tail;
      if (cell.head.present) emit(cell.head.value);
    };
    outputs.add(react);
    return () => void outputs.delete(react);
  };

  return {
    delay,
    adv,
    select,
    output,
    pushChannel,
    bufferedChannel,
    bufferedPushChannel,
    /** The number of delayed computations currently stored. */
    heapSize: (): number => alive.size,
  };
};

export type Machine = ReturnType<typeof createMachine>;
