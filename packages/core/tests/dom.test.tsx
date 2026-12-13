import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

// The page runtime in a DOM: keys, steps, the URL, the presenter's toolbar
// and laser, and window.hinote. Each test gets a fresh happy-dom window and a
// page rendered by the deck, then starts the runtime on it.
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { jsx } from "hono/jsx/dom";
import { effect } from "hono/jsx/signal";

import type { HinoteClient } from "../src/client/api.ts";
import { boot } from "../src/client/boot.ts";
import { baseHref } from "../src/client/location.ts";
import type { Sync } from "../src/deck/render.ts";
import {
  type AnyHinote,
  Hinote,
  Link,
  Morph,
  observeSignal,
  Play,
  positionSignal,
  Progress,
  renderInto,
  SectionBar,
  SectionDots,
  States,
  Step,
} from "../src/index.ts";

// The page defines this. Importing @hinotejs/core/client would type it for every file
// in the program, so the test declares it for itself.
declare const hinote: HinoteClient;

// A BroadcastChannel that records what the page posts and lets a test
// deliver messages as if another window sent them.
const channels: FakeChannel[] = [];
class FakeChannel {
  posted: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    channels.push(this);
  }
  postMessage(data: unknown) {
    this.posted.push(JSON.parse(JSON.stringify(data)));
  }
  deliver(data: unknown) {
    this.onmessage?.({ data });
  }
  close() {}
}

const deck = new Hinote()
  .slide({ notes: "first notes" }, () => <p>one</p>)
  .slide({ notes: "second notes" }, () => (
    <ul>
      <Step as="li">a</Step>
      <Step as="li">b</Step>
    </ul>
  ))
  .slide(() => <p>three</p>);

// The page a deck answers at `path`, under `mount`, syncing as `sync` says.
async function pageAt(
  from: AnyHinote,
  path: string,
  sync: Sync | undefined,
  mount: string,
): Promise<string | undefined> {
  if (!path.startsWith(mount)) return undefined;
  const route = path.slice(mount.length) || "/";
  const trailing = from.config.document?.trailingSlash === true;
  if (trailing && route !== "/" && !route.endsWith("/")) return undefined;
  if (!trailing && route !== "/" && route.endsWith("/")) return undefined;
  const trimmed = route === "/" ? "" : trailing ? route.slice(0, -1) : route;
  const match = /^(\/presenter)?(?:\/(\d+))?$/.exec(trimmed);
  if (!match || match[2] === "0") return undefined;
  const role = match[1] ? "presenter" : "view";
  const index = match[2] ? Number(match[2]) - 1 : 0;
  if (index >= from.slides.length) return undefined;
  return from.renderSlide(index, role, { base: baseHref(path, route), sync });
}

// The page's own runtime script, which the test starts itself.
const withoutRuntime = (html: string) =>
  html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, (script) =>
    script.includes("data-hinote-script") ? script : "",
  );

// What the page fetched, with the headers it sent.
const fetched: { path: string; purpose: string | null }[] = [];

// Opens a page: the single file when `url` names index.html, else the page
// the deck answers at that path. The page fetches other slides from the deck.
async function open(
  url: string,
  from: AnyHinote = deck,
  sync?: Sync,
  mount = "",
  answer?: (path: string) => Response | undefined,
) {
  const path = new URL(url).pathname;
  const html = path.endsWith("index.html")
    ? await from.render()
    : await pageAt(from, path, sync, mount);
  if (html === undefined) throw new Error(`No page at ${path}`);
  (
    window as unknown as { happyDOM: { setURL(url: string): void } }
  ).happyDOM.setURL(url);
  fetched.length = 0;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const target = new URL(String(input)).pathname;
    fetched.push({
      path: target,
      purpose: new Headers(init?.headers).get("purpose"),
    });
    const custom = answer?.(target);
    if (custom) return custom;
    const page = await pageAt(from, target, sync, mount);
    return page === undefined
      ? new Response("Not Found", { status: 404 })
      : new Response(
          withoutRuntime(page).replace(/<link rel="stylesheet"[^>]*>/, ""),
          {
            headers: { "content-type": "text/html" },
          },
        );
  }) as typeof fetch;
  // The runtime is started by the test, not by the page's own script, and
  // the stylesheet the deck serves is put inline, as happy-dom loads no files.
  const stylesheet = /<link rel="stylesheet" href="([^"]*)"\/>/.exec(html);
  const css = stylesheet
    ? await (await from.request(`/${stylesheet[1]}`)).text()
    : "";
  document.write(
    withoutRuntime(html).replace(
      /<link rel="stylesheet" href="[^"]*"\/>/,
      () => `<style>${css}</style>`,
    ),
  );
  document.close();
  boot();
  await settle();
  return channels.at(-1);
}

// Moves wait for their slide, which the page fetches.
async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

const press = async (key: string) => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key }));
  await settle();
};
const shownSlide = () =>
  document.querySelector<HTMLElement>("#deck .slide.is-active");
const active = () => Number(shownSlide()?.dataset.hinoteSlide ?? 0) - 1;
const hidden = () =>
  [
    ...document.querySelectorAll("#deck .slide.is-active [data-hinote-step]"),
  ].map((el) => el.classList.contains("is-hidden"));
const click = async (action: string) => {
  document
    .querySelector<HTMLElement>(`#hinote-toolbar [data-action="${action}"]`)
    ?.click();
  await settle();
};

beforeEach(() => {
  GlobalRegistrator.register({ url: "http://localhost/" });
  (globalThis as { BroadcastChannel: unknown }).BroadcastChannel = FakeChannel;
  channels.length = 0;
});

afterEach(async () => {
  await GlobalRegistrator.unregister();
});

