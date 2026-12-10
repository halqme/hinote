import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { problemsInSource } from "../src/cli/conventions.ts";
import { cli, deckSource, inTempDir } from "./support.ts";

test("a deck flattened into slides is reported, and a render is not", () => {
  const flat = problemsInSource(
    deckSource(`const parts = [new Hinote()];
const app = new Hinote();
app.slide(parts.flatMap((slide) => slide.slides));
export default app;`),
    "deck.tsx",
  );
  expect(flat.map((problem) => problem.code)).toEqual(["flattened-deck"]);
  expect(flat[0]?.hint).toContain("app.slide(section)");

  const named = problemsInSource(
    deckSource(`const parts = [new Hinote()];
const slides = parts.map((part) => part.slides).flat();
export default new Hinote().slide(<h1>Title</h1>).slide(slides);`),
    "deck.tsx",
  );
  expect(named.map((problem) => problem.code)).toEqual(["flattened-deck"]);

  const nested = problemsInSource(
    deckSource(`const parts = [new Hinote()];
export default new Hinote().slide(new Hinote().slide(parts.flat()));`),
    "deck.tsx",
  );
  expect(nested.map((problem) => problem.code)).toEqual(["flattened-deck"]);

  const registered = problemsInSource(
    deckSource(`import part from "./part.tsx";
const items = ["a", "b"];
const app = new Hinote().slide(part);
items.forEach((item) => app.slide(<p>{item}</p>));
for (const item of items.map((item) => item.toUpperCase()))
  app.slide({ title: item }, (slide) => <h1>{slide.title}</h1>);
export default app;`),
    "deck.tsx",
  );
  expect(registered).toEqual([]);

  const data = problemsInSource(
    deckSource(`const rows = [{ n: 1 }];
export default new Hinote().slide(
  <svg>{rows.map((row) => <rect data-n={row.n} />)}</svg>,
);`),
    "deck.tsx",
  );
  expect(data).toEqual([]);
});

test("a deck flattened through a spread, a chain, or a binding is reported where it is read", () => {
  for (const [body, read] of [
    ["app.slide(...parts.flat());", "an array built with .flat()"],
    [
      "app.slide(parts.flatMap((part) => part.slides).filter(Boolean));",
      "an array built with .flatMap()",
    ],
    ["app.slide([...parts.flat()]);", "an array built with .flat()"],
    [
      "const slides = parts.flat();\nconst all = [...slides];\napp.slide(...all);",
      `"all", built with .flat()`,
    ],
  ]) {
    const problems = problemsInSource(
      deckSource(`const parts = [new Hinote()];
const app = new Hinote();
${body}
export default app;`),
      "deck.tsx",
    );
    expect(problems.map((problem) => problem.message)).toEqual([
      expect.stringContaining(`.slide() receives ${read}.`),
    ]);
  }
});

test("an array a slide passes to a component is data, not a flattened deck", () => {
  const preamble = `const rows = [{ tool: "a", n: 1 }, { tool: "b", n: 2 }];
const chart = (count: number) => rows.slice(0, count);
const Chart = (props: { steps: unknown[]; children?: unknown }) => <div />;`;
  for (const body of [
    `${preamble}
export default new Hinote().slide(<Chart steps={[1, 2].map(chart)} />);`,
    `${preamble}
const steps = [1, 2].map(chart);
export default new Hinote().slide(<Chart steps={steps} />);`,
    `${preamble}
const names = rows.map((row) => row.tool);
export default new Hinote().slide(<p>{names.join(", ")}</p>);`,
    `${preamble}
const slide = <Chart steps={[1, 2].map(chart)} />;
export default new Hinote().slide({ title: "Data" }, slide);`,
  ]) {
    expect(problemsInSource(deckSource(body), "deck.tsx")).toEqual([]);
  }
});

test("a .map on a later binding is not blamed on a slide with embedded expressions", () => {
  for (const body of [
    `<pre>{"B > Z"}</pre>`,
    `<p class={tone}>text</p>`,
    "`${title}`",
  ]) {
    const problems = problemsInSource(
      deckSource(`const a = new Hinote().slide(() => (${body}));
const b = [1].map((x) => x);
export default new Hinote().slide(a);`),
      "deck.tsx",
    );
    expect(problems).toEqual([]);
  }
});

