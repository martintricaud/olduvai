/**
 * Type: the instrument that writes a text to the element under the pointer.
 * It holds the text the user has typed. A press on an element sends that text to the element's
 * container, in a `write` command; the element decides what the text means to it.
 */
import { NO_MARKS } from './container';
import type { ContainerCommand, Hit, Marks } from './container';
import type { Instrument } from './instrument';
import { ABSENT, present } from './machine';
import type { Addressed, Grip } from './substrate';

export type TypeInput =
  | { readonly kind: 'character'; readonly of: string }
  /** Removes the last character. */
  | { readonly kind: 'erase' }
  /** Removes every character. */
  | { readonly kind: 'clear' }
  | { readonly kind: 'move' | 'down'; readonly hit: Hit | undefined; readonly x: number; readonly y: number };

/**
 * `x` and `y` are the pointer on the page, where the text is shown. `over` is the hit on an element
 * under the pointer. `written` is true from a press that sent the text until the text changes.
 */
export type TypeAttrs = {
  readonly text: string;
  readonly written: boolean;
  readonly x: number;
  readonly y: number;
  readonly over: Hit | undefined;
};

const onElement = (hit: Hit | undefined): Hit | undefined => (hit?.element === undefined ? undefined : hit);

/**
 * Type. After a press that sent the text, the text stays, so that it can be sent to another element;
 * the next character then replaces it.
 */
export const typeInstrument: Instrument<TypeInput, TypeAttrs, Addressed<Grip<ContainerCommand>>> = {
  initial: { text: '', written: false, x: 0, y: 0, over: undefined },
  transfer: (input, attrs) => {
    switch (input.kind) {
      case 'character':
        return [{ ...attrs, text: attrs.written ? input.of : attrs.text + input.of, written: false }, ABSENT];
      case 'erase':
        return [{ ...attrs, text: attrs.text.slice(0, -1), written: false }, ABSENT];
      case 'clear':
        return [{ ...attrs, text: '', written: false }, ABSENT];
      case 'move':
        return [{ ...attrs, x: input.x, y: input.y, over: onElement(input.hit) }, ABSENT];
      case 'down': {
        const over = onElement(input.hit);
        const next = { ...attrs, x: input.x, y: input.y, over };
        if (over?.element === undefined || attrs.text === '') return [next, ABSENT];
        return [
          { ...next, written: true },
          present({ to: over.container, effect: { kind: 'once', command: { kind: 'write', id: over.element, text: attrs.text } } }),
        ];
      }
    }
  },
};

/** The element that a press would write to. */
export const marksOfType = (attrs: TypeAttrs): Marks =>
  attrs.over === undefined ? NO_MARKS : { ...NO_MARKS, container: attrs.over.container, hovered: attrs.over.element };

/** Whether the instrument holds a text. */
export const typeEngaged = (attrs: TypeAttrs): boolean => attrs.text !== '';