describe("navigating a page", () => {
  test("keys reveal steps before moving on, and the hash follows the slide and step", async () => {
    await open("http://localhost/index.html#2");
    expect(active()).toBe(1);
    expect(hidden()).toEqual([true, true]);
    await press("ArrowRight");
    expect(hidden()).toEqual([false, true]);
    expect(location.hash).toBe("#2.1");
    await press(" ");
    expect(hidden()).toEqual([false, false]);
    expect(location.hash).toBe("#2.2");
    await press("ArrowRight");
    expect(active()).toBe(2);
    expect(location.hash).toBe("#3");
    await press("ArrowLeft");
    expect(active()).toBe(1);
    expect(hidden()).toEqual([false, false]);
    expect(location.hash).toBe("#2.2");
    await press("Home");
    expect(active()).toBe(0);
    await press("End");
    expect(active()).toBe(2);
  });

  test("a single file opens at the step in the hash", async () => {
    await open("http://localhost/index.html#2.1");
    expect(active()).toBe(1);
    expect(hidden()).toEqual([false, true]);
    expect(location.hash).toBe("#2.1");
  });

  test("a served page holds one slide and fetches the next from its route", async () => {
    await open("http://localhost/");
    expect(document.querySelectorAll("#deck .slide")).toHaveLength(1);
    await press("ArrowRight");
    expect(active()).toBe(1);
    expect(document.querySelectorAll("#deck .slide")).toHaveLength(1);
    expect(location.pathname).toBe("/2");
    expect(location.search).toBe("");
    expect(fetched.map((entry) => entry.path)).toContain("/2");
    // Going back onto a slide reveals every step it turns out to have.
    for (let i = 0; i < 3; i++) await press("ArrowRight");
    expect(active()).toBe(2);
    await press("ArrowLeft");
    expect(active()).toBe(1);
    expect(hidden()).toEqual([false, false]);
    expect(location.search).toBe("?step=2");
    await press("ArrowLeft");
    expect(hidden()).toEqual([false, true]);
    expect(location.search).toBe("?step=1");
    await press("Home");
    expect(location.pathname).toBe("/1");
    expect(location.search).toBe("");
  });

  test("a served page opens at the step in the query", async () => {
    await open("http://localhost/2?step=1");
    expect(active()).toBe(1);
    expect(hidden()).toEqual([false, true]);
    expect(location.pathname).toBe("/2");
    expect(location.search).toBe("?step=1");
  });

  test("the slides either side are fetched ahead, marked as a prefetch", async () => {
    await open("http://localhost/2");
    await new Promise((r) => setTimeout(r, 100));
    expect(fetched).toContainEqual({ path: "/3", purpose: "prefetch" });
    expect(fetched).toContainEqual({ path: "/1", purpose: "prefetch" });
  });

  test("a route that answers with something other than a slide is opened as a page", async () => {
    const left: string[] = [];
    await open("http://localhost/", deck, undefined, "", (path) =>
      path === "/2" ? new Response("Pay first", { status: 402 }) : undefined,
    );
    Object.defineProperty(location, "assign", {
      configurable: true,
      value: (url: string) => left.push(url),
    });
    await press("ArrowRight");
    expect(left).toEqual(["http://localhost/2"]);
    expect(active()).toBe(0);
  });

  test.each([
    ["view", "http://localhost/", "3"],
    ["static", "http://localhost/index.html", "#3"],
  ] as const)(
    "on a %s page, a Link moves to its slide without leaving the page; a modified click is the browser's",
    async (page, url, expected) => {
      const linked = new Hinote()
        .slide(() => (
          <p>
            <Link to="end">to the end</Link>
          </p>
        ))
        .slide(() => <p>middle</p>)
        .slide(new Hinote().slide({ id: "end" }, () => <p>end</p>));
      await open(url, linked);
      const link =
        document.querySelector<HTMLAnchorElement>("a[data-hinote-to]")!;
      expect(link.getAttribute("href")).toBe(expected);

      const modified = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        metaKey: true,
      });
      link.dispatchEvent(modified);
      expect(modified.defaultPrevented).toBe(false);
      expect(active()).toBe(0);

      const plain = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
      });
      link.dispatchEvent(plain);
      await settle();
      expect(plain.defaultPrevented).toBe(true);
      expect(active()).toBe(2);
      expect(page === "static" ? location.hash : location.pathname).toBe(
        page === "static" ? expected : `/${expected}`,
      );
    },
  );

  test("a plain click on a Link with target _blank is left to the browser", async () => {
    await open(
      "http://localhost/",
      new Hinote()
        .slide(() => (
          <Link to="end" target="_blank">
            to the end
          </Link>
        ))
        .slide({ id: "end" }, () => <p>end</p>),
    );
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.querySelector("a[data-hinote-to]")!.dispatchEvent(plain);
    await settle();
    expect(plain.defaultPrevented).toBe(false);
    expect(active()).toBe(0);
  });

  test("a deck mounted under a path finds its slides there", async () => {
    await open("http://localhost/talk/2", deck, undefined, "/talk");
    expect(active()).toBe(1);
    await press("End");
    expect(location.pathname).toBe("/talk/3");
    await press("Home");
    // Not /talk/, which a deck mounted at /talk does not answer.
    expect(location.pathname).toBe("/talk/1");
  });

  test("keys with a modifier are left to the browser", async () => {
    await open("http://localhost/index.html");
    const event = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      metaKey: true,
      cancelable: true,
    });
    document.dispatchEvent(event);
    await settle();
    expect(active()).toBe(0);
    expect(event.defaultPrevented).toBe(false);
  });

  test("a slide's own CSS joins the page when the slide does", async () => {
    const styled = new Hinote()
      .slide(() => <p>plain</p>)
      .slide({ css: ".mine{color:red}" }, () => <p class="mine">x</p>);
    await open("http://localhost/", styled);
    expect(document.querySelector('style[data-hinote-slide="2"]')).toBeNull();
    await press("ArrowRight");
    expect(
      document.querySelector('style[data-hinote-slide="2"]')?.textContent,
    ).toContain(".mine");
    await press("ArrowLeft");
    await press("ArrowRight");
    expect(
      document.querySelectorAll('style[data-hinote-slide="2"]'),
    ).toHaveLength(1);
  });
});

describe("morphing between slides", () => {
  // The browser pairs elements by view-transition-name: it reads the names on
  // the old page when the transition starts and on the new page after the
  // update. The stub records both.
  type Run = { before: string[]; after: string[] };
  const runs: Run[] = [];
  const named = () =>
    [...document.querySelectorAll<HTMLElement>("#deck .slide *")]
      .filter((el) => el.style.getPropertyValue("view-transition-name"))
      .map(
        (el) =>
          `${el.closest<HTMLElement>(".slide")?.dataset.hinoteSlide}:${el.style.getPropertyValue("view-transition-name")}`,
      );
  const stubTransitions = () => {
    runs.length = 0;
    (document as { startViewTransition: unknown }).startViewTransition = (
      update: () => void,
    ) => {
      const run: Run = { before: named(), after: [] };
      update();
      run.after = named();
      runs.push(run);
      return { finished: Promise.resolve() };
    };
  };
  const morphDeck = new Hinote({ transition: "none" })
    .slide(() => (
      <>
        <Morph name="title">
          <h1>big</h1>
        </Morph>
        <Morph name="logo">
          <p>only here</p>
        </Morph>
      </>
    ))
    .slide(() => (
      <>
        <Morph name="title">
          <h2>small</h2>
        </Morph>
        <Step>
          <Morph name="logo">
            <p>later</p>
          </Morph>
        </Step>
      </>
    ))
    .slide(() => <p>plain</p>);

  test.each(["http://localhost/", "http://localhost/index.html#1"])(
    "at %s, an element named on both slides carries one name out of the old slide and into the new, and nothing stays named after",
    async (url) => {
      await open(url, morphDeck);
      stubTransitions();
      await press("ArrowRight");
      expect(runs).toEqual([
        { before: ["1:hinote-morph-title"], after: ["2:hinote-morph-title"] },
      ]);
      expect(named()).toEqual([]);
    },
  );

  test("a slide with no transition and no pair changes without a view transition", async () => {
    await open("http://localhost/index.html#2", morphDeck);
    stubTransitions();
    await press("ArrowRight");
    await press("ArrowRight");
    expect(active()).toBe(2);
    expect(runs).toEqual([]);
  });

  test("Progress, SectionBar, SectionDots, and page numbers stay named across slide and zoom transitions, and honor morph={false} and custom names", async () => {
    const chromeDeck = new Hinote({
      document: { pageNumber: true },
      transition: "slide",
    })
      .slide((slide) => (
        <>
          <SectionBar slide={slide} />
          <SectionDots slide={slide} />
          <Progress slide={slide} />
        </>
      ))
      .slide(
        new Hinote({ section: "Part" })
          .slide((slide) => (
            <>
              <SectionBar slide={slide} />
              <SectionDots slide={slide} />
              <Progress slide={slide} />
              <Progress slide={slide} morph={false} />
              <Progress slide={slide} morph="bottom" />
            </>
          ))
          .slide({ transition: "zoom" }, (slide) => (
            <>
              <SectionBar slide={slide} />
              <SectionDots slide={slide} />
              <Progress slide={slide} />
              <Progress slide={slide} morph={false} />
              <Progress slide={slide} morph="bottom" />
            </>
          )),
      );
    await open("http://localhost/index.html#1", chromeDeck);
    stubTransitions();

    await press("ArrowRight");
    expect(runs).toEqual([
      {
        before: [
          "1:hinote-chrome-section-bar",
          "1:hinote-chrome-progress",
          "1:hinote-page",
        ],
        after: [
          "2:hinote-chrome-section-bar",
          "2:hinote-chrome-progress",
          "2:hinote-page",
        ],
      },
    ]);
    expect(named()).toEqual([]);

    runs.length = 0;
    await press("ArrowRight");
    expect(runs).toEqual([
      {
        before: [
          "2:hinote-chrome-section-bar",
          "2:hinote-chrome-section-dots",
          "2:hinote-chrome-progress",
          "2:hinote-chrome-bottom",
          "2:hinote-page",
        ],
        after: [
          "3:hinote-chrome-section-bar",
          "3:hinote-chrome-section-dots",
          "3:hinote-chrome-progress",
          "3:hinote-chrome-bottom",
          "3:hinote-page",
        ],
      },
    ]);
    expect(named()).toEqual([]);
  });

  test("indicators do not trigger or animate on transition: none, and an explicit <Morph> wrapper wins", async () => {
    const noneDeck = new Hinote({
      document: { pageNumber: true },
      transition: "none",
    })
      .slide((slide) => (
        <>
          <Progress slide={slide} />
          <SectionBar slide={slide} />
        </>
      ))
      .slide((slide) => (
        <>
          <Progress slide={slide} />
          <SectionBar slide={slide} />
          <Morph name="title">
            <h1>one</h1>
          </Morph>
        </>
      ))
      .slide((slide) => (
        <>
          <Progress slide={slide} />
          <SectionBar slide={slide} />
          <Morph name="title">
            <h1>two</h1>
          </Morph>
        </>
      ))
      .slide({ transition: "slide" }, (slide) => (
        <Morph name="bar">
          <Progress slide={slide} />
        </Morph>
      ))
      .slide({ transition: "slide" }, (slide) => (
        <Morph name="bar">
          <Progress slide={slide} />
        </Morph>
      ))
      .slide({ transition: "slide" }, (slide) => (
        <Morph name="footer">
          <footer>
            <Progress slide={slide} />
          </footer>
        </Morph>
      ))
      .slide({ transition: "slide" }, (slide) => (
        <Morph name="footer">
          <footer>
            <Progress slide={slide} />
          </footer>
        </Morph>
      ));
    await open("http://localhost/index.html#1", noneDeck);
    stubTransitions();

    await press("ArrowRight");
    expect(runs).toEqual([]);

    await press("ArrowRight");
    expect(runs).toEqual([
      { before: ["2:hinote-morph-title"], after: ["3:hinote-morph-title"] },
    ]);

    await press("ArrowRight");
    runs.length = 0;
    await press("ArrowRight");
    expect(runs).toEqual([
      {
        before: ["4:hinote-morph-bar", "4:hinote-page"],
        after: ["5:hinote-morph-bar", "5:hinote-page"],
      },
    ]);

    await press("ArrowRight");
    runs.length = 0;
    await press("ArrowRight");
    expect(runs).toEqual([
      {
        before: ["6:hinote-morph-footer", "6:hinote-page"],
        after: ["7:hinote-morph-footer", "7:hinote-page"],
      },
    ]);
    expect(named()).toEqual([]);
  });
});

