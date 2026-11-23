import { describe, expect, it } from 'vitest';
import { NO_MARKS, containerCommandType, containerSubstrate } from '../src/container';
import type { Hit } from '../src/container';
import { lifecycleViolations } from '../src/instrument';
import { createMachine } from '../src/machine';
import { createRouter } from '../src/routing';
import { from } from '../src/signal';
import { gripType, pickUp } from '../src/substrate';
import { marksOfType, typeEngaged, typeInstrument } from '../src/type-instrument';
import type { TypeAttrs, TypeInput } from '../src/type-instrument';

const hit = (container: string, element: string | undefined): Hit => ({
  container,
  kinds: [],
  element,
  place: { x: 0, y: 0, index: undefined },
});

const typed = (text: string): TypeInput[] => [...text].map((of) => ({ kind: 'character', of }));
const press = (on: Hit | undefined): TypeInput => ({ kind: 'down', hit: on, x: 40, y: 50 });

/** The state after `inputs`, and the effects they produced. */
const after = (inputs: readonly TypeInput[]) => {
  let attrs: TypeAttrs = typeInstrument.initial;
  const sent: unknown[] = [];
  for (const input of inputs) {
    const [next, effect] = typeInstrument.transfer(input, attrs);
    attrs = next;
    if (effect.present) sent.push(effect.value);
  }
  return { attrs, sent };
};

describe('typeInstrument', () => {
  it('adds characters, removes the last one, and removes them all', () => {
    expect(after(typed('25 0')).attrs.text).toBe('25 0');
    expect(after([...typed('250'), { kind: 'erase' }]).attrs.text).toBe('25');
    expect(after([...typed('250'), { kind: 'clear' }]).attrs.text).toBe('');
    expect(after([{ kind: 'erase' }]).attrs.text).toBe('');
  });

  it('sends one write to the container of the element pressed', () => {
    const { sent, attrs } = after([...typed('250'), press(hit('numbers', 'agents'))]);

    expect(sent).toEqual([
      { to: 'numbers', effect: { kind: 'once', command: { kind: 'write', id: 'agents', text: '250' } } },
    ]);
    expect(attrs.text).toBe('250');
  });

  it('sends nothing for a press on no element, or with no text', () => {
    expect(after([...typed('250'), press(undefined)]).sent).toEqual([]);
    expect(after([...typed('250'), press(hit('numbers', undefined))]).sent).toEqual([]);
    expect(after([press(hit('numbers', 'agents'))]).sent).toEqual([]);
  });

  it('keeps the text after a write, and replaces it at the next character', () => {
    const written = [...typed('250'), press(hit('numbers', 'agents'))];

    expect(after([...written, press(hit('numbers', 'width'))]).sent.length).toBe(2);
    expect(after([...written, ...typed('12')]).attrs.text).toBe('12');
    expect(after([...written, { kind: 'erase' }, ...typed('7')]).attrs.text).toBe('257');
  });

  it('follows the pointer, and marks the element under it', () => {
    const { attrs } = after([{ kind: 'move', hit: hit('layers', '3'), x: 12, y: 34 }]);

    expect([attrs.x, attrs.y]).toEqual([12, 34]);
    expect(marksOfType(attrs)).toEqual({ ...NO_MARKS, container: 'layers', hovered: '3' });
    expect(marksOfType(after([{ kind: 'move', hit: hit('layers', undefined), x: 0, y: 0 }]).attrs)).toBe(NO_MARKS);
  });

  it('can take a text and lose it from every state', () => {
    const violations = lifecycleViolations(typeInstrument, {
      inputs: [...typed('1'), { kind: 'erase' }, { kind: 'clear' }, press(hit('numbers', 'agents')), press(undefined)],
      engaged: typeEngaged,
      depth: 4,
    });

    expect(violations).toEqual({ cannotEngage: [], cannotRelease: [] });
  });
});

describe('a container whose elements carry a text', () => {
  type Row = { readonly id: string; readonly label: string };

  const shelf = (written?: (row: Row, text: string) => Row) => {
    const m = createMachine();
    const router = createRouter(m);
    const rows = containerSubstrate<Row>(
      m,
      router,
      'rows',
      [
        { id: 'a', label: 'One' },
        { id: 'b', label: 'Two' },
      ],
      (_kind, _place, id) => ({ id, label: '' }),
      (row) => row.id,
      undefined,
      written,
    );
    const inputs = m.pushChannel<TypeInput>('type:inputs');
    pickUp(m, 'type', typeInstrument, gripType(containerCommandType), from(m, inputs), [rows]);
    return { rows, inputs };
  };

  it('writes the text to the element named', () => {
    const { rows, inputs } = shelf((row, text) => ({ ...row, label: text }));

    for (const input of [...typed('Sky'), press(hit('rows', 'b'))]) inputs.push(input);

    expect(rows.items()).toEqual([
      { id: 'a', label: 'One' },
      { id: 'b', label: 'Sky' },
    ]);
  });

  it('ignores a write when its elements carry no text', () => {
    const { rows, inputs } = shelf();

    for (const input of [...typed('Sky'), press(hit('rows', 'b'))]) inputs.push(input);

    expect(rows.items()[1].label).toBe('Two');
  });
});
