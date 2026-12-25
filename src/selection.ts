/**
 * A selection: a held substrate whose state is a set of names, such as the names of the targets an
 * instrument should act on together, and `select`, the instrument that writes to it.
 */
import type { Instrument } from './instrument';
import { present } from './machine';
import type { Machine } from './machine';
import { union } from './monoid';
import type { Router } from './routing';
import { gripType, heldSubstrate } from './substrate';
import type { Addressed, Grip } from './substrate';
import { opaqueType, setType, stringType } from './type';

/**
 * What a selection obeys. `add` merges the names into the set by union, `remove` takes them out of it,
 * and `replace` makes them the whole set. Two `add` commute; `remove` and `replace` do not commute with
 * `add`, which is why a selection is held and not merged.
 */
export type SelectionCommand = {
  readonly kind: 'add' | 'remove' | 'replace';
  readonly names: ReadonlySet<string>;
};

const names = setType(stringType);
const KINDS: ReadonlySet<unknown> = new Set(['add', 'remove', 'replace']);

export const selectionCommandType = opaqueType(
  'selection command',
  (value): value is SelectionCommand =>
    typeof value === 'object' && value !== null && 'kind' in value && KINDS.has(value.kind) && 'names' in value && names.is(value.names),
);

/** The type of what `select` sends to a selection. */
export const selectionGrip = gripType(selectionCommandType);

const merged = union<string>();

/** The set a selection holds after it obeys `command`. */
const actOnSelection = (chosen: ReadonlySet<string>, command: SelectionCommand): ReadonlySet<string> => {
  switch (command.kind) {
    case 'add':
      return merged.concat(chosen, command.names);
    case 'remove':
      return new Set([...chosen].filter((name) => !command.names.has(name)));
    case 'replace':
      return command.names;
  }
};

/** A selection named `name` that holds `initial` at first. `chosen()` gives the set it holds now. */
export const createSelection = (m: Machine, router: Router, name: string, initial: ReadonlySet<string>) => {
  const held = heldSubstrate(m, router, name, selectionCommandType, initial, actOnSelection);
  return { ...held, chosen: held.current };
};

/**
 * The instrument that writes to the selection named `selection`. Each input is a command, which it sends
 * as a `once` grip: a single command with no gesture around it. It has no state of its own.
 */
export const select = (selection: string): Instrument<SelectionCommand, null, Addressed<Grip<SelectionCommand>>> => ({
  initial: null,
  transfer: (command) => [null, present({ to: selection, effect: { kind: 'once', command } })],
});