describe("scenes in one slide", () => {
  type Run = { before: string[]; after: string[] };
  const runs: Run[] = [];
  const namesOf = () =>
    [...document.querySelectorAll<HTMLElement>("*")]
      .flatMap((el) => {
        const name = el.style.getPropertyValue("view-transition-name");
        return name ? [name] : [];
      })
      .sort();
  const stubTransitions = () => {
    runs.length = 0;
    (document as { startViewTransition: unknown }).startViewTransition = (
      update: () => void,
    ) => {
      const run: Run = { before: namesOf(), after: [] };
      update();
      run.after = namesOf();
      runs.push(run);
      return { finished: Promise.resolve() };
    };
  };
  const shownScene = () =>
    [
      ...document.querySelectorAll(
        "#deck .slide.is-active [data-hinote-state]:not(.is-hidden)",
      ),
    ].map((el) => el.textContent);

  test("a key replaces the scene and stays on the slide; back restores it, and the first scene leaves the slide", async () => {
    const scenes = new Hinote()
      .slide(() => <p>intro</p>)
      .slide(() => (
        <>
          <Step>first</Step>
          <States>
            <p>one</p>
            <p>two</p>
          </States>
        </>
      ))
      .slide(() => <p>end</p>);
    await open("http://localhost/index.html", scenes);
    await press("ArrowRight");
    expect(active()).toBe(1);
    expect(
      getComputedStyle(document.querySelector("[data-hinote-states]")!).display,
    ).toBe("contents");
    expect(
      getComputedStyle(document.querySelector("[data-hinote-state].is-hidden")!)
        .display,
    ).toBe("none");
    expect(hidden()).toEqual([true]);
    expect(shownScene()).toEqual(["one"]);
    await press("ArrowRight");
    expect(active()).toBe(1);
    expect(hidden()).toEqual([false]);
    expect(shownScene()).toEqual(["one"]);
    expect(location.hash).toBe("#2.1");
    await press("ArrowRight");
    expect(active()).toBe(1);
    expect(shownScene()).toEqual(["two"]);
    await press("ArrowLeft");
    expect(shownScene()).toEqual(["one"]);
    await press("ArrowLeft");
    expect(hidden()).toEqual([true]);
    await press("ArrowLeft");
    expect(active()).toBe(0);
  });

  test("the same morph name moves between scenes, and from leaves one box for many while that box also moves", async () => {
    const scenes = new Hinote({ transition: "none" }).slide(() => (
      <States>
        <p>
          <Morph name="rule">
            <span>xxx</span>
          </Morph>
        </p>
        <p>
          <Morph name="rule">
            <span>xxx</span>
          </Morph>
          <Morph name="out0" from="rule">
            <i>x</i>
          </Morph>
          <Morph name="out1" from="rule">
            <i>x</i>
          </Morph>
        </p>
      </States>
    ));
    await open("http://localhost/index.html", scenes);
    const slide = document.querySelector<HTMLElement>(".slide");
    const inSlide: boolean[] = [];
    (document as { startViewTransition: unknown }).startViewTransition = (
      update: () => void,
    ) => {
      const run: Run = { before: namesOf(), after: [] };
      inSlide.push(
        ...[...document.querySelectorAll("[data-hinote-ghost]")].map(
          (ghost) => ghost.parentElement === slide,
        ),
      );
      update();
      run.after = namesOf();
      runs.push(run);
      return { finished: Promise.resolve() };
    };
    await press("ArrowRight");
    expect(runs).toEqual([
      {
        before: ["hinote-morph-out0", "hinote-morph-out1", "hinote-morph-rule"],
        after: ["hinote-morph-out0", "hinote-morph-out1", "hinote-morph-rule"],
      },
    ]);
    expect(inSlide).toEqual([true, true]);
    expect(shownScene()).toEqual(["xxxxx"]);
    expect(active()).toBe(0);
  });

  test("an svg that a new morph leaves is copied with its own gradient and link ids", async () => {
    const scenes = new Hinote({ transition: "none" }).slide(() => (
      <States>
        <Morph name="mark">
          <svg width="10" height="10">
            <defs>
              <linearGradient id="ink">
                <stop offset="0" stop-color="#000" />
              </linearGradient>
            </defs>
            <rect id="box" width="10" height="10" fill="url(#ink)" />
            <use href="#box" />
          </svg>
        </Morph>
        <Morph name="out" from="mark">
          <span>x</span>
        </Morph>
      </States>
    ));
    await open("http://localhost/index.html", scenes);
    const live = document.querySelector("svg");
    // A <style> inside <svg> in the slide's HTML is parsed as an HTML style
    // and swallows the next scene, so the rule is added on the drawing here.
    const style = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "style",
    );
    style.textContent = "#box { fill: url(#ink) }";
    live?.append(style);
    const ghosts: Element[] = [];
    (document as { startViewTransition: unknown }).startViewTransition = (
      update: () => void,
    ) => {
      const found = document.querySelector("[data-hinote-ghost]");
      if (found) ghosts.push(found);
      update();
      return { finished: Promise.resolve() };
    };
    await press("ArrowRight");
    const ghost = ghosts[0];
    expect(ghost).toBeInstanceOf(SVGElement);
    if (!(ghost instanceof SVGElement)) return;
    const gradient = ghost.querySelector("linearGradient");
    const rect = ghost.querySelector("rect");
    const use = ghost.querySelector("use");
    const css = ghost.querySelector("style")?.textContent ?? "";
    expect(live?.querySelector("linearGradient")?.id).toBe("ink");
    expect(live?.querySelector("rect")?.id).toBe("box");
    expect(gradient?.id).toBeTruthy();
    expect(gradient?.id).not.toBe("ink");
    expect(rect?.id).toBeTruthy();
    expect(rect?.id).not.toBe("box");
    expect(rect?.getAttribute("fill")).toBe(`url(#${gradient?.id})`);
    expect(use?.getAttribute("href")).toBe(`#${rect?.id}`);
    expect(css).toContain(`#${rect?.id}`);
    expect(css).toContain(`url(#${gradient?.id})`);
    expect(css).not.toContain("#ink");
    expect(css).not.toContain("#box");
  });

  test("a morph outside the scenes keeps its name while the scene changes", async () => {
    const scenes = new Hinote({ transition: "none" }).slide(() => (
      <>
        <Morph name="foot">
          <p>stay</p>
        </Morph>
        <States>
          <p>one</p>
          <p>two</p>
        </States>
      </>
    ));
    await open("http://localhost/index.html", scenes);
    stubTransitions();
    await press("ArrowRight");
    expect(runs.at(-1)?.before).toContain("hinote-morph-foot");
    expect(runs.at(-1)?.after).toContain("hinote-morph-foot");
    expect(shownScene()).toEqual(["two"]);
  });

  test("a name that returns after a scene without it leaves the box it last had", async () => {
    const scenes = new Hinote({ transition: "none" }).slide(() => (
      <States>
        <Morph name="mark">
          <i>a</i>
        </Morph>
        <p>gap</p>
        <Morph name="mark" resume>
          <i>b</i>
        </Morph>
      </States>
    ));
    await open("http://localhost/index.html", scenes);
    stubTransitions();
    await press("ArrowRight");
    await press("ArrowRight");
    expect(runs.at(-1)?.before).toContain("hinote-morph-mark");
    expect(runs.at(-1)?.after).toContain("hinote-morph-mark");
    expect(shownScene()).toEqual(["b"]);
  });

  test("a name that returns without resume fades in, with no view transition", async () => {
    const scenes = new Hinote({ transition: "none" }).slide(() => (
      <States>
        <Morph name="mark">
          <i>a</i>
        </Morph>
        <p>gap</p>
        <Morph name="mark">
          <i>b</i>
        </Morph>
      </States>
    ));
    await open("http://localhost/index.html", scenes);
    stubTransitions();
    await press("ArrowRight");
    await press("ArrowRight");
    expect(runs).toEqual([]);
    expect(shownScene()).toEqual(["b"]);
  });

  test("a second key during a scene change still lands on the later scene and leaves no copy", async () => {
    const scenes = new Hinote({ transition: "none" }).slide(() => (
      <States>
        <Morph name="rule">
          <b>r</b>
        </Morph>
        <Morph name="a" from="rule">
          <b>a</b>
        </Morph>
        <Morph name="b" from="a">
          <b>b</b>
        </Morph>
      </States>
    ));
    await open("http://localhost/index.html", scenes);
    const atStart: string[][] = [];
    let latest: (() => void) | undefined;
    (document as { startViewTransition: unknown }).startViewTransition = (
      update: () => void,
    ) => {
      atStart.push(shownScene());
      latest = update;
      return {
        finished: Promise.resolve(),
        skip() {
          const apply = latest;
          latest = undefined;
          apply?.();
        },
      };
    };
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    // The second transition starts only after the first update has replaced
    // the scene, so it measures the middle scene rather than a hidden one.
    expect(atStart).toEqual([["r"], ["a"]]);
    latest?.();
    expect(shownScene()).toEqual(["b"]);
    expect(document.querySelector("[data-hinote-ghost]")).toBeNull();
  });

  test("observe inside a scene reports the slide's step", async () => {
    const scenes = new Hinote()
      .slide(() => (
        <>
          <Step>first</Step>
          <States>
            <p class="scene">one</p>
            <p class="scene">two</p>
            <p class="scene">three</p>
          </States>
          <Step>last</Step>
        </>
      ))
      .slide(() => <p>end</p>);
    await open("http://localhost/index.html", scenes);
    const seen: { active: boolean; step: number; steps: number }[] = [];
    hinote.mount(".scene", (el) => {
      if (el.textContent !== "one") return;
      hinote.observe(el, (state) => seen.push(state));
    });
    for (let i = 0; i < 5; i++) await press("ArrowRight");
    expect(seen).toEqual([
      { active: true, step: 0, steps: 4 },
      { active: true, step: 1, steps: 4 },
      { active: true, step: 2, steps: 4 },
      { active: true, step: 3, steps: 4 },
      { active: true, step: 4, steps: 4 },
      { active: false, step: 0, steps: 4 },
    ]);
  });

  test("a morph in a scene that is not showing does not pair with the slide a link opens", async () => {
    const scenes = new Hinote({ transition: "none" })
      .slide(() => (
        <>
          <States>
            <Morph name="early">
              <p>early</p>
            </Morph>
            <Morph name="late">
              <p>late</p>
            </Morph>
          </States>
          <Link to="next">go</Link>
        </>
      ))
      .slide({ id: "next" }, () => (
        <Morph name="late">
          <p>there</p>
        </Morph>
      ));
    await open("http://localhost/index.html", scenes);
    stubTransitions();
    document
      .querySelector<HTMLElement>("a[data-hinote-to]")
      ?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    await settle();
    expect(active()).toBe(1);
    expect(runs).toEqual([]);
  });

  test("arriving back on a slide shows the scene its last key had", async () => {
    const scenes = new Hinote({ transition: "none" })
      .slide(() => (
        <States>
          <Morph name="early">
            <p>early</p>
          </Morph>
          <Morph name="late">
            <p>late</p>
          </Morph>
        </States>
      ))
      .slide({ id: "next" }, () => (
        <Morph name="late">
          <p>there</p>
        </Morph>
      ));
    await open("http://localhost/index.html", scenes);
    stubTransitions();
    await press("ArrowRight");
    expect(shownScene()).toEqual(["late"]);
    await press("ArrowRight");
    expect(active()).toBe(1);
    expect(runs.at(-1)?.before).toContain("hinote-morph-late");
    expect(runs.at(-1)?.after).toContain("hinote-morph-late");
    await press("ArrowLeft");
    expect(active()).toBe(0);
    expect(shownScene()).toEqual(["late"]);
  });

  test("reduced motion still changes the scene and does not start a view transition", async () => {
    window.matchMedia = (query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
      addListener() {},
      removeListener() {},
    });
    const scenes = new Hinote().slide(() => (
      <States>
        <Morph name="title">
          <h1>big</h1>
        </Morph>
        <Morph name="title">
          <h2>small</h2>
        </Morph>
      </States>
    ));
    await open("http://localhost/index.html", scenes);
    stubTransitions();
    await press("ArrowRight");
    expect(runs).toEqual([]);
    expect(shownScene()).toEqual(["small"]);
  });
});

