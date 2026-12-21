/**
 * Looks for traps: reachable states from which the user can no longer do something.
 *
 * - `possible`: some events lead there, if everything else cooperates (EF in the temporal logic CTL).
 * - `forced`: the user can get there whatever the world does after each action (the strategy
 *   quantifier of ATL).
 *
 * Every state that the given events can reach is visited. The answer is exact for those events and
 * that start, and says nothing about others. `lifecycleViolations` checks an instrument alone; this
 * checks it together with what it acts on.
 */
export type Contract<S, E> = {
  readonly start: S;
  readonly step: (state: S, event: E) => S;
  readonly user: readonly E[];
  readonly world: readonly E[];
  /** Must give equal strings for equal states and only for them. */
  readonly key: (state: S) => string;
};

export type Goal<S> = {
  readonly name: string;
  /** Where the goal must be attainable. */
  readonly when: (state: S) => boolean;
  readonly reach: (state: S) => boolean;
  readonly by: 'possible' | 'forced';
};

/** The goal that fails, and a shortest list of events that leads to a state where it does. */
export type Trap<E> = { readonly goal: string; readonly path: readonly E[] };

export const traps = <S, E>(
  { start, step, user, world, key }: Contract<S, E>,
  goals: readonly Goal<S>[],
  limit = 50_000,
): { readonly states: number; readonly traps: readonly Trap<E>[] } => {
  type Node = { readonly state: S; readonly path: () => readonly E[]; user: readonly string[]; world: readonly string[] };
  const nodes = new Map<string, Node>();
  const queue: string[] = [];
  const visit = (state: S, path: () => readonly E[]): string => {
    const name = key(state);
    if (nodes.has(name)) return name;
    if (nodes.size === limit) throw new Error(`more than ${limit} states`);
    nodes.set(name, { state, path, user: [], world: [] });
    queue.push(name);
    return name;
  };
  visit(start, () => []);
  for (const name of queue) {
    const node = nodes.get(name)!;
    const follow = (event: E): string => visit(step(node.state, event), () => [...node.path(), event]);
    node.user = user.map(follow);
    node.world = world.map(follow);
  }

  return {
    states: nodes.size,
    traps: goals.flatMap((goal): readonly Trap<E>[] => {
      const direct = new Set([...nodes].filter(([, node]) => goal.reach(node.state)).map(([name]) => name));
      const won = new Set(direct);
      const wins = (node: Node): boolean =>
        goal.by === 'possible'
          ? [...node.user, ...node.world].some((next) => won.has(next))
          : node.user.some((next) => direct.has(next) || (won.has(next) && nodes.get(next)!.world.every((then) => won.has(then))));
      for (let size = -1; size !== won.size; ) {
        size = won.size;
        for (const [name, node] of nodes) if (!won.has(name) && wins(node)) won.add(name);
      }
      const trapped = queue.find((name) => !won.has(name) && goal.when(nodes.get(name)!.state));
      return trapped === undefined ? [] : [{ goal: goal.name, path: nodes.get(trapped)!.path() }];
    }),
  };
};
