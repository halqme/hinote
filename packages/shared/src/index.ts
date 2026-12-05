import type { HinoteErrorLike } from "@hinotejs/types";

// The error a @hinotejs/* package throws. hinote reports an error with this
// name as its own, message and hint included, without the package importing
// hinote. `code` names the package, such as "d2".
export class PackageError extends Error implements HinoteErrorLike {
  override readonly name = "HinoteError";

  constructor(
    message: string,
    readonly code: string,
    readonly hint?: string,
  ) {
    super(message);
  }
}

// Source written inside a template literal carries the indentation of the JSX
// around it. Drop blank lines at both ends and the indentation every line shares.
export function dedent(source: string): string {
  const lines = source.replace(/\t/g, "  ").split("\n");
  while (lines.length > 0 && lines[0]?.trim() === "") lines.shift();
  while (lines.length > 0 && lines.at(-1)?.trim() === "") lines.pop();
  const indent = Math.min(
    ...lines
      .filter((line) => line.trim() !== "")
      .map((line) => line.length - line.trimStart().length),
  );
  return lines.map((line) => line.slice(indent)).join("\n");
}

// The source of a component that takes it as `code` or as text children, or
// undefined when it has neither.
export function sourceOf(props: {
  code?: string;
  children?: string | string[];
}): string | undefined {
  return (
    props.code ??
    (Array.isArray(props.children) ? props.children.join("") : props.children)
  );
}

export function escapeAttribute(value: string): string {
  return value.replace(/[&"<>]/g, (char) => `&#${char.charCodeAt(0)};`);
}

// FNV-1a. Short and stable: the same text always gives the same hash, so two
// diagrams on one page get different ids and a diagram keeps its id.
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}