describe("a step that gives its space back", () => {
  type Run = { before: string[]; after: string[] };
  const runs: Run[] = [];
  const namesOf = () =>
    [...document.querySelectorAll<HTMLElement>("*")]
      .flatMap((el) => {
        const name = el.style.getPropertyValue("view-transition-name");
        return name ? [name] : [];
      })
      .sort();
  const stubTransitions = () => {
    runs.length = 0;
    (document as { startViewTransition: unknown }).startViewTransition = (
      update: () => void,
    ) => {
      const run: Run = { before: namesOf(), after: [] };
      update();
      run.after = namesOf();
      runs.push(run);
      return { finished: Promise.resolve() };
    };
  };
  const box = (name: string) =>
    document.querySelector<HTMLElement>(`[data-hinote-morph="${name}"]`);

  test("a step that keeps its box reveals without a view transition", async () => {
    const slide = new Hinote({ transition: "none" }).slide(() => (
      <>
        <Morph name="title">
          <h1>stay</h1>
        </Morph>
        <Step>later</Step>
      </>
    ));
    await open("http://localhost/index.html", slide);
    stubTransitions();
    await press("ArrowRight");
    expect(runs).toEqual([]);
    expect(hidden()).toEqual([false]);
  });

  test("showing and hiding one moves the morphs that stay, and leaves no box while hidden", async () => {
    const slide = new Hinote({ transition: "none" }).slide(() => (
      <>
        <Morph name="a">
          <p>a</p>
        </Morph>
        <Step space={false}>one</Step>
        <Step space={false}>two</Step>
        <Morph name="b">
          <p>b</p>
        </Morph>
      </>
    ));
    await open("http://localhost/index.html", slide);
    const steps = [
      ...document.querySelectorAll<HTMLElement>("[data-hinote-step]"),
    ];
    expect(steps.map((el) => getComputedStyle(el).display)).toEqual([
      "none",
      "none",
    ]);
    stubTransitions();
    await press("ArrowRight");
    expect(runs).toEqual([
      {
        before: ["hinote-morph-a", "hinote-morph-b"],
        after: ["hinote-morph-a", "hinote-morph-b"],
      },
    ]);
    expect(hidden()).toEqual([false, true]);
    expect(getComputedStyle(steps[0]!).display).not.toBe("none");
    await press("ArrowRight");
    expect(runs).toHaveLength(2);
    expect(hidden()).toEqual([false, false]);
    await press("ArrowLeft");
    expect(runs).toHaveLength(3);
    expect(runs[2]?.before).toEqual(["hinote-morph-a", "hinote-morph-b"]);
    expect(runs[2]?.after).toEqual(["hinote-morph-a", "hinote-morph-b"]);
    expect(getComputedStyle(steps[1]!).display).toBe("none");
  });

  test("a step with nothing named changes at once", async () => {
    const slide = new Hinote({ transition: "none" }).slide(() => (
      <Step space={false}>gap</Step>
    ));
    await open("http://localhost/index.html", slide);
    stubTransitions();
    await press("ArrowRight");
    expect(runs).toEqual([]);
    expect(hidden()).toEqual([false]);
  });

  test("a new morph inside the step leaves the named box it names", async () => {
    const slide = new Hinote({ transition: "none" }).slide(() => (
      <>
        <Morph name="title">
          <h1>stay</h1>
        </Morph>
        <Step space={false}>
          <Morph name="note" from="title">
            <p>new</p>
          </Morph>
        </Step>
      </>
    ));
    await open("http://localhost/index.html", slide);
    stubTransitions();
    await press("ArrowRight");
    expect(runs.at(-1)?.before).toEqual([
      "hinote-morph-note",
      "hinote-morph-title",
    ]);
    expect(runs.at(-1)?.after).toEqual([
      "hinote-morph-note",
      "hinote-morph-title",
    ]);
    expect(box("note")?.textContent).toBe("new");
    expect(document.querySelector("[data-hinote-ghost]")).toBeNull();
  });

  test("a morph that leaves a box keeps that box's type and color", async () => {
    const slide = new Hinote({ transition: "none" }).slide(() => (
      <>
        <h1 style="color: rgb(1, 2, 3); font-size: 40px">
          <Morph name="title">
            <span>stay</span>
          </Morph>
        </h1>
        <Step space={false}>
          <Morph name="note" from="title">
            <span>new</span>
          </Morph>
        </Step>
      </>
    ));
    await open("http://localhost/index.html", slide);
    const paints: { color: string; fontSize: string }[] = [];
    (document as { startViewTransition: unknown }).startViewTransition = (
      update: () => void,
    ) => {
      const ghost = document.querySelector<HTMLElement>("[data-hinote-ghost]");
      paints.push({
        color: ghost?.style.color ?? "",
        fontSize: ghost?.style.fontSize ?? "",
      });
      update();
      return { finished: Promise.resolve() };
    };
    await press("ArrowRight");
    const source = document.querySelector("[data-hinote-morph='title']");
    const computed = source ? getComputedStyle(source) : undefined;
    expect(paints).toEqual([
      { color: computed?.color ?? "", fontSize: computed?.fontSize ?? "" },
    ]);
  });

  test("a view transition that fails still shows the step and leaves nothing named", async () => {
    const slide = new Hinote({ transition: "none" }).slide(() => (
      <>
        <Morph name="a">
          <p>a</p>
        </Morph>
        <Step space={false}>gap</Step>
      </>
    ));
    await open("http://localhost/index.html", slide);
    (document as { startViewTransition: unknown }).startViewTransition = () => {
      throw new Error("no transition");
    };
    await press("ArrowRight");
    expect(hidden()).toEqual([false]);
    expect(namesOf()).toEqual([]);
  });

  test("reduced motion shows the step and does not start a view transition", async () => {
    window.matchMedia = (query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
      addListener() {},
      removeListener() {},
    });
    const slide = new Hinote({ transition: "none" }).slide(() => (
      <>
        <Morph name="a">
          <p>a</p>
        </Morph>
        <Step space={false}>gap</Step>
      </>
    ));
    await open("http://localhost/index.html", slide);
    stubTransitions();
    await press("ArrowRight");
    expect(runs).toEqual([]);
    expect(hidden()).toEqual([false]);
  });
});