test("hinote outside a client file is reported, including a reference that would type it everywhere", () => {
  const used = problemsInSource(
    deckSource(
      `export default new Hinote().slide(() => <p>{hinote.role}</p>);`,
    ),
    "deck.tsx",
  );
  expect(used.map((problem) => problem.code)).toEqual(["browser-global"]);
  expect(used[0]?.message).toContain("deck.tsx:");

  const mentioned = problemsInSource(
    deckSource(`// hinote.send is for the browser
export default new Hinote().slide(() => <p>hinote.send</p>);`),
    "deck.tsx",
  );
  expect(mentioned).toEqual([]);

  // hinote/client and the @hinotejs/core/client it re-exports.
  for (const types of ["hinote/client", "@hinotejs/core/client"]) {
    const referenced = problemsInSource(
      `/// <reference types="${types}" />\n${deckSource(`export default new Hinote().slide(<p>ok</p>);`)}`,
      "deck.tsx",
    );
    expect(referenced.map((problem) => problem.code)).toEqual([
      "browser-global",
    ]);
  }

  const client = problemsInSource(
    `/// <reference types="hinote/client" />\nhinote.role\n`,
    "widget.client.tsx",
  );
  expect(client).toEqual([]);
});

// JSX in a prop after a closed sibling once sent the check into a loop it
// never left, depending on how the prop's text ended.
test("JSX in a prop is read as JSX whatever its text ends with", () => {
  for (const footer of [
    "<p>2020</p>",
    "<p>x2020</p>",
    "<p>凡例</p>",
    "<p>{n}</p>",
    "<span can>{n}</span>",
  ]) {
    const problems = problemsInSource(
      deckSource(`const n = 1;
export default new Hinote()
.slide(() => (
    <div>
      <p>lead</p>
      <section title={${footer}}>
        <p>body</p>
      </section>
    </div>
  ));`),
      "deck.tsx",
    );
    expect(problems).toEqual([]);
  }

  const handler = problemsInSource(
    deckSource(`export default new Hinote().slide(() => (
  <div><p>lead</p><section title={<button onClick={() => {}}>2020</button>} /></div>
));`),
    "deck.tsx",
  );
  expect(handler.map((problem) => problem.message)).toEqual([
    "deck.tsx:3: <button onClick> is on a slide, where it never runs.",
  ]);
});

// Both are inert on a slide, which renders once on the server; a client file
// is where they belong, and a component's own on* prop is its business.
test("an event handler or a state hook on a slide is reported, and not in a client file", () => {
  const slide = problemsInSource(
    deckSource(`import { useState } from "hono/jsx";
const Counter = (props: { onPick: () => void }) => <b />;
export default new Hinote().slide(() => {
  const [n] = useState(0);
  return <div><button onClick={() => alert(n)}>+</button><Counter onPick={() => {}} /></div>;
});`),
    "slides/counter.tsx",
  );
  expect(slide.map((problem) => problem.code)).toEqual([
    "server-handler",
    "server-hook",
  ]);
  expect(slide[0]?.message).toContain("<button onClick>");
  expect(slide[0]?.hint).toContain("*.client.tsx");
  expect(slide[1]?.message).toContain("useState");

  const signals = problemsInSource(
    deckSource(`import { signal, type Signal } from "hono/jsx/signal";
export default new Hinote().slide(() => {
  const n: Signal<number> = signal(0);
  return <p>{n}</p>;
});`),
    "slides/count.tsx",
  );
  expect(signals.map((problem) => problem.message)).toEqual([
    'slides/count.tsx:2: a slide file imports signal from "hono/jsx/signal", which never update a slide.',
  ]);

  const client = problemsInSource(
    `import { useState } from "hono/jsx/dom";
const [n] = useState(0);
export const B = () => <button onClick={() => n}>+</button>;`,
    "counter.client.tsx",
  );
  expect(client).toEqual([]);

  // A type import and hooks that do not change the page are fine.
  const quiet = problemsInSource(
    deckSource(`import { useContext, type FC } from "hono/jsx";
import type { useState } from "hono/jsx";
export default new Hinote().slide(() => <p onclick="x">a</p>);`),
    "deck.tsx",
  );
  expect(quiet).toEqual([]);
});

test("check exits 1 with the code and the hint, and follows a local import", () =>
  inTempDir(async (dir) => {
    await mkdir(join(dir, "sections"));
    await writeFile(
      join(dir, "sections/open.tsx"),
      deckSource(`const extra = new Hinote().slide(() => <p>extra</p>);
const parts = [{ slides: [extra] }];
export const open = new Hinote().slide(parts.flatMap((part) => part.slides));`),
    );
    await writeFile(
      join(dir, "deck.tsx"),
      `import { open } from "./sections/open.tsx";
${deckSource(`export default new Hinote().slide(open);`)}`,
    );
    const proc = Bun.spawn(["bun", cli, "check", "--json"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(1);
    const report = JSON.parse(stdout);
    expect(report.ok).toBe(false);
    // The array fails when the deck loads, and the source says why.
    expect(report.data.problems).toEqual([
      expect.objectContaining({
        code: "slide-shape",
        hint: expect.stringContaining("app.slide(section)"),
      }),
      expect.objectContaining({
        code: "flattened-deck",
        hint: expect.stringContaining("app.slide(section)"),
      }),
    ]);
    expect(report.data.problems[1].message).toContain("sections/open.tsx");
  }));
