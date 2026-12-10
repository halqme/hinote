// A headless browser driven by agent-browser, for the test: open a page,
// press keys as a person would, and wait for what the page shows.
// agent-browser finds a Chrome, or installs one with `agent-browser install`.
import { join } from "node:path";

export type Page = {
  // Loads the URL afresh, even when only its hash differs from this page's.
  open(url: string): Promise<void>;
  press(key: "ArrowRight"): Promise<void>;
  // Moves the mouse onto the page, which shows the controls that wait for
  // it, then clicks the element the selector finds.
  click(selector: string): Promise<void>;
  // The value of an expression in the page.
  read(expression: string): Promise<unknown>;
  // Waits until the expression is true, for up to ten seconds.
  until(expression: string): Promise<void>;
  // Waits until the expression's value differs from `from`, if given, then
  // holds still for `quiet` ms, as an animation does once it has finished,
  // and returns it.
  settled(expression: string, from?: unknown, quiet?: number): Promise<unknown>;
  // The uncaught errors the pages have thrown since it was last asked.
  errors(): Promise<string[]>;
};

const BIN = join(import.meta.dir, "node_modules/.bin/agent-browser");
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function withPage<T>(use: (page: Page) => Promise<T>): Promise<T> {
  const session = `hinote-e2e-${process.pid}`;
  // One command in this test's own browser session; what it answers.
  const run = async (...args: string[]) => {
    const proc = Bun.spawn([BIN, "--session", session, "--json", ...args], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const reply: unknown = JSON.parse(out || "null");
    if (!isRecord(reply) || reply.success !== true || !isRecord(reply.data))
      throw new Error(
        `agent-browser ${args.join(" ")}: ${isRecord(reply) ? String(reply.error) : err || out}`,
      );
    return reply.data;
  };
  const value = async (expression: string) =>
    (await run("eval", expression)).result;
  const json = (v: unknown) => JSON.stringify(v);
  // Polls every 50 ms until `done`, for up to ten seconds.
  const poll = async (
    done: (value: unknown) => boolean,
    expression: string,
  ) => {
    for (let i = 0; i < 200; i++) {
      const now = await value(expression);
      if (done(now)) return now;
      await pause(50);
    }
    throw new Error(`Timed out waiting for ${expression}`);
  };
  try {
    await run("set", "viewport", "1920", "1080");
    return await use({
      async open(url) {
        await run("open", "about:blank");
        await run("open", url);
      },
      async press(key) {
        await run("press", key);
      },
      async click(selector) {
        await run("mouse", "move", "10", "10");
        await run("click", selector);
      },
      read: value,
      async until(expression) {
        await run("wait", "--fn", expression);
      },
      async settled(expression, from, quiet = 300) {
        let last = await poll((now) => json(now) !== json(from), expression);
        let since = Date.now();
        for (let i = 0; i < 200; i++) {
          await pause(50);
          const now = await value(expression);
          if (json(now) !== json(last)) {
            last = now;
            since = Date.now();
          } else if (Date.now() - since >= quiet) return now;
        }
        throw new Error(`${expression} kept changing`);
      },
      async errors() {
        const { errors } = await run("errors");
        await run("errors", "--clear");
        return Array.isArray(errors)
          ? errors.map((error) =>
              isRecord(error) ? String(error.text) : String(error),
            )
          : [];
      },
    });
  } finally {
    await run("close").catch(() => undefined);
  }
}