describe("window.hinote", () => {
  test("reports the position at once and on every change", async () => {
    await open("http://localhost/index.html");
    expect(hinote.role).toBe("view");
    expect(hinote.sync).toBe("none");
    const seen: unknown[] = [];
    const stop = hinote.on("position", (position) => seen.push(position));
    await press("ArrowRight");
    stop();
    await press("ArrowRight");
    expect(seen).toEqual([
      { slide: 0, step: 0 },
      { slide: 1, step: 0 },
    ]);
    expect(hinote.position).toEqual({ slide: 1, step: 1 });
  });

  test("send reaches this page; a handler that throws does not stop the others", async () => {
    await open("http://localhost/index.html");
    const got: unknown[] = [];
    hinote.on("poll", () => {
      throw new Error("broken handler");
    });
    hinote.on("poll", (data) => got.push(data));
    const error = console.error;
    console.error = () => {};
    try {
      hinote.send("poll", { vote: "a" });
    } finally {
      console.error = error;
    }
    expect(got).toEqual([{ vote: "a" }]);
    expect(() => hinote.send("has space")).toThrow();
    expect(() => hinote.send("position")).toThrow();
  });

  const withChart = new Hinote()
    .slide(() => <p>one</p>)
    .slide(() => (
      <div>
        <Step>first</Step>
        <Play count={2} class="chart">
          chart
        </Play>
        <Step>last</Step>
      </div>
    ));

  test.each(["http://localhost/", "http://localhost/index.html"])(
    "at %s, mount sets up each slide's elements as the slide enters, and cleans up as it leaves",
    async (url) => {
      await open(url, withChart);
      const log: string[] = [];
      hinote.mount(".chart", (element) => {
        log.push(`in ${element.textContent}`);
        return () => log.push("out");
      });
      expect(log).toEqual([]);
      await press("ArrowRight");
      expect(log).toEqual(["in chart"]);
      await press("ArrowLeft");
      expect(log).toEqual(["in chart", "out"]);
      // A slide that enters again is set up again, from the slide as drawn.
      await press("ArrowRight");
      expect(log).toEqual(["in chart", "out", "in chart"]);
    },
  );

  test("observe reports when an element's slide is shown and how many of its own steps are out, and stops when the slide leaves", async () => {
    await open("http://localhost/", withChart);
    const seen: unknown[] = [];
    const whole: unknown[] = [];
    hinote.mount(".chart", (chart) => {
      hinote.observe(chart, (state) => seen.push(state));
      hinote.observe(chart.closest(".slide")!, (state) =>
        whole.push(state.step),
      );
    });
    for (let i = 0; i < 5; i++) await press("ArrowRight");
    for (let i = 0; i < 5; i++) await press("ArrowLeft");
    // Its own steps count 0 to 2 while the slide's go 0 to 4, and a move
    // that changes neither does not call it again.
    expect(seen).toEqual([
      { active: true, step: 0, steps: 2 },
      { active: true, step: 1, steps: 2 },
      { active: true, step: 2, steps: 2 },
      { active: true, step: 1, steps: 2 },
      { active: true, step: 0, steps: 2 },
      { active: false, step: 0, steps: 2 },
    ]);
    expect(whole).toEqual([0, 1, 2, 3, 4, 3, 2, 1, 0, 0]);
    // The slide left the page, so its observers are gone.
    await press("ArrowRight");
    expect(seen).toHaveLength(7);
  });

  test("signals of the position and of an element drive a component, which stops once its slide leaves", async () => {
    const twoSteps = new Hinote()
      .slide(() => (
        <div>
          <Step>a</Step>
          <Step>b</Step>
        </div>
      ))
      .slide(() => (
        <Play count={2} class="chart">
          chart
        </Play>
      ));
    await open("http://localhost/", twoSteps);
    const position = positionSignal(hinote);
    const seen: string[] = [];
    effect(() => {
      seen.push(`${position.value.slide}.${position.value.step}`);
    });
    let renders = 0;
    hinote.mount(".chart", (chart) => {
      const state = observeSignal(hinote, chart);
      const Count = () => {
        renders++;
        return jsx(
          "b",
          {},
          `${state.value.step}/${state.value.steps} on ${position.value.slide}`,
        );
      };
      return renderInto(jsx(Count, {}), chart);
    });
    const chart = () => document.querySelector("#deck .chart")?.textContent;
    for (let i = 0; i < 3; i++) await press("ArrowRight");
    expect(chart()).toBe("0/2 on 1");
    await press("ArrowRight");
    expect(chart()).toBe("1/2 on 1");
    await press("ArrowLeft");
    await press("ArrowLeft");
    const left = renders;
    await press("ArrowLeft");
    await press("ArrowLeft");
    expect(renders).toBe(left);
    expect(seen).toEqual([
      "0.0",
      "0.1",
      "0.2",
      "1.0",
      "1.1",
      "1.0",
      "0.2",
      "0.1",
      "0.0",
    ]);
  });

  test("observe never reports a copy outside the deck as shown", async () => {
    await open("http://localhost/index.html");
    const copy = document.querySelector("#deck .slide")!.cloneNode(true);
    document.body.append(copy);
    const seen: boolean[] = [];
    hinote.observe(copy as Element, (state) => seen.push(state.active));
    await press("ArrowRight");
    await press("ArrowLeft");
    expect(seen).toEqual([false]);
  });

  test("a script a fetched slide brings runs once, however often the slide enters", async () => {
    const scripted = new Hinote()
      .slide(() => <p>one</p>)
      .slide(() => (
        <div>
          two
          <script type="module" data-hinote-script="widget">
            {"window.widgetRuns = (window.widgetRuns ?? 0) + 1;"}
          </script>
        </div>
      ));
    await open("http://localhost/", scripted);
    const scripts = () =>
      document.querySelectorAll('body > script[data-hinote-script="widget"]');
    expect(scripts()).toHaveLength(0);
    await press("ArrowRight");
    expect(scripts()).toHaveLength(1);
    await press("ArrowLeft");
    await press("ArrowRight");
    expect(scripts()).toHaveLength(1);
  });

  test("toCanvas turns a pointer into canvas pixels of the slide", async () => {
    await open("http://localhost/index.html");
    const slide = shownSlide();
    // The slide shown at half size, 100px from the left and 50px from the top.
    slide!.getBoundingClientRect = () =>
      ({ left: 100, top: 50, width: 960, height: 540 }) as DOMRect;
    expect(hinote.toCanvas({ clientX: 580, clientY: 320 })).toEqual({
      x: 960,
      y: 540,
    });
  });
});

