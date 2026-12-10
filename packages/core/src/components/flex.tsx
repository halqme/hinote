import type { Child } from "hono/jsx";

import { HinoteError } from "../errors.ts";

// Where items sit across the row or column (align-items).
export type Align =
  | "start"
  | "center"
  | "end"
  | "stretch"
  | "baseline"
  | "flex-start"
  | "flex-end";
// How the row or column spreads its items (justify-content).
export type Justify =
  | "start"
  | "center"
  | "end"
  | "space-between"
  | "space-around"
  | "space-evenly"
  | "flex-start"
  | "flex-end";
type Unit =
  | "px"
  | "rem"
  | "em"
  | "%"
  | "ch"
  | "lh"
  | "vw"
  | "vh"
  | "vmin"
  | "vmax"
  | "cqw"
  | "cqh";
// A number counts the theme's spacing unit; a string is a CSS length with
// its unit, or a function such as var() or calc(). A bare "2" is not a
// length, and CSS would drop it.
export type Gap =
  | number
  | `${number}${Unit}`
  | `${"var" | "calc" | "min" | "max" | "clamp"}(${string})`;

// Row, Column, and Center: flex boxes whose props set gap and alignment.
export type FlexProps = {
  gap?: Gap;
  align?: Align;
  justify?: Justify;
  // Added after the component's own class, such as `hinote-row grow`.
  class?: string;
  children?: Child;
};

function cssToken(value: string, label: string): string {
  // Control characters are what this rejects.
  // oxlint-disable-next-line no-control-regex
  if (value.trim() === "" || /[<>;{}]|[\u0000-\u001f]/.test(value)) {
    throw new HinoteError(
      `${label} must be a CSS value without braces or semicolons.`,
    );
  }
  return value;
}

export function gapValue(gap: string | number | undefined): string | undefined {
  if (gap === undefined) return undefined;
  if (typeof gap === "number") {
    if (!Number.isFinite(gap))
      throw new HinoteError("gap must be a finite number or a CSS length.");
    return `calc(var(--hinote-space-unit) * ${gap})`;
  }
  // CSS drops a length without a unit, and the items touch.
  if (/^\s*-?[\d.]+\s*$/.test(gap))
    throw new HinoteError(`gap="${gap}" has no unit.`, {
      code: "gap",
      hint: `Write gap={${gap.trim()}} for steps of the spacing unit, or a length such as gap="${gap.trim()}rem".`,
    });
  return cssToken(gap, "gap");
}

// Props become CSS variables on the element. The real flex rules live on
// `.hinote-row` / `.hinote-column` / `.hinote-center` in `@layer hinote`, so
// deck CSS in a later layer can override gap, alignment, and width without
// `!important`.
function flexVars(props: FlexProps): Record<string, string> | undefined {
  const style: Record<string, string> = {};
  const gap = gapValue(props.gap);
  if (gap !== undefined) style["--hinote-gap"] = gap;
  if (props.align !== undefined)
    style["--hinote-align"] = cssToken(props.align, "align");
  if (props.justify !== undefined)
    style["--hinote-justify"] = cssToken(props.justify, "justify");
  return Object.keys(style).length > 0 ? style : undefined;
}

function classNames(base: string, extra: string | undefined): string {
  return extra ? `${base} ${extra}` : base;
}

export function Column(props: FlexProps) {
  return (
    <div
      class={classNames("hinote-column", props.class)}
      style={flexVars(props)}
    >
      {props.children}
    </div>
  );
}

export function Row(props: FlexProps) {
  return (
    <div class={classNames("hinote-row", props.class)} style={flexVars(props)}>
      {props.children}
    </div>
  );
}

export function Center(props: FlexProps) {
  return (
    <div
      class={classNames("hinote-center", props.class)}
      style={flexVars(props)}
    >
      {props.children}
    </div>
  );
}
