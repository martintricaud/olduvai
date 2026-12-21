/** The image as a constrained substrate: five properties of the pixels, and the average brightness. */
import { constrainedSubstrate, opaqueType, Range, type Machine, type Router } from "../../src/index";
import type { Key, Pixels } from "./app";
import { Field, meanOf, shownAverage, type Numbers } from "./field";

export const KEYS: Key[] = ["x", "y", "bright", "sat", "hue"];
const fieldType = opaqueType<Numbers>("field", (v): v is Numbers => v instanceof Float64Array);

export const createImage = (m: Machine, router: Router, pixels: Pixels) => {
  const group = constrainedSubstrate<any>(m, router, "image", { ...pixels, average: meanOf(pixels.bright) }, {
    allowed: { ...Object.fromEntries(KEYS.map((k) => [k, new Field()])), average: new Range(0, 255) },
    rules: [shownAverage("average", "bright")],
    stay: { average: -1 }, // computed from the brightness, unless something holds it
    groups: { pixels: KEYS }, types: Object.fromEntries(KEYS.map((k) => [k, fieldType])),
  });
  const held = () => group.links().includes("hold"), average = () => group.current().average as number;
  const hold = (on: boolean) => { const at = average(); if (on) group.link({ id: "hold", strength: Infinity, rules: [{ id: "hold", on: ["average"], narrow: () => [Range.only(at)] }] }); else group.unlink("hold"); };
  return {
    targets: [group.targets.pixels!], held, average, hold, gap: group.gap, refused: group.refused, holder: () => group.holder("pixels"),
    pixels: () => group.current() as unknown as Pixels,
    /** Shows other pixels. A held average takes their average, otherwise it would contradict them. */
    show: (next: Pixels) => { const was = held(); if (was) hold(false); group.put(Object.fromEntries(KEYS.map((k) => [k, next[k]]))); if (was) hold(true); },
  };
};