describe("the presenter view", () => {
  test("notes show their structure, plain notes read as before, and HTML stays text", async () => {
    const noted = new Hinote()
      .slide(
        {
          notes:
            '## Bridge\nNext comes **the method**.\n- one\n- two\n\n<img src=x onerror="alert(1)">',
        },
        () => <p>a</p>,
      )
      .slide({ notes: "line one\nline two" }, () => <p>b</p>);
    await open("http://localhost/presenter", noted);
    const notes = document.getElementById("hinote-notes")!;
    expect([...notes.children].map((el) => el.tagName)).toEqual([
      "H2",
      "P",
      "UL",
      "P",
    ]);
    expect(notes.querySelector("strong")?.textContent).toBe("the method");
    expect(notes.querySelectorAll("li")).toHaveLength(2);
    expect(notes.querySelector("img")).toBeNull();
    expect(notes.lastElementChild?.textContent).toBe(
      '<img src=x onerror="alert(1)">',
    );
    await press("ArrowRight");
    expect(notes.innerHTML).toBe("<p>line one\nline two</p>");
  });

  // A page script that redraws its part of the live slide, such as a chart
  // growing in, must not leave the preview half drawn.
  test("the preview of the next key press shows the slide as the server drew it, not as a script changed it", async () => {
    await open("http://localhost/presenter/2");
    const live = shownSlide()!;
    live.querySelector("li")!.textContent = "changed by a script";
    await press("ArrowRight");
    const preview = document.getElementById("hinote-next")!;
    expect(
      [...preview.querySelectorAll("li")].map((li) => li.textContent),
    ).toEqual(["a", "b"]);
    expect(live.querySelector("li")?.textContent).toBe("changed by a script");
  });

  test("announces its position, and its toolbar moves and opens the overview", async () => {
    const channel = await open(
      "http://localhost/presenter/2",
      deck,
      "broadcast",
    );
    expect(channel?.name).toBe("hinote-sync:/");
    expect(channel?.posted[0]).toEqual({ type: "navigate", slide: 1, step: 0 });
    expect(document.getElementById("hinote-notes")?.textContent).toBe(
      "second notes",
    );
    await click("next");
    expect(hidden()).toEqual([false, true]);
    await click("prev");
    await click("prev");
    expect(active()).toBe(0);
    expect(location.pathname).toBe("/presenter/1");
    expect(document.getElementById("hinote-notes")?.textContent).toBe(
      "first notes",
    );
    const underlined = (action: string) =>
      [
        ...document.querySelectorAll(
          `#hinote-toolbar [data-action="${action}"] u`,
        ),
      ].map((el) => el.textContent);
    expect(underlined("prev")).toEqual(["←", "P"]);
    expect(underlined("next")).toEqual(["N", "→"]);
    expect(underlined("overview")).toEqual(["O"]);
    expect(underlined("laser")).toEqual(["L"]);
    await press("n");
    expect(active()).toBe(1);
    expect(hidden()).toEqual([true, true]);
    await press("n");
    expect(hidden()).toEqual([false, true]);
    await press("p");
    expect(hidden()).toEqual([true, true]);
    await press("P");
    expect(active()).toBe(0);
    await press("N");
    expect(active()).toBe(1);
    await click("overview");
    expect(
      document.getElementById("hinote-overview")?.classList.contains("is-open"),
    ).toBe(true);
    await press("Escape");
    expect(
      document.getElementById("hinote-overview")?.classList.contains("is-open"),
    ).toBe(false);
  });

  test("shows progress in the side column, the next slide under it, and titles only in the overview", async () => {
    const titled = new Hinote()
      .slide({ title: "Open", notes: "Say this." }, () => <p>a</p>)
      .slide({ title: "Method" }, () => (
        <ul>
          <Step as="li">a</Step>
          <Step as="li">b</Step>
        </ul>
      ))
      .slide(() => <p>c</p>);
    await open("http://localhost/presenter", titled);
    expect(document.getElementById("hinote-title")).toBeNull();
    expect(document.getElementById("hinote-upcoming")).toBeNull();
    expect(document.querySelector(".hinote-label")).toBeNull();
    const panel = document.getElementById("hinote-panel");
    expect(document.getElementById("hinote-notes")?.parentElement).toBe(panel);
    expect(document.getElementById("hinote-next")?.parentElement).toBe(panel);
    expect(document.getElementById("hinote-toolbar")?.parentElement).toBe(
      document.body,
    );
    // The next slide's preview is fetched.
    expect(document.querySelector("#hinote-next .slide p")?.textContent).toBe(
      undefined,
    );
    const marks = () =>
      [...document.querySelectorAll("#hinote-indicator span")].map((el) =>
        el instanceof HTMLElement
          ? [el.dataset.state, el.style.getPropertyValue("--hinote-fill")]
          : [],
      );
    const indicator = document.getElementById("hinote-indicator");
    expect(indicator?.getAttribute("aria-label")).toBe("Slide 1 of 3");
    expect(marks()).toEqual([
      ["current", "1"],
      ["future", "0"],
      ["future", "0"],
    ]);
    await press("ArrowRight");
    expect(indicator?.getAttribute("aria-label")).toBe(
      "Slide 2 of 3, step 0 of 2",
    );
    expect(marks()[1]).toEqual(["current", "0"]);
    await press("ArrowRight");
    expect(marks()[1]).toEqual(["current", "0.5"]);
    await press("ArrowRight");
    expect(marks()[1]).toEqual(["current", "1"]);
    await press("ArrowRight");
    expect(marks().map((mark) => mark[0])).toEqual(["past", "past", "current"]);
    expect(
      document.getElementById("hinote-next")?.hasAttribute("data-end"),
    ).toBe(true);
    const labels = () =>
      [...document.querySelectorAll(".hinote-overview-label")].map(
        (el) => el.textContent,
      );
    // The overview fetches the slides it shows the first time it opens.
    expect(labels()).toEqual(["1", "2", "3"]);
    await click("overview");
    expect(labels()).toEqual(["1. Open", "2. Method", "3"]);
    expect(
      document.querySelectorAll("#hinote-overview .hinote-thumb .slide"),
    ).toHaveLength(3);
  });

  test("notes are shown when a slide has them, and not when it does not", async () => {
    const noted = new Hinote()
      .slide({ notes: "# Claim\n\nSay this." }, () => <p>a</p>)
      .slide(() => <p>b</p>);
    await open("http://localhost/presenter", noted);
    const notes = document.getElementById("hinote-notes")!;
    expect(notes.textContent).toContain("Say this.");
    expect(getComputedStyle(notes).display).not.toBe("none");
    expect(getComputedStyle(notes).fontSize).toBe("16px");
    expect(getComputedStyle(notes.querySelector("h1")!).fontSize).toBe("16px");
    await press("ArrowRight");
    expect(notes.textContent).toBe("");
    expect(getComputedStyle(notes).display).toBe("none");
  });

  test("the audience page carries neither speaker notes nor slide titles", async () => {
    const titled = new Hinote().slide(
      { title: "Open", notes: "secret" },
      () => <p>a</p>,
    );
    await open("http://localhost/", titled);
    expect(document.getElementById("hinote-notes")).toBeNull();
    expect(document.getElementById("hinote-title")).toBeNull();
    expect(document.querySelector("[data-notes]")).toBeNull();
    expect(document.querySelector("[data-title]")).toBeNull();
  });

  test("the laser starts off, and a choice stays across a reload", async () => {
    await open("http://localhost/presenter", deck, "broadcast");
    expect(document.getElementById("hinote-fullscreen")).toBeNull();
    expect(document.getElementById("hinote-nav")).toBeNull();
    const laser = () =>
      document
        .querySelector('[data-action="laser"]')
        ?.getAttribute("aria-pressed");
    expect(laser()).toBe("false");
    await click("laser");
    expect(laser()).toBe("true");
    expect(sessionStorage.getItem("hinote-laser")).toBe("on");
    await open("http://localhost/presenter", deck, "broadcast");
    expect(laser()).toBe("true");
    await press("l");
    expect(laser()).toBe("false");
    await open("http://localhost/presenter", deck, "broadcast");
    expect(laser()).toBe("false");
  });
});

