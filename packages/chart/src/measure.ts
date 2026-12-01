import type { ChartTextMeasurer } from "@tanstack/charts";

// Text widths by character, the same on the server and in the page. The
// margins around the axes follow the labels' widths, so the page lays the
// chart out exactly as the server drew it, and nothing shifts when the page
// takes the chart over. A guess per character, not the font's metrics: a
// server has no fonts to measure, and TanStack measures this way there too.
function em(character: string): number {
  if (/\s/u.test(character)) return 0.33;
  if (/[ilI1|!.,:;'`]/u.test(character)) return 0.28;
  if (/[mwMW@#%&]/u.test(character)) return 0.9;
  if (/[A-Z]/u.test(character)) return 0.64;
  if (/[0-9]/u.test(character)) return 0.56;
  return (character.codePointAt(0) ?? 0) > 127 ? 1 : 0.54;
}

export const measureText: ChartTextMeasurer = (text, options) => {
  const size = options.fontSize * options.fontScale;
  let ems = 0;
  let characters = 0;
  for (const character of text) {
    ems += em(character);
    characters += 1;
  }
  const width =
    ems * size + Math.max(0, characters - 1) * options.letterSpacing;
  const x =
    options.anchor === "middle"
      ? -width / 2
      : (options.anchor === "end") !== (options.direction === "rtl")
        ? -width
        : 0;
  const y =
    options.baseline === "middle"
      ? -size / 2
      : options.baseline === "hanging"
        ? 0
        : -size * 0.8;
  return { x, y, width, height: size };
};
