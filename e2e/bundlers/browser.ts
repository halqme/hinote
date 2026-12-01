// Headless Chrome over the DevTools Protocol, for the test: open a page,
// press keys as a person would, and wait for what the page shows.
import { getChromePath, launch } from "chrome-launcher";
import CDP from "chrome-remote-interface";

export function chromeInstalled(): boolean {
  try {
    return getChromePath() !== "";
  } catch {
    return false;
  }
}

export type Page = {
  // Loads the URL afresh, even when only its hash differs from this page's.
  open(url: string): Promise<void>;
  press(key: "ArrowRight"): Promise<void>;
  // The value of an expression in the page.
  read(expression: string): Promise<unknown>;
  // Waits until the expression is true, polling every 50 ms for up to ten
  // seconds.
  until(expression: string): Promise<void>;
  // Waits until the expression's value differs from `from`, if given, then
  // holds still for `quiet` ms, as an animation does once it has finished,
  // and returns it.
  settled(expression: string, from?: unknown, quiet?: number): Promise<unknown>;
  // The uncaught errors the page has thrown.
  readonly errors: string[];
};

const KEY_CODES = { ArrowRight: 39 } as const;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function withPage<T>(use: (page: Page) => Promise<T>): Promise<T> {
  const chrome = await launch({
    chromeFlags: ["--headless=new", "--window-size=1920,1080"],
  });
  const client = await CDP({ port: chrome.port });
  try {
    const { Page, Runtime, Input } = client;
    await Promise.all([Page.enable(), Runtime.enable()]);
    const errors: string[] = [];
    Runtime.exceptionThrown(({ exceptionDetails }) => {
      errors.push(
        exceptionDetails.exception?.description ?? exceptionDetails.text,
      );
    });
    const value = async (expression: string) => {
      const { result, exceptionDetails } = await Runtime.evaluate({
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.text);
      return result.value as unknown;
    };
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
    const navigate = async (url: string) => {
      const loaded = Page.loadEventFired();
      await Page.navigate({ url });
      await loaded;
    };
    return await use({
      errors,
      async open(url) {
        await navigate("about:blank");
        await navigate(url);
      },
      async press(key) {
        for (const type of ["keyDown", "keyUp"] as const)
          await Input.dispatchKeyEvent({
            type,
            key,
            code: key,
            windowsVirtualKeyCode: KEY_CODES[key],
          });
      },
      read: value,
      async until(expression) {
        await poll(Boolean, expression);
      },
      async settled(expression, from, quiet = 300) {
        const json = (v: unknown) => JSON.stringify(v);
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
    });
  } finally {
    await client.close();
    chrome.kill();
  }
}
