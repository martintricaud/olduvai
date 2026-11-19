import type { Machine, Stream } from './machine';
import type { Monoid } from './monoid';
import { from, interleave, never, refine, switchTo } from './signal';
import { compatible } from './type';
import type { Signature, Type } from './type';

/** A named stream of changes that can be bound to a port. `stream` builds it anew at each binding. */
export type Source<T> = {
  readonly name: string;
  readonly type: Type<T>;
  readonly merge: Monoid<T>;
  readonly stream: () => Stream<T>;
};

export const source = <T>(name: string, declared: Signature<T>, stream: () => Stream<T>): Source<T> => ({
  name,
  type: declared.type,
  merge: declared.merge,
  stream,
});

/** A named input of an action. Several sources bound to it are merged by its merge. */
export type Port<T> = {
  readonly name: string;
  readonly type: Type<T>;
  readonly merge: Monoid<T>;
};

export const port = <T>(name: string, declared: Signature<T>): Port<T> => ({
  name,
  type: declared.type,
  merge: declared.merge,
});

/** One line of the routing table. */
export type Binding = { readonly source: string; readonly port: string };

export type BindVerdict =
  | { readonly ok: true; readonly unbind: () => void }
  | { readonly ok: false; readonly reason: 'type-mismatch'; readonly at: string; readonly why: string }
  | { readonly ok: false; readonly reason: 'already-bound' }
  | { readonly ok: false; readonly reason: 'closed' };

/** What `bind` reads of a source. Each value is tested against the port's type when it arrives. */
export type Bindable = Pick<Source<unknown>, 'name' | 'type' | 'stream'>;

/**
 * The routing between sources and ports. The table is data: `bindings` reads it, `changes` is its stream,
 * and `bind` and the `unbind` it returns change it while the program runs.
 */
export const createRouter = (m: Machine, name = 'router') => {
  const table = m.bufferedPushChannel<readonly Binding[]>(`${name}:table`, []);

  /** Opens a port: returns what builds the stream an action reads, and the function that binds a source to it. */
  const open = <T>(opened: Port<T>) => {
    const orders = m.pushChannel<() => Stream<T>>(`${name}:port:${opened.name}`);
    let bound: readonly Bindable[] = [];
    let closed = false;

    const joined = (): Stream<T> =>
      bound
        .map((each) => refine(m, opened.type.is, each.stream()))
        .reduce((all, xs) => interleave(m, opened.merge, all, xs), never<T>(m));

    const rebind = (next: readonly Bindable[]): void => {
      bound = next;
      orders.push(joined);
    };

    const bind = (candidate: Bindable): BindVerdict => {
      if (closed) return { ok: false, reason: 'closed' };
      const fit = compatible(candidate.type, opened.type);
      if (fit.ok === false) return { ok: false, reason: 'type-mismatch', at: fit.at, why: fit.why };
      if (bound.some((each) => each.name === candidate.name)) return { ok: false, reason: 'already-bound' };
      const line: Binding = { source: candidate.name, port: opened.name };
      rebind([...bound, candidate]);
      table.push([...table.current(), line]);
      return {
        ok: true,
        unbind: () => {
          if (closed || !bound.includes(candidate)) return;
          rebind(bound.filter((each) => each !== candidate));
          table.push(table.current().filter((each) => each !== line));
        },
      };
    };

    return {
      /** Builds the port's stream from the sources bound now; it follows later bindings. */
      stream: (): Stream<T> => switchTo(m, joined(), from(m, orders)),
      bind,
      /** Unbinds every source and frees the port's name. A later `bind` is refused. */
      close: (): void => {
        if (closed) return;
        closed = true;
        bound = [];
        table.push(table.current().filter((each) => each.port !== opened.name));
        // A stream already built from this port follows the sources it had: one last order silences it.
        orders.push(() => never<T>(m));
        orders.close();
      },
    };
  };

  return {
    open,
    bindings: (): readonly Binding[] => table.current(),
    changes: (): Stream<readonly Binding[]> => from(m, table),
  };
};

export type Router = ReturnType<typeof createRouter>;
