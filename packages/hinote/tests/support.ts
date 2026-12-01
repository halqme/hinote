import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

export const cli = resolve(import.meta.dir, "../src/cli.ts");
export const api = resolve(import.meta.dir, "../../core/src/index.ts");

// A deck file that imports Hinote from this checkout.
export function deckSource(body: string): string {
  return `import { Hinote } from ${JSON.stringify(api)}\n${body}\n`;
}

// Runs the hinote CLI from this checkout in `cwd`.
export async function run(
  args: string[],
  cwd: string,
  env: Record<string, string | undefined> = {},
) {
  const proc = Bun.spawn(["bun", cli, ...args], {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

export async function tempDir(): Promise<string> {
  const scratch = join(import.meta.dir, "../.tmp");
  await mkdir(scratch, { recursive: true });
  return mkdtemp(join(scratch, "hinote-"));
}

// Runs `use` in a new directory under .tmp and removes it afterwards.
export async function inTempDir<T>(
  use: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await tempDir();
  try {
    return await use(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// The code of each file a one-file page carries in its import map, once.
export function inlinedCode(html: string): string {
  const map = /<script type="importmap">(.*?)<\/script>/s.exec(html)?.[1];
  const imports: Record<string, string> = map
    ? (JSON.parse(map) as { imports: Record<string, string> }).imports
    : {};
  return [...new Set(Object.values(imports))]
    .map((url) =>
      Buffer.from(
        url.replace(/^data:text\/javascript;base64,/, ""),
        "base64",
      ).toString(),
    )
    .join("\n");
}
