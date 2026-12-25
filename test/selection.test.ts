import { describe, expect, it } from 'vitest';
import { displace, displacementGrip, displacementInstrument } from '../src/displacement';
import type { DisplacementFeed } from '../src/displacement';
import { createMachine } from '../src/machine';
import { createRouter } from '../src/routing';
import { createSelection, select, selectionCommandType, selectionGrip } from '../src/selection';
import type { SelectionCommand } from '../src/selection';
import { from } from '../src/signal';
import { pickUp } from '../src/substrate';

const command = (kind: SelectionCommand['kind'], ...names: string[]): SelectionCommand => ({ kind, names: new Set(names) });

/** A selection that holds `initial`, and `select` in two hands, `left` and `right`. */
const bench = (...initial: string[]) => {
  const m = createMachine();
  const selection = createSelection(m, createRouter(m), 'selection', new Set(initial));
  const hand = (name: string) => {
    const inputs = m.pushChannel<SelectionCommand>(`${name} inputs`);
    const held = pickUp(m, name, select('selection'), selectionGrip, from(m, inputs), [selection]);
    return { ...held, push: inputs.push };
  };
  return { m, selection, left: hand('left'), right: hand('right') };
};

describe('a selection', () => {
  it('holds its initial set', () => {
    const { selection } = bench('a', 'b');

    expect(selection.chosen()).toEqual(new Set(['a', 'b']));
  });

  it('gives the same set for two adds of different names in either order, from one hand or two', () => {
    const oneHand = bench();
    oneHand.left.push(command('add', 'a'));
    oneHand.left.push(command('add', 'b'));
    const reversed = bench();
    reversed.left.push(command('add', 'b'));
    reversed.left.push(command('add', 'a'));
    const twoHands = bench();
    twoHands.right.push(command('add', 'b'));
    twoHands.left.push(command('add', 'a'));

    expect(oneHand.selection.chosen()).toEqual(new Set(['a', 'b']));
    expect(reversed.selection.chosen()).toEqual(new Set(['a', 'b']));
    expect(twoHands.selection.chosen()).toEqual(new Set(['a', 'b']));
  });

  it('removes names, and replaces the whole set', () => {
    const { selection, left } = bench('a', 'b', 'c');

    left.push(command('remove', 'b', 'z'));
    expect(selection.chosen()).toEqual(new Set(['a', 'c']));

    left.push(command('replace', 'x'));
    expect(selection.chosen()).toEqual(new Set(['x']));

    left.push(command('replace'));
    expect(selection.chosen()).toEqual(new Set());
  });

  it('is written with once grips, so select never holds it', () => {
    const { selection, left } = bench();

    left.push(command('add', 'a'));

    expect(selection.holder()).toBeUndefined();
  });

  it('refuses the grips of a displacement instrument', () => {
    const m = createMachine();
    const selection = createSelection(m, createRouter(m), 'selection', new Set());
    const inputs = m.pushChannel<DisplacementFeed>('inputs');
    const hand = pickUp(m, 'hand', displacementInstrument(displace), displacementGrip, from(m, inputs), [selection]);

    expect(hand.bound).toEqual([]);
    expect(hand.refused.map(({ verdict }) => verdict.ok === false && verdict.reason)).toEqual(['type-mismatch']);
  });

  it('types its commands', () => {
    expect(selectionCommandType.is(command('add', 'a'))).toBe(true);
    expect(selectionCommandType.is({ kind: 'toggle', names: new Set(['a']) })).toBe(false);
    expect(selectionCommandType.is({ kind: 'add', names: ['a'] })).toBe(false);
  });
});