describe("the built page", () => {
  test("has previous and next icons over the slide, and no full screen button", async () => {
    await open("http://localhost/index.html");
    expect(document.getElementById("hinote-fullscreen")).toBeNull();
    expect(document.getElementById("hinote-panel")).toBeNull();
    const nav = document.getElementById("hinote-nav");
    expect(nav?.textContent).toBe("");
    expect(nav?.querySelectorAll("svg")).toHaveLength(2);
    expect(getComputedStyle(nav!.parentElement!).opacity).toBe("0");
    document.dispatchEvent(new Event("pointermove"));
    expect(getComputedStyle(nav!.parentElement!).opacity).toBe("1");
    const pressNav = async (action: string) => {
      nav?.querySelector<HTMLElement>(`[data-action="${action}"]`)?.click();
      await settle();
    };
    await pressNav("next");
    expect(active()).toBe(1);
    expect(hidden()).toEqual([true, true]);
    await pressNav("next");
    expect(hidden()).toEqual([false, true]);
    await pressNav("prev");
    expect(hidden()).toEqual([true, true]);
    await pressNav("prev");
    expect(active()).toBe(0);
  });

  test("prints every slide, in order, and goes back to one after", async () => {
    await open("http://localhost/index.html#2");
    window.dispatchEvent(new Event("beforeprint"));
    expect(
      [...document.querySelectorAll<HTMLElement>("#deck .slide")].map(
        (slide) => slide.dataset.hinoteSlide,
      ),
    ).toEqual(["1", "2", "3"]);
    window.dispatchEvent(new Event("afterprint"));
    expect(document.querySelectorAll("#deck .slide")).toHaveLength(1);
    expect(active()).toBe(1);
  });
});

