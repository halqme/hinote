import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const repo = resolve(import.meta.dir, "..");

async function tempDir() {
  const scratch = join(import.meta.dir, "../.tmp");
  await mkdir(scratch, { recursive: true });
  return mkdtemp(join(scratch, "hinote-"));
}

// Each line under @ts-expect-error must be a type error, or tsc reports the
// unused directive; every other line must compile. So a value that renders
// wrong in silence (a misspelled alignment, a tag that does not exist, a
// length without its unit) stops the author before the slide does.
test("layout values, step tags, gaps, and slides that would render wrong are type errors", async () => {
  const dir = await tempDir();
  try {
    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ESNext",
          module: "Preserve",
          moduleResolution: "bundler",
          jsx: "react-jsx",
          jsxImportSource: "hono/jsx",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          // @hinotejs/core's source imports with .ts and takes its shared types
          // from the workspace.
          allowImportingTsExtensions: true,
          types: ["bun"],
          paths: {
            "@hinotejs/core": [relative(dir, join(repo, "src/index.ts"))],
            "@hinotejs/shared": [
              relative(dir, join(repo, "../shared/src/index.ts")),
            ],
            "@hinotejs/types": [
              relative(dir, join(repo, "../types/index.d.ts")),
            ],
          },
        },
        files: ["deck.tsx"],
      }),
    );
    await writeFile(
      join(dir, "deck.tsx"),
      `import {
  Column,
  Grid,
  Row,
  Play,
  Step,
  Hinote,
  type AnyHinote,
  type LayoutProps,
} from "@hinotejs/core";
export default new Hinote().slide(() => (
  <Column gap={2} align="center" justify="space-between">
    <Row gap="1.5rem" align="start" />
    <Grid gap="var(--space)" columns={3} />
    <Row gap="calc(1rem + 2px)" justify="end" />
    <ul>
      <Step as="li">a</Step>
    </ul>
    <Play as="section" count={2} />
    {/* @ts-expect-error not an alignment */}
    <Row align="centre" />
    {/* @ts-expect-error not a justification */}
    <Row justify="middle" />
    {/* @ts-expect-error not an HTML element */}
    <Step as="lii">b</Step>
    {/* @ts-expect-error a length without its unit */}
    <Column gap="2" />
  </Column>
));

const part = new Hinote({ section: "Part" })
  .slide(<h1>JSX as it is</h1>)
  .slide({ title: "Titled" }, (slide) => <h2>{slide.title}</h2>);
const talk = new Hinote({ document: { title: "Talk", aspect: "4:3" } })
  .slide(part)
  .slide(async () => <p>{await Promise.resolve("later")}</p>)
  .slide(
    <>
      <p>a</p>
      <p>b</p>
    </>,
  );
// Any Hinote, whatever its env.
const decks: AnyHinote[] = [talk, part];
// @ts-expect-error a misspelled document option
new Hinote({ document: { titel: "Talk" } });
// @ts-expect-error title belongs in document
new Hinote({ title: "Talk" });
// @ts-expect-error text is not an element
talk.slide("Hello");
// @ts-expect-error several elements go in a fragment
talk.slide([<p>a</p>, <p>b</p>]);
// @ts-expect-error a section is the Hinote's
talk.slide({ section: "Part" }, <p>x</p>);
// @ts-expect-error options come first
talk.slide(<p>x</p>, { title: "x" });

// A layout name is one the Hinote registered, in the order of the chain.
const Titled = ({ children, slide }: LayoutProps) => (
  <main>
    <h1>{slide.title}</h1>
    {children}
  </main>
);
const laid = new Hinote()
  .layout("title", Titled)
  .layout("default", Titled)
  .slide({ layout: "title" }, <p>x</p>)
  .slide({ layout: false }, <p>x</p>);
// @ts-expect-error a layout no .layout() registered
laid.slide({ layout: "titel" }, <p>x</p>);
// @ts-expect-error a Hinote that declares no layouts names none
new Hinote().slide({ layout: "title" }, <p>x</p>);
// A nested Hinote declares the layouts it gets from the one around it.
const layouts = { title: Titled };
type Layouts = typeof layouts;
const chapter = new Hinote<{ Layouts: Layouts }>().slide(
  { layout: "title" },
  <p>x</p>,
);
laid.slide(chapter);
// The rest of the env is Hono's.
new Hinote<{ Bindings: { NAME: string } }>().get("/name", (c) =>
  c.text(c.env.NAME),
);
`,
    );
    const run = Bun.spawnSync(
      ["bun", "x", "tsc", "-p", "tsconfig.json", "--pretty", "false"],
      { cwd: dir, stdout: "pipe", stderr: "pipe" },
    );
    expect(`${run.stdout.toString()}${run.stderr.toString()}`).toBe("");
    expect(run.exitCode).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