describe("the audience page", () => {
  test("has no picture-in-picture button where the browser cannot float a page", async () => {
    await open("http://localhost/");
    expect(document.getElementById("hinote-pip")?.hidden).toBe(true);
  });

  test("floats the slide and its controls in picture-in-picture, moves from there, and brings them back", async () => {
    const floated = document.implementation.createHTMLDocument("");
    const pipWindow = Object.assign(new EventTarget(), {
      document: floated,
      close: () => pipWindow.dispatchEvent(new Event("pagehide")),
    });
    const asked: { width: number; height: number }[] = [];
    Reflect.set(globalThis, "documentPictureInPicture", {
      requestWindow: async (size: { width: number; height: number }) => {
        asked.push(size);
        return pipWindow;
      },
    });
    try {
      await open("http://localhost/");
      const button = document.getElementById("hinote-pip")!;
      expect(button.hidden).toBe(false);
      button.click();
      await settle();
      expect(asked).toHaveLength(1);
      expect(floated.getElementById("deck")).not.toBeNull();
      expect(floated.getElementById("hinote-controls")).not.toBeNull();
      expect(document.getElementById("deck")).toBeNull();
      expect(document.getElementById("hinote-pip-away")).not.toBeNull();
      expect(button.getAttribute("aria-pressed")).toBe("true");
      floated.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight" }),
      );
      await settle();
      expect(
        floated.querySelector<HTMLElement>("#deck .slide.is-active")?.dataset
          .hinoteSlide,
      ).toBe("2");
      document.querySelector<HTMLElement>("#hinote-pip-away button")?.click();
      await settle();
      expect(floated.getElementById("deck")).toBeNull();
      expect(active()).toBe(1);
      expect(document.getElementById("hinote-controls")).not.toBeNull();
      expect(document.getElementById("hinote-pip-away")).toBeNull();
      expect(button.getAttribute("aria-pressed")).toBe("false");
      await press("i");
      expect(floated.getElementById("deck")).not.toBeNull();
      floated.dispatchEvent(new KeyboardEvent("keydown", { key: "I" }));
      await settle();
      expect(document.getElementById("deck")).not.toBeNull();
      expect(asked).toHaveLength(2);
    } finally {
      Reflect.deleteProperty(globalThis, "documentPictureInPicture");
    }
  });

  test("enters full screen from the icon and from F, and the icon switches while it is full screen", async () => {
    await open("http://localhost/");
    const button = document.getElementById("hinote-fullscreen");
    const shown = (icon: string) =>
      getComputedStyle(button!.querySelector(`[data-icon="${icon}"]`)!).display;
    expect(button?.getAttribute("aria-label")).toBe("Full screen");
    expect(getComputedStyle(button!.parentElement!).opacity).toBe("0");
    document.dispatchEvent(new Event("pointermove"));
    expect(getComputedStyle(button!.parentElement!).opacity).toBe("1");
    expect(shown("enter")).not.toBe("none");
    expect(shown("exit")).toBe("none");
    let entered = 0;
    document.documentElement.requestFullscreen = () => {
      entered += 1;
      return Promise.resolve();
    };
    await press("f");
    await press("F");
    button?.click();
    expect(entered).toBe(3);
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => document.documentElement,
    });
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(button?.hidden).toBe(false);
    expect(button?.getAttribute("aria-pressed")).toBe("true");
    expect(button?.getAttribute("aria-label")).toBe("Exit full screen");
    expect(shown("enter")).toBe("none");
    expect(shown("exit")).not.toBe("none");
  });

  test("keeps the controls together and shown while the pointer rests on them", async () => {
    await open("http://localhost/", deck);
    const controls = document.getElementById("hinote-controls")!;
    expect(controls.querySelector("#hinote-nav")).not.toBeNull();
    expect(controls.querySelector("#hinote-fullscreen")).not.toBeNull();
    const opacity = () => getComputedStyle(controls).opacity;
    jest.useFakeTimers();
    try {
      document.dispatchEvent(new Event("pointermove"));
      controls.dispatchEvent(new Event("pointerenter"));
      jest.advanceTimersByTime(5000);
      expect(opacity()).toBe("1");
      controls.dispatchEvent(new Event("pointerleave"));
      jest.advanceTimersByTime(5000);
      expect(opacity()).toBe("0");
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("a view that syncs", () => {
  test("moves from the previous and next icons, and other windows follow", async () => {
    const channel = await open("http://localhost/", deck, "broadcast");
    const nav = document.getElementById("hinote-nav");
    expect(getComputedStyle(nav!.parentElement!).opacity).toBe("0");
    document.dispatchEvent(new Event("pointermove"));
    expect(getComputedStyle(nav!.parentElement!).opacity).toBe("1");
    const pressNav = async (action: string) => {
      nav?.querySelector<HTMLElement>(`[data-action="${action}"]`)?.click();
      await settle();
    };
    await pressNav("next");
    expect(active()).toBe(1);
    expect(location.pathname).toBe("/2");
    await pressNav("next");
    expect(hidden()).toEqual([false, true]);
    expect(channel?.posted.at(-1)).toEqual({
      type: "navigate",
      slide: 1,
      step: 1,
    });
    await pressNav("prev");
    await pressNav("prev");
    expect(active()).toBe(0);
  });

  test("follows navigation and hears events from other windows", async () => {
    const channel = await open("http://localhost/", deck, "broadcast");
    expect(channel?.posted[0]).toEqual({ type: "hello" });
    channel?.deliver({ type: "navigate", slide: 2, step: 0 });
    await settle();
    expect(active()).toBe(2);
    expect(location.pathname).toBe("/3");
    const got: unknown[] = [];
    hinote.on("chart:mode", (mode) => got.push(mode));
    channel?.deliver({ type: "event", name: "chart:mode", data: "auto" });
    channel?.deliver({ type: "event", name: "not valid", data: "x" });
    expect(got).toEqual(["auto"]);
    // What this page sends goes to the other windows as an event message.
    hinote.send("chart:mode", "manual");
    expect(channel?.posted.at(-1)).toEqual({
      type: "event",
      name: "chart:mode",
      data: "manual",
    });
  });

  test("a move back from the presenter onto a slide not fetched yet shows all its steps", async () => {
    const channel = await open("http://localhost/3", deck, "broadcast");
    channel?.deliver({
      type: "navigate",
      slide: 1,
      step: Number.MAX_SAFE_INTEGER,
    });
    await settle();
    expect(active()).toBe(1);
    expect(hidden()).toEqual([false, false]);
    expect(hinote.position).toEqual({ slide: 1, step: 2 });
  });

  test("the view of a deck without the presenter syncs with nothing", async () => {
    await open("http://localhost/");
    expect(hinote.sync).toBe("none");
    expect(channels).toHaveLength(0);
    expect(document.getElementById("hinote-pointer")).toBeNull();
  });

  test("trailingSlash keeps URLs, prefetching, <Link>, prev/next icons, and presenter sync on trailing-slash routes", async () => {
    const slashed = new Hinote({ document: { trailingSlash: true } })
      .slide(
        <p>
          <Link to="last">jump</Link>
        </p>,
      )
      .slide(<p>middle</p>)
      .slide({ id: "last" }, <p>last</p>);

    const channel = await open(
      "http://localhost/slides/talk/",
      slashed,
      "broadcast",
      "/slides/talk",
    );
    await new Promise((r) => setTimeout(r, 100));
    expect(location.pathname).toBe("/slides/talk/1/");
    expect(fetched).toContainEqual({
      path: "/slides/talk/2/",
      purpose: "prefetch",
    });

    const pressNav = async (action: string) => {
      document
        .querySelector<HTMLElement>(`#hinote-nav [data-action="${action}"]`)
        ?.click();
      await settle();
    };
    await pressNav("next");
    expect(active()).toBe(1);
    expect(location.pathname).toBe("/slides/talk/2/");
    expect(document.baseURI).toBe("http://localhost/slides/talk/");

    await pressNav("prev");
    expect(active()).toBe(0);
    expect(location.pathname).toBe("/slides/talk/1/");
    document.querySelector<HTMLAnchorElement>("a[data-hinote-to]")?.click();
    await settle();
    expect(active()).toBe(2);
    expect(location.pathname).toBe("/slides/talk/3/");

    channel?.deliver({ type: "navigate", slide: 1, step: 0 });
    await settle();
    expect(active()).toBe(1);
    expect(location.pathname).toBe("/slides/talk/2/");
  });

  test("trailingSlash presenter view navigates on /presenter/N/ routes", async () => {
    const slashed = new Hinote({ document: { trailingSlash: true } })
      .slide(<p>one</p>)
      .slide(<p>two</p>);
    await open(
      "http://localhost/slides/talk/presenter/",
      slashed,
      "broadcast",
      "/slides/talk",
    );
    await settle();
    expect(location.pathname).toBe("/slides/talk/presenter/1/");
    await press("ArrowRight");
    expect(location.pathname).toBe("/slides/talk/presenter/2/");
  });
});
