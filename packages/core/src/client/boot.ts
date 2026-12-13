import type { HinoteClient, Observed } from "./api.ts";
// The page's runtime: fetching and showing slides, steps, sync, the presenter
// view, and window.hinote. main.ts starts it; tests start it on a rendered page.
//
// A served page holds one slide. Moving to another fetches that slide's route,
// the same page a browser would get by opening it, and swaps its slide in, so
// whatever the server runs in front of a slide runs for every move. The single
// file holds every slide in a <template> and takes them from there.
import {
  parseHash,
  parseStepQuery,
  slideHash,
  slideHref,
  withStepQuery,
} from "./location.ts";
import { renderNotes } from "./notes.ts";
import { float, type Floating, pictureInPicture } from "./pip.ts";
import {
  clampPosition,
  createPlayer,
  isEventMessage,
  isEventName,
  nextPosition,
  normalizePointer,
  type Player,
  type Position,
  type Role,
  type SyncMessage,
} from "./player.ts";

type Port = {
  post(message: SyncMessage): void;
  listen(handler: (message: unknown) => void): void;
};

// The built file is one audience view with nothing to sync with.
const NO_PORT: Port = { post() {}, listen() {} };

// A URL of the deck, from its root.
const fromRoot = (path: string) => new URL(path, document.baseURI).href;

// Pages on a static host have no server behind them, so windows of one
// browser talk directly: a presenter on the laptop, the audience view on the projector.
function broadcastPort(channel: string): Port {
  const broadcast = new BroadcastChannel(`hinote-sync:${channel}`);
  return {
    post: (message) => broadcast.postMessage(message),
    listen: (handler) => {
      broadcast.onmessage = (event) => handler(event.data);
    },
  };
}

function isReload(message: unknown): boolean {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === "reload"
  );
}

// Under `hinote dev` without the presenter, a page only listens for reloads.
function reloadPort(channel: string): Port {
  const query = new URLSearchParams({ id: crypto.randomUUID(), channel });
  const events = new EventSource(fromRoot(`_hinote/events?${query}`));
  events.onmessage = (event) => {
    if (isReload(JSON.parse(event.data))) location.reload();
  };
  return NO_PORT;
}

// A served page listens on the deck's SSE stream and sends with POST, so pages
// on other devices follow too. The server sends `reload` after `hinote dev` reloads.
function serverPort(channel: string): Port {
  const id = crypto.randomUUID();
  // The deck root names the channel, so decks mounted side by side stay apart.
  const query = new URLSearchParams({ id, channel });
  const events = new EventSource(fromRoot(`_hinote/events?${query}`));
  const post = (message: SyncMessage) => {
    void fetch(fromRoot("_hinote/sync"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channel, from: id, message }),
    }).catch(() => {});
  };
  // A message sent before the stream opened gets no answer, so greet again on (re)connect.
  events.onopen = () => post({ type: "hello" });
  return {
    post,
    listen: (handler) => {
      events.onmessage = (event) => {
        const message: unknown = JSON.parse(event.data);
        if (isReload(message)) location.reload();
        else handler(message);
      };
    },
  };
}

// The steps an element reserved, as `data-hinote-play="from-to"`.
function reservedSteps(
  el: Element | null,
): { from: number; to: number } | undefined {
  const match = /^(\d+)-(\d+)$/.exec(
    el?.getAttribute("data-hinote-scenes") ??
      el?.getAttribute("data-hinote-play") ??
      "",
  );
  return match ? { from: Number(match[1]), to: Number(match[2]) } : undefined;
}

function stepCount(slide: Element): number {
  let count = 0;
  for (const el of slide.querySelectorAll<HTMLElement>("[data-hinote-step]")) {
    count = Math.max(count, Number(el.dataset.hinoteStep));
  }
  for (const el of slide.querySelectorAll(
    "[data-hinote-play], [data-hinote-scenes]",
  )) {
    count = Math.max(count, reservedSteps(el)?.to ?? 0);
  }
  return count;
}

function childScenes(group: HTMLElement): HTMLElement[] {
  return [...group.children].filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement && el.hasAttribute("data-hinote-state"),
  );
}

// Which scene a <States> group shows once `revealed` steps are out.
// The group reserves one step per scene after the first.
function sceneIndex(group: HTMLElement, revealed: number): number {
  const scenes = childScenes(group);
  const range = reservedSteps(group);
  if (!range || scenes.length === 0) return 0;
  if (revealed < range.from) return 0;
  return Math.min(scenes.length - 1, revealed - range.from + 1);
}

// Hides the steps of one slide that come after `revealed`, and the scenes
// that are not showing then.
function showStep(slide: ParentNode, revealed: number): void {
  for (const el of slide.querySelectorAll<HTMLElement>("[data-hinote-step]"))
    el.classList.toggle("is-hidden", Number(el.dataset.hinoteStep) > revealed);
  for (const group of slide.querySelectorAll<HTMLElement>(
    "[data-hinote-states]",
  )) {
    const scenes = childScenes(group);
    const index = sceneIndex(group, revealed);
    for (const [i, scene] of scenes.entries())
      scene.classList.toggle("is-hidden", i !== index);
  }
}

function sceneChanges(
  slide: HTMLElement,
  fromStep: number,
  toStep: number,
): boolean {
  for (const group of slide.querySelectorAll<HTMLElement>(
    "[data-hinote-states]",
  ))
    if (sceneIndex(group, fromStep) !== sceneIndex(group, toStep)) return true;
  return false;
}

// A step that keeps its box does not start this. Its neighbors did not move,
// and a view-transition name would replace the fade.
function layoutChanges(
  slide: HTMLElement,
  fromStep: number,
  toStep: number,
): boolean {
  for (const el of slide.querySelectorAll(
    "[data-hinote-step][data-hinote-space='drop']",
  )) {
    const at = Number(el.getAttribute("data-hinote-step"));
    const wasHidden = at > fromStep;
    const nowHidden = at > toStep;
    if (wasHidden !== nowHidden) return true;
  }
  return false;
}

function inHiddenStep(
  el: Element,
  root: HTMLElement,
  revealed: number,
): boolean {
  let step = el.closest<HTMLElement>("[data-hinote-step]");
  while (step && root.contains(step)) {
    if (Number(step.dataset.hinoteStep) > revealed) return true;
    step =
      step.parentElement?.closest<HTMLElement>("[data-hinote-step]") ?? null;
  }
  return false;
}

function inHiddenScene(el: Element, revealed: number): boolean {
  const scene = el.closest<HTMLElement>("[data-hinote-state]");
  if (!scene) return false;
  const group = scene.parentElement;
  if (
    !(group instanceof HTMLElement) ||
    !group.hasAttribute("data-hinote-states")
  )
    return false;
  return childScenes(group)[sceneIndex(group, revealed)] !== scene;
}

// Runs code an author wrote, so that one that throws does not stop the rest.
function attempt(task: () => void): void {
  try {
    task();
  } catch (error) {
    console.error(error);
  }
}

// An <svg> root clones as an SVGElement, which is not an HTMLElement.
type Styled = HTMLElement | SVGElement;

function isStyled(node: Node | null | undefined): node is Styled {
  return node instanceof HTMLElement || node instanceof SVGElement;
}

function chromeAt(
  root: HTMLElement | undefined,
  revealed: number,
): Map<string, Styled> {
  const found = new Map<string, Styled>();
  if (!root) return found;
  const page = root.querySelector<HTMLElement>(":scope > .hinote-page");
  if (page) found.set("hinote-page", page);
  for (const el of root.querySelectorAll("[data-hinote-chrome]")) {
    if (!isStyled(el) || el.closest("[data-hinote-morph]") !== null) continue;
    const key = el.dataset.hinoteChrome ?? "";
    if (!/^[\w-]+$/.test(key)) continue;
    const name = `hinote-chrome-${key}`;
    if (found.has(name)) continue;
    if (inHiddenScene(el, revealed) || inHiddenStep(el, root, revealed))
      continue;
    found.set(name, el);
  }
  return found;
}

// The <Morph> elements showing once `revealed` steps are out. A twin inside
// a later step, or in another scene, stays out of a pair.
function morphsAt(
  root: HTMLElement | undefined,
  revealed: number,
): Map<string, Styled> {
  const found = new Map<string, Styled>();
  if (!root) return found;
  for (const el of root.querySelectorAll("[data-hinote-morph]")) {
    if (!isStyled(el)) continue;
    const key = el.dataset.hinoteMorph ?? "";
    if (!/^[\w-]+$/.test(key) || found.has(key)) continue;
    if (inHiddenScene(el, revealed) || inHiddenStep(el, root, revealed))
      continue;
    found.set(key, el);
  }
  return found;
}

let ghostSerial = 0;

// The element being copied keeps its ids. A marker or gradient addressed as
// url(#id) or href="#id" has to live in the copy: a scene with display:none
// does not paint one for anybody else.
function isolateIds(root: Element): void {
  const nodes = [
    ...(root.hasAttribute("id") ? [root] : []),
    ...root.querySelectorAll("[id]"),
  ];
  if (nodes.length === 0) return;
  const ids = new Map<string, string>();
  for (const node of nodes) {
    const id = node.getAttribute("id");
    if (!id) continue;
    let next = "";
    do {
      next = `hinote-ghost-${ghostSerial++}`;
    } while (document.getElementById(next) !== null);
    // References name the first element that had this id. A repeated id
    // still has to change, or it matches the element being copied.
    if (!ids.has(id)) ids.set(id, next);
    node.setAttribute("id", next);
  }
  if (ids.size === 0) return;
  const ordered = [...ids.entries()].sort((a, b) => b[0].length - a[0].length);
  // Not a character an id or a style rule uses. It keeps a rewritten id from
  // being read again as one that still has to change.
  const hold = "\uE000";
  const release = (value: string) => value.replaceAll(hold, "");
  const urls = (value: string) =>
    value.replace(
      /url\(\s*(['"]?)#([^"')\s]+)\1\s*\)/g,
      (full, _quote: string, id: string) => {
        const to = ids.get(id);
        return to === undefined ? full : `url(#${hold}${to}${hold})`;
      },
    );
  const hash = (value: string) => {
    if (!value.startsWith("#")) return value;
    const to = ids.get(value.slice(1));
    return to === undefined ? value : `#${to}`;
  };
  const selectors = (css: string) => {
    let next = urls(css);
    for (const [id, to] of ordered) {
      next = next.replace(
        new RegExp(
          `#${id.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}(?![\\w-])`,
          "g",
        ),
        () => `#${hold}${to}${hold}`,
      );
    }
    return release(next);
  };
  const visit = (node: Element) => {
    for (const name of node.getAttributeNames()) {
      if (name === "id") continue;
      const value = node.getAttribute(name);
      if (value === null) continue;
      const next =
        name === "style" ? selectors(value) : release(hash(urls(value)));
      if (next !== value) node.setAttribute(name, next);
    }
    if (node.localName === "style" && node.textContent !== null) {
      const next = selectors(node.textContent);
      if (next !== node.textContent) node.textContent = next;
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
}

// cloneNode copies the canvas element and not the bitmap it shows.
// Inherited type and color. The clone's own rules still win, because an
// inline style on a child beats one on the clone.
const PAINT = [
  "color",
  "fontStyle",
  "fontWeight",
  "fontSize",
  "lineHeight",
  "fontFamily",
  "letterSpacing",
  "textTransform",
] as const;

function carryPaint(source: Element, ghost: Styled): void {
  const from = getComputedStyle(source);
  for (const property of PAINT) ghost.style[property] = from[property];
}

function copyCanvases(source: Element, clone: Element): void {
  const from = canvasesIn(source);
  const to = canvasesIn(clone);
  for (let index = 0; index < from.length; index++) {
    const src = from[index];
    const dst = to[index];
    if (src === undefined || dst === undefined) continue;
    if (src.width === 0 || src.height === 0) continue;
    dst.width = src.width;
    dst.height = src.height;
    const context = dst.getContext("2d");
    if (context === null) continue;
    try {
      context.drawImage(src, 0, 0);
    } catch {
      // A tainted canvas cannot be read, and the transition still runs.
    }
  }
}

function canvasesIn(root: Element): HTMLCanvasElement[] {
  const found: HTMLCanvasElement[] = [];
  if (root instanceof HTMLCanvasElement) found.push(root);
  for (const node of root.querySelectorAll("canvas"))
    if (node instanceof HTMLCanvasElement) found.push(node);
  return found;
}

// A border box in a slide's own coordinates, before `.slide`'s scale. A viewport
// rect goes stale when the window is resized; this one does not.
type SlideBox = { x: number; y: number; width: number; height: number };

function boxInSlide(slide: HTMLElement, rect: DOMRect): SlideBox {
  const origin = slide.getBoundingClientRect();
  const width = slide.offsetWidth;
  const scale = width > 0 && origin.width > 0 ? origin.width / width : 1;
  return {
    x: (rect.left - origin.left) / scale,
    y: (rect.top - origin.top) / scale,
    width: rect.width / scale,
    height: rect.height / scale,
  };
}

// A copy of a slide scaled into `box`, which keeps the canvas ratio in CSS.
function fillThumb(box: HTMLElement, slide: HTMLElement, revealed: number) {
  const copy = slide.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return;
  showStep(copy, revealed);
  box.replaceChildren(copy);
}

function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

// The timer survives reloads from `hinote dev`, so editing during a rehearsal
// does not restart it. Storage can be unavailable; then it starts at load.
const TIMER_KEY = "hinote-timer-start";

function timerStart(reset = false): number {
  const now = Date.now();
  try {
    const saved = Number(sessionStorage.getItem(TIMER_KEY));
    if (!reset && saved > 0 && saved <= now) return saved;
    sessionStorage.setItem(TIMER_KEY, String(now));
  } catch {}
  return now;
}

// A slide as the server drew it, before any script changed it, and the CSS and
// scripts its page carries. The page shows copies, so previews stay as drawn.
type Drawn = {
  slide: HTMLElement;
  css?: Element;
  scripts: Element[];
};

type Slides = {
  // Every slide's href, relative to the deck root, in order.
  readonly hrefs: readonly string[];
  // The slide, or undefined when its route answered with something that is
  // not a slide of this deck, such as a redirect to a sign-in page.
  load(index: number, prefetch?: boolean): Promise<Drawn | undefined>;
  // Forgets the slides it fetched except these.
  keep(indices: readonly number[]): void;
};

function drawnCopy(slide: HTMLElement): HTMLElement {
  const copy = slide.cloneNode(true);
  if (!(copy instanceof HTMLElement)) throw new Error("Not an element.");
  copy.classList.remove("is-active");
  return copy;
}

// Slides fetched from their routes. Whether a page is fresh is the server's
// call, through the HTTP cache: the page keeps a fetched slide only while it is
// near the one shown, or until the next reload.
// The page says how many slides the deck has; their routes follow from that.
function servedSlides(
  index: number,
  current: Drawn | undefined,
  role: Role,
): Slides {
  const count = Number(document.documentElement.dataset.hinoteCount ?? 0);
  const trailingSlash = document.documentElement.hasAttribute(
    "data-hinote-trailing-slash",
  );
  const hrefs = Array.from({ length: count }, (_, slide) =>
    slideHref(role, slide, trailingSlash),
  );
  const fetched = new Map<number, Promise<Drawn | undefined>>();
  if (current) fetched.set(index, Promise.resolve(current));
  const fetchSlide = async (
    href: string,
    prefetch: boolean,
  ): Promise<Drawn | undefined> => {
    // `Purpose` tells middleware that counts or charges for a slide that no
    // one has opened this one yet.
    const response = await fetch(fromRoot(href), {
      headers: prefetch ? { purpose: "prefetch" } : {},
    });
    if (response.redirected) return undefined;
    const doc = new DOMParser().parseFromString(
      await response.text(),
      "text/html",
    );
    if (!doc.documentElement.hasAttribute("data-hinote-deck")) return undefined;
    const slide = doc.querySelector(".hinote-stage > .slide");
    if (!(slide instanceof HTMLElement)) return undefined;
    slide.classList.remove("is-active");
    // Images start loading now, so the slide does not enter without them.
    for (const img of slide.querySelectorAll("img[src]")) {
      const src = img.getAttribute("src");
      if (src) new Image().src = fromRoot(src);
    }
    return {
      slide,
      css: doc.querySelector("head > style[data-hinote-slide]") ?? undefined,
      scripts: [...doc.querySelectorAll("body > script")],
    };
  };
  return {
    hrefs,
    load(at, prefetch = false) {
      let slide = fetched.get(at);
      const href = hrefs[at];
      if (!slide && href !== undefined) {
        slide = fetchSlide(href, prefetch).catch(() => undefined);
        fetched.set(at, slide);
      }
      return slide ?? Promise.resolve(undefined);
    },
    keep(indices) {
      for (const at of fetched.keys())
        if (!indices.includes(at)) fetched.delete(at);
    },
  };
}

// The single file: the first slide on the stage, the rest in a <template>.
function bundledSlides(current: Drawn | undefined): Slides & {
  readonly all: readonly Drawn[];
} {
  const template = document.getElementById("hinote-slides");
  const rest =
    template instanceof HTMLTemplateElement
      ? [...template.content.children].filter(
          (el): el is HTMLElement =>
            el instanceof HTMLElement && el.classList.contains("slide"),
        )
      : [];
  const all: Drawn[] = [
    ...(current ? [current] : []),
    ...rest.map((slide) => ({ slide, scripts: [] })),
  ];
  return {
    all,
    hrefs: all.map((_, index) => slideHash(index)),
    load: (index) => Promise.resolve(all[index]),
    keep() {},
  };
}

// The key a script runs once under: its name, or the URL it loads.
function scriptKey(script: Element): string | undefined {
  const name = script.getAttribute("data-hinote-script");
  if (name) return `name:${name}`;
  const src = script.getAttribute("src");
  return src ? `src:${fromRoot(src)}` : undefined;
}

// A script copied from another document does not run, so it is made anew.
function freshScript(script: Element): HTMLScriptElement {
  const fresh = document.createElement("script");
  for (const { name, value } of script.attributes)
    fresh.setAttribute(name, value);
  fresh.textContent = script.textContent;
  return fresh;
}

type PresenterView = {
  show(position: Position): void;
  // Returns true when it used the key.
  key(key: string): boolean;
  // Whether the laser pointer follows the mouse to the audience.
  readonly laser: boolean;
};

// The laser survives reloads from `hinote dev`, like the timer.
const LASER_KEY = "hinote-laser";

// Off until the presenter turns it on. A choice stays for this tab, including reloads.
function savedLaser(): boolean {
  try {
    return sessionStorage.getItem(LASER_KEY) === "on";
  } catch {
    return false;
  }
}

// How many slides the overview fetches at once.
const OVERVIEW_FETCHES = 4;

function presenterView(
  slides: Slides,
  steps: readonly (number | undefined)[],
  canvasWidth: number,
  actions: {
    go: (position: Position) => void;
    next: () => void;
    prev: () => void;
    // Called when the laser is turned off, to hide it on every page.
    laserOff: () => void;
  },
): PresenterView {
  const { go } = actions;
  const nextEl = document.getElementById("hinote-next");
  const timerEl = document.getElementById("hinote-timer");
  const clockEl = document.getElementById("hinote-clock");
  const overview = document.getElementById("hinote-overview");

  const sizes = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const box = entry.target;
      if (!(box instanceof HTMLElement)) continue;
      box.style.setProperty(
        "--hinote-scale",
        String(box.clientWidth / canvasWidth),
      );
    }
  });
  if (nextEl) sizes.observe(nextEl);

  let start = timerStart();
  const tick = () => {
    if (timerEl) timerEl.textContent = formatElapsed(Date.now() - start);
    if (clockEl)
      clockEl.textContent = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
  };
  tick();
  setInterval(tick, 1000);
  timerEl?.addEventListener("click", () => {
    start = timerStart(true);
    tick();
  });

  // Labels and pictures fill in as the overview fetches the slides, the
  // first time it opens.
  const items = slides.hrefs.map((_, index) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "hinote-overview-item";
    const box = document.createElement("div");
    box.className = "hinote-thumb";
    const label = document.createElement("span");
    label.className = "hinote-overview-label";
    label.textContent = `${index + 1}`;
    item.append(box, label);
    item.addEventListener("click", () => {
      go({ slide: index, step: 0 });
      setOverview(false);
    });
    sizes.observe(box);
    return { item, box, label };
  });
  overview?.replaceChildren(...items.map(({ item }) => item));
  let filled = false;
  const fillOverview = async () => {
    if (filled) return;
    filled = true;
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const index = next++;
        const drawn = await slides.load(index, true);
        const entry = items[index];
        if (!drawn || !entry) continue;
        fillThumb(entry.box, drawn.slide, steps[index] ?? 0);
        const title = drawn.slide.dataset.title?.trim();
        if (title) entry.label.textContent = `${index + 1}. ${title}`;
      }
    };
    await Promise.all(Array.from({ length: OVERVIEW_FETCHES }, worker));
  };

  const setOverview = (open: boolean) => {
    overview?.classList.toggle("is-open", open);
    if (!open) return;
    void fillOverview();
    overview?.querySelector(".is-current")?.scrollIntoView({ block: "center" });
  };

  // The toolbar does what the keys do.
  let laser = savedLaser();
  const laserButton = document.querySelector<HTMLElement>(
    '[data-action="laser"]',
  );
  const setLaser = (on: boolean) => {
    laser = on;
    laserButton?.setAttribute("aria-pressed", String(on));
    try {
      sessionStorage.setItem(LASER_KEY, on ? "on" : "off");
    } catch {}
    if (!on) actions.laserOff();
  };
  setLaser(laser);
  bindActions("#hinote-toolbar", {
    prev: actions.prev,
    next: actions.next,
    overview: () =>
      setOverview(!(overview?.classList.contains("is-open") ?? false)),
    laser: () => setLaser(!laser),
  });

  // The preview of the next key press: the next step of this slide, or the
  // next slide, fetched now if it has not been. A later move wins.
  let preview = 0;
  return {
    get laser() {
      return laser;
    },
    show(position) {
      for (const [index, { item }] of items.entries())
        item.classList.toggle("is-current", index === position.slide);
      if (!nextEl) return;
      const next = nextPosition(position, steps);
      const asked = ++preview;
      if (!next) {
        nextEl.setAttribute("data-end", "");
        nextEl.replaceChildren();
        return;
      }
      void slides.load(next.slide, true).then((drawn) => {
        if (asked !== preview) return;
        if (!drawn) {
          nextEl.replaceChildren();
          return;
        }
        nextEl.removeAttribute("data-end");
        fillThumb(nextEl, drawn.slide, next.step);
      });
    },
    key(key) {
      const open = overview?.classList.contains("is-open") ?? false;
      if (key === "o" || key === "O") setOverview(!open);
      else if (key === "Escape" && open) setOverview(false);
      else if (key === "l" || key === "L") setLaser(!laser);
      else if (key === "p" || key === "P") actions.prev();
      else if (key === "n" || key === "N") actions.next();
      else return false;
      return true;
    },
  };
}

// Each button under `selector` with a data-action that names one runs it.
function bindActions(selector: string, actions: Record<string, () => void>) {
  for (const button of document.querySelectorAll<HTMLElement>(
    `${selector} [data-action]`,
  )) {
    const action = actions[button.dataset.action ?? ""];
    if (action) button.addEventListener("click", action);
  }
}

// When the page is idle, so fetching ahead does not delay what is on screen.
function whenIdle(task: () => void): void {
  if (typeof requestIdleCallback === "function") requestIdleCallback(task);
  else setTimeout(task, 50);
}

export function boot(): void {
  // <base href> is relative, so it would move with the URL as the page goes
  // from slide to slide. It is fixed to the deck root it names now.
  const base = document.querySelector("base");
  if (base) base.setAttribute("href", document.baseURI);
  const root = document.documentElement;
  const page = root.dataset.page;
  const single = page === "static";
  const role: Role = page === "presenter" ? "presenter" : "view";

  const deck = document.getElementById("deck");
  const stage = document.querySelector<HTMLElement>(".hinote-stage");
  const first =
    stage?.querySelector<HTMLElement>(":scope > .slide") ?? undefined;
  const firstIndex = single ? 0 : Number(first?.dataset.hinoteSlide ?? 1) - 1;
  // As the server drew it: the page's scripts have not run yet, and once they
  // do they change the live slide, such as a chart that redraws itself to grow
  // in, which a copy would catch half drawn.
  const initial: Drawn | undefined = first
    ? { slide: drawnCopy(first), scripts: [] }
    : undefined;
  const bundled = single ? bundledSlides(initial) : undefined;
  const slides = bundled ?? servedSlides(firstIndex, initial, role);
  const count = slides.hrefs.length;
  const steps: (number | undefined)[] = Array.from(
    { length: count },
    () => undefined,
  );
  if (bundled)
    for (const [index, drawn] of bundled.all.entries())
      steps[index] = stepCount(drawn.slide);
  else if (first) steps[firstIndex] = stepCount(first);

  const notesEl = document.getElementById("hinote-notes");
  const indicatorEl = document.getElementById("hinote-indicator");
  const pointerEl = document.getElementById("hinote-pointer");
  const sync = root.dataset.sync;
  const channel = new URL(".", document.baseURI).pathname;
  const port = single
    ? NO_PORT
    : sync === "server"
      ? serverPort(channel)
      : sync === "broadcast"
        ? broadcastPort(channel)
        : sync === "reload"
          ? reloadPort(channel)
          : NO_PORT;

  // Scripts already on the page ran as it loaded.
  const ran = new Set(
    [...document.scripts].flatMap((script) => scriptKey(script) ?? []),
  );

  const fit = () => {
    if (!deck || !stage) return;
    const style = (deck.ownerDocument.defaultView ?? window).getComputedStyle(
      deck,
    );
    const width =
      deck.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    const height =
      deck.clientHeight -
      parseFloat(style.paddingTop) -
      parseFloat(style.paddingBottom);
    const scale = Math.min(
      width / Number(stage.dataset.width),
      height / Number(stage.dataset.height),
    );
    if (scale > 0) deck.style.setProperty("--hinote-scale", String(scale));
  };
  fit();
  if (deck) new ResizeObserver(fit).observe(deck);

  const writeUrl = (position: Position) => {
    if (single) {
      history.replaceState(
        null,
        "",
        `${location.search}${slideHash(position.slide, position.step)}`,
      );
      return;
    }
    const href = slides.hrefs[position.slide];
    if (href === undefined) return;
    const pathname = new URL(href, document.baseURI).pathname;
    history.replaceState(
      null,
      "",
      withStepQuery(pathname, location.search, position.step),
    );
  };

  // Assigned once the player exists, since the overview navigates through it.
  let presenter: PresenterView | undefined;

  // The slide on the page and where it is in the deck.
  let slideEl: HTMLElement | undefined = first;
  let slideAt = firstIndex;
  if (first) first.classList.add("is-active");

  // Authors' events (window.hinote). Handlers run in order; one that throws
  // does not stop the others.
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  const emit = (name: string, data: unknown) => {
    for (const handler of listeners.get(name) ?? [])
      attempt(() => handler(data));
  };
  let current: Position = { slide: firstIndex, step: 0 };

  // hinote.observe: one check per observed element, run on every move. An
  // element's check goes when its slide leaves the page.
  const observers = new Map<() => void, HTMLElement | null>();
  const checkAll = () => {
    for (const check of observers.keys()) check();
  };
  const observe = (element: Element, handler: (state: Observed) => void) => {
    const slide = element.closest<HTMLElement>(".slide");
    const own = reservedSteps(element.closest("[data-hinote-play]"));
    const total = own ? own.to - own.from + 1 : slide ? stepCount(slide) : 0;
    let last: string | undefined;
    const check = () => {
      const active =
        slide !== null &&
        slide === slideEl &&
        stage?.contains(slide) === true &&
        current.slide === slideAt;
      const step = !active
        ? 0
        : own
          ? Math.min(total, Math.max(0, current.step - own.from + 1))
          : current.step;
      const key = `${active} ${step}`;
      if (key === last) return;
      last = key;
      attempt(() => handler({ active, step, steps: total }));
    };
    observers.set(check, slide);
    check();
    return () => {
      observers.delete(check);
    };
  };

  // hinote.mount: each setup runs for the matching elements of every slide
  // that enters; what it returns runs as the slide leaves.
  type Mount = {
    selector: string;
    setup: (element: HTMLElement) => void | (() => void);
  };
  const mounts = new Set<Mount>();
  const cleanups = new Map<HTMLElement, (() => void)[]>();
  const mountIn = (slide: HTMLElement, entry: Mount) => {
    const done = cleanups.get(slide) ?? [];
    cleanups.set(slide, done);
    for (const element of slide.querySelectorAll<HTMLElement>(entry.selector))
      attempt(() => {
        const cleanup = entry.setup(element);
        if (typeof cleanup === "function") done.push(cleanup);
      });
  };
  const unmount = (slide: HTMLElement) => {
    for (const [check, of] of observers) {
      if (of !== slide) continue;
      check();
      observers.delete(check);
    }
    for (const cleanup of cleanups.get(slide) ?? []) attempt(cleanup);
    cleanups.delete(slide);
  };

  const track = (position: Position) => {
    current = position;
    emit("position", position);
    checkAll();
  };

  const afterMove = (position: Position) => {
    presenter?.show(position);
    if (indicatorEl) {
      const marks = [...indicatorEl.children];
      if (marks.length !== count) {
        indicatorEl.replaceChildren(
          ...Array.from({ length: count }, () =>
            document.createElement("span"),
          ),
        );
      }
      for (const [index, mark] of [...indicatorEl.children].entries()) {
        if (!(mark instanceof HTMLElement)) continue;
        const total = steps[index] ?? 0;
        const state =
          index < position.slide
            ? "past"
            : index === position.slide
              ? "current"
              : "future";
        mark.dataset.state = state;
        const fill =
          state === "past"
            ? 1
            : state === "future"
              ? 0
              : total === 0
                ? 1
                : position.step / total;
        mark.style.setProperty("--hinote-fill", String(fill));
      }
      const stepTotal = steps[position.slide] ?? 0;
      indicatorEl.setAttribute(
        "aria-label",
        count === 0
          ? ""
          : `Slide ${position.slide + 1} of ${count}` +
              (stepTotal > 0 ? `, step ${position.step} of ${stepTotal}` : ""),
      );
    }
    if (notesEl)
      notesEl.replaceChildren(
        ...renderNotes(document, slideEl?.dataset.notes ?? ""),
      );
    if (count > 0) writeUrl(position);
  };

  // Puts a slide on the stage in place of the one there, then runs what it
  // needs: its CSS, the scripts the page has not run yet, and hinote.mount.
  const swap = (drawn: Drawn, entering: HTMLElement, index: number) => {
    const leaving = slideEl;
    slideEl = entering;
    slideAt = index;
    if (leaving) {
      unmount(leaving);
      leaving.remove();
    }
    stage?.append(entering);
    const css = drawn.css;
    const number = css?.getAttribute("data-hinote-slide");
    if (
      css &&
      number &&
      !document.head.querySelector(`style[data-hinote-slide="${number}"]`)
    ) {
      const style = document.createElement("style");
      style.setAttribute("data-hinote-slide", number);
      style.textContent = css.textContent;
      document.head.append(style);
    }
    for (const script of [
      ...entering.querySelectorAll("script"),
      ...drawn.scripts,
    ]) {
      const key = scriptKey(script);
      if (!key || ran.has(key)) continue;
      ran.add(key);
      if (entering.contains(script)) script.replaceWith(freshScript(script));
      else document.body.append(freshScript(script));
    }
    for (const entry of mounts) mountIn(entering, entry);
  };

  // A slide change animates with the transition of the slide it enters.
  // Elements that share a <Morph> name move as their own pairs on a slide
  // change, a <States> scene change, or a step that gives its box back,
  // whatever the transition, so "none" still runs a view transition when it
  // has pairs.
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let shown: Position | undefined;
  let named: Styled[] = [];
  let running: ViewTransition | undefined;
  // The DOM update of the view transition that has not run yet. A second key
  // can arrive before the browser calls it, and measuring then would read the
  // scene that is still hidden.
  let pending: (() => void) | undefined;
  const skipRunning = () => {
    const transition = running;
    if (!transition) return;
    running = undefined;
    const finish = Reflect.get(transition, "skip");
    if (typeof finish !== "function") return;
    try {
      Reflect.apply(finish, transition, []);
    } catch {
      // The DOM update still has to land.
    }
  };
  const flushPending = () => {
    const apply = pending;
    if (!apply) return;
    pending = undefined;
    skipRunning();
    apply();
  };
  // The last box of each morph name on this slide element, in the slide's own
  // coordinates, and the element that had it. A fresh copy of the slide has
  // none. <Morph resume> uses it when the previous scene did not.
  const remembered = new WeakMap<
    HTMLElement,
    Map<string, { box: SlideBox; el: Styled }>
  >();
  const unname = () => {
    for (const el of named) el.style.removeProperty("view-transition-name");
    named = [];
  };
  const nameAs = (el: Styled | undefined, name: string) => {
    if (!el) return;
    el.style.setProperty("view-transition-name", name);
    named.push(el);
  };
  const nameMorph = (el: Styled | undefined, key: string) =>
    nameAs(el, `hinote-morph-${key}`);
  const remember = (slide: HTMLElement, revealed: number) => {
    const memory =
      remembered.get(slide) ?? new Map<string, { box: SlideBox; el: Styled }>();
    remembered.set(slide, memory);
    for (const [name, el] of morphsAt(slide, revealed))
      memory.set(name, {
        box: boxInSlide(slide, el.getBoundingClientRect()),
        el,
      });
  };
  // One element can carry only one view-transition-name. A new element that
  // leaves another element's box, and several that leave one box, each need
  // their own old snapshot, so the old state gets a copy sitting at that box.
  // The copy stays inside the slide for the scale. It is not inside the
  // element that set the type and the color, and a class on the copy does
  // not bring those with it.
  const placeGhost = (
    host: HTMLElement,
    box: SlideBox,
    key: string,
    source: Styled | undefined,
  ) => {
    const copy = source?.cloneNode(true);
    const ghost = isStyled(copy) ? copy : document.createElement("div");
    if (source !== undefined) {
      isolateIds(ghost);
      copyCanvases(source, ghost);
      carryPaint(source, ghost);
    }
    ghost.setAttribute("data-hinote-ghost", "");
    ghost.setAttribute("aria-hidden", "true");
    // Appended, so a style the copied element already has stays, and these win.
    ghost.style.cssText += `;position:absolute;box-sizing:border-box;left:${box.x}px;top:${box.y}px;right:auto;bottom:auto;width:${box.width}px;height:${box.height}px;min-width:0;max-width:none;min-height:0;max-height:none;margin:0;transform:none;translate:none;scale:none;rotate:none;pointer-events:none`;
    ghost.style.removeProperty("view-transition-name");
    for (const node of ghost.querySelectorAll("*"))
      if (isStyled(node)) node.style.removeProperty("view-transition-name");
    host.append(ghost);
    nameMorph(ghost, key);
    return ghost;
  };
  const moveBetween = (
    before: Map<string, Styled>,
    after: Map<string, Styled>,
    memory: Map<string, { box: SlideBox; el: Styled }> | undefined,
    transition: string,
    direction: "forward" | "back",
    timing: HTMLElement,
    change: () => void,
    skip: boolean,
    chrome: { name: string; before: Styled; after: Styled }[] = [],
  ) => {
    const pairs: string[] = [];
    const arrived: {
      name: string;
      box: SlideBox;
      source?: Styled;
      host: HTMLElement;
    }[] = [];
    for (const [name, el] of after) {
      const previous = before.get(name);
      // The same node still moves when something stops taking space, a hidden
      // scene or a step that gives its box back. A box that did not move is
      // a no-op snapshot.
      if (previous) {
        pairs.push(name);
        continue;
      }
      const sourceName = el.dataset.hinoteFrom;
      const source =
        sourceName !== undefined ? before.get(sourceName) : undefined;
      const sourceSlide = source?.closest(".slide");
      if (source && sourceSlide instanceof HTMLElement) {
        arrived.push({
          name,
          box: boxInSlide(sourceSlide, source.getBoundingClientRect()),
          source,
          host: sourceSlide,
        });
        continue;
      }
      const resumed = el.hasAttribute("data-hinote-resume")
        ? memory?.get(name)
        : undefined;
      const host = el.closest(".slide");
      if (!resumed || !(host instanceof HTMLElement)) continue;
      arrived.push({ name, box: resumed.box, source: resumed.el, host });
    }
    const linked = pairs.length + arrived.length > 0;
    const scene = stage?.ownerDocument ?? document;
    const sceneRoot = scene.documentElement;
    if (
      skip ||
      reduceMotion.matches ||
      !scene.startViewTransition ||
      (!linked && transition === "none")
    ) {
      change();
      return;
    }
    sceneRoot.dataset.transition = transition;
    sceneRoot.dataset.direction = direction;
    for (const [property, value] of [
      ["--hinote-transition-duration", timing.dataset.transitionDuration],
      ["--hinote-transition-easing", timing.dataset.transitionEasing],
    ] as const) {
      if (value) sceneRoot.style.setProperty(property, value);
      else sceneRoot.style.removeProperty(property);
    }
    const pinned = transition === "none" ? [] : chrome;
    unname();
    for (const key of pairs) nameMorph(before.get(key), key);
    for (const item of pinned) nameAs(item.before, item.name);
    const ghosts = arrived.map(({ name, box, source, host }) =>
      placeGhost(host, box, name, source),
    );
    const dropGhosts = () => {
      for (const ghost of ghosts) ghost.remove();
    };
    // `skip` releases a transition whose update already ran, so the next one
    // can start. An update that has not run is applied by `flushPending`
    // before this measures, not here.
    skipRunning();
    let applied = false;
    const apply = () => {
      if (applied) return;
      applied = true;
      if (pending === apply) pending = undefined;
      unname();
      dropGhosts();
      change();
      for (const key of [...pairs, ...arrived.map(({ name }) => name)])
        nameMorph(after.get(key), key);
      for (const item of pinned) nameAs(item.after, item.name);
    };
    pending = apply;
    let transitionRun: ViewTransition;
    try {
      transitionRun = scene.startViewTransition(apply);
    } catch {
      if (!applied) {
        pending = undefined;
        dropGhosts();
        unname();
        change();
        applied = true;
      }
      return;
    }
    running = transitionRun;
    void transitionRun.finished.finally(() => {
      dropGhosts();
      if (running === transitionRun) unname();
    });
  };
  const display = (position: Position, drawn: Drawn | undefined) => {
    flushPending();
    const from = shown;
    shown = position;
    current = position;
    if (!drawn || !slideEl || position.slide === slideAt) {
      if (drawn && !slideEl) swap(drawn, activeCopy(drawn), position.slide);
      if (
        slideEl &&
        from &&
        position.slide === slideAt &&
        (sceneChanges(slideEl, from.step, position.step) ||
          layoutChanges(slideEl, from.step, position.step))
      ) {
        remember(slideEl, from.step);
        const before = morphsAt(slideEl, from.step);
        const after = morphsAt(slideEl, position.step);
        moveBetween(
          before,
          after,
          remembered.get(slideEl),
          "none",
          position.step >= from.step ? "forward" : "back",
          slideEl,
          () => {
            if (!slideEl) return;
            showStep(slideEl, position.step);
            track(position);
            afterMove(position);
          },
          false,
        );
        return;
      }
      if (slideEl) {
        showStep(slideEl, position.step);
        remember(slideEl, position.step);
      }
      track(position);
      afterMove(position);
      return;
    }
    const entering = activeCopy(drawn);
    showStep(entering, position.step);
    const chromeBefore = chromeAt(slideEl, from?.step ?? 0);
    const chromeAfter = chromeAt(entering, position.step);
    const chrome: { name: string; before: Styled; after: Styled }[] = [];
    for (const [name, afterEl] of chromeAfter) {
      const beforeEl = chromeBefore.get(name);
      if (beforeEl) chrome.push({ name, before: beforeEl, after: afterEl });
    }
    if (slideEl) remember(slideEl, from?.step ?? 0);
    const change = () => {
      swap(drawn, entering, position.slide);
      track(position);
      afterMove(position);
    };
    moveBetween(
      morphsAt(slideEl, from?.step ?? 0),
      morphsAt(entering, position.step),
      undefined,
      entering.dataset.transition ?? "none",
      position.slide > slideAt ? "forward" : "back",
      entering,
      change,
      from === undefined,
      chrome,
    );
  };

  // Fetches the slides either side of this one while the page is idle, and
  // forgets the others.
  const fetchAround = (index: number) => {
    slides.keep([index - 1, index, index + 1]);
    whenIdle(() => {
      for (const near of [index + 1, index - 1])
        if (near >= 0 && near < count) void slides.load(near, true);
    });
  };

  // Each move waits for its slide; a later move wins over one still waiting.
  let player: Player | undefined;
  let moves = 0;
  const show = (position: Position) => {
    const move = ++moves;
    if (position.slide === slideAt && slideEl) {
      display(position, undefined);
      return;
    }
    void slides.load(position.slide).then((drawn) => {
      if (move !== moves) return;
      if (!drawn) {
        // Not a slide of this deck: leave for whatever the server answered.
        const href = slides.hrefs[position.slide];
        if (!single && href !== undefined) location.assign(fromRoot(href));
        return;
      }
      steps[position.slide] = stepCount(drawn.slide);
      const settled = clampPosition(position, steps);
      if (settled.step !== position.step) player?.settle(settled);
      display(settled, drawn);
      fetchAround(settled.slide);
    });
  };

  const activeSlide = () => slideEl;

  const fromHash = single ? parseHash(location.hash) : undefined;
  const created = createPlayer({
    role,
    steps,
    initial: {
      slide: fromHash?.slide ?? (single ? 0 : firstIndex),
      step: single ? (fromHash?.step ?? 0) : parseStepQuery(location.search),
    },
    show,
    showPointer(pointer) {
      const active = activeSlide();
      if (!pointerEl || !active) return;
      const rect = active.getBoundingClientRect();
      pointerEl.style.left = `${rect.left + pointer.x * rect.width}px`;
      pointerEl.style.top = `${rect.top + pointer.y * rect.height}px`;
      pointerEl.style.opacity = pointer.active ? "1" : "0";
    },
    post: (message) => port.post(message),
  });
  player = created;
  if (!single && count > 0) fetchAround(firstIndex);
  port.listen((message) => {
    if (isEventMessage(message)) emit(message.name, message.data);
    else created.onMessage(message);
  });

  const api: HinoteClient = {
    role,
    sync:
      !single && (sync === "server" || sync === "broadcast") ? sync : "none",
    get position() {
      return current;
    },
    on(name: string, handler: (data: never) => void) {
      const handlers = listeners.get(name) ?? new Set();
      listeners.set(name, handlers);
      // The overloads in api.ts pair each name with its data, and emit only
      // calls a "position" handler with a Position.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const call = handler as (data: unknown) => void;
      handlers.add(call);
      if (name === "position") call(current);
      return () => handlers.delete(call);
    },
    mount(selector, setup) {
      const entry: Mount = { selector, setup };
      mounts.add(entry);
      if (slideEl) mountIn(slideEl, entry);
      return () => {
        mounts.delete(entry);
      };
    },
    observe,
    send(name, data) {
      if (!isEventName(name) || name === "position")
        throw new Error(`hinote.send: "${name}" is not an event name.`);
      emit(name, data);
      port.post({ type: "event", name, data });
    },
    toCanvas(event) {
      const slide = activeSlide();
      const rect = slide?.getBoundingClientRect();
      if (!rect || !stage || rect.width === 0) return { x: 0, y: 0 };
      return {
        x:
          ((event.clientX - rect.left) * Number(stage.dataset.width)) /
          rect.width,
        y:
          ((event.clientY - rect.top) * Number(stage.dataset.height)) /
          rect.height,
      };
    },
  };
  // Not declared here: @hinotejs/core/client declares the global for client files only.
  Reflect.set(globalThis, "hinote", api);

  // The laser is drawn only while it is on and the mouse is over the slide.
  let pointing = false;
  const point = (active: boolean, x = 0, y = 0) => {
    if (!active && !pointing) return;
    pointing = active;
    created.pointer(x, y, active, "local");
  };

  if (role === "presenter" && stage) {
    presenter = presenterView(slides, steps, Number(stage.dataset.width), {
      go: (position) => created.go(position, "local"),
      next: () => created.next(),
      prev: () => created.prev(),
      laserOff: () => point(false),
    });
    presenter.show(created.position);
  }

  // The single file prints every slide: they join the stage while it prints.
  if (bundled) {
    let printing: HTMLElement[] = [];
    window.addEventListener("beforeprint", () => {
      if (!slideEl) return;
      printing = bundled.all.map((drawn) => drawnCopy(drawn.slide));
      for (const [index, copy] of printing.entries()) {
        if (index === slideAt) continue;
        if (index < slideAt) slideEl.before(copy);
        else stage?.append(copy);
      }
    });
    window.addEventListener("afterprint", () => {
      for (const copy of printing) copy.remove();
      printing = [];
    });
  }

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen()?.catch(() => {});
      return;
    }
    void document.documentElement.requestFullscreen()?.catch(() => {});
  };
  const fullscreenButton = document.getElementById("hinote-fullscreen");
  fullscreenButton?.addEventListener("click", toggleFullscreen);
  const controls = document.getElementById("hinote-controls");
  let hideControls = 0;
  let pointerOnControls = false;
  const revealControls = () => {
    if (!controls) return;
    controls.classList.add("is-shown");
    window.clearTimeout(hideControls);
    hideControls = window.setTimeout(() => {
      if (!pointerOnControls) controls.classList.remove("is-shown");
    }, 1600);
  };
  document.addEventListener("pointermove", revealControls);
  controls?.addEventListener("pointerenter", () => {
    pointerOnControls = true;
  });
  controls?.addEventListener("pointerleave", () => {
    pointerOnControls = false;
    revealControls();
  });
  document.addEventListener("fullscreenchange", () => {
    const on = document.fullscreenElement != null;
    fullscreenButton?.setAttribute("aria-pressed", String(on));
    fullscreenButton?.setAttribute(
      "aria-label",
      on ? "Exit full screen" : "Full screen",
    );
    fullscreenButton?.setAttribute(
      "title",
      on ? "Exit full screen (F)" : "Full screen (F)",
    );
  });
  bindActions("#hinote-nav", {
    prev: () => created.prev(),
    next: () => created.next(),
  });

  // The slide and its controls float in a window of their own, over other
  // apps, and come back when it closes.
  const pipButton = document.getElementById("hinote-pip");
  const pip =
    page === "view" && deck && window.top === window
      ? pictureInPicture()
      : undefined;
  let floating: Floating | undefined;
  let opening = false;
  const away = document.createElement("div");
  away.id = "hinote-pip-away";
  const awayText = document.createElement("p");
  awayText.textContent = "The slides are in picture-in-picture.";
  const awayButton = document.createElement("button");
  awayButton.type = "button";
  awayButton.textContent = "Bring them back";
  away.append(awayText, awayButton);
  const markPip = (on: boolean) => {
    pipButton?.setAttribute("aria-pressed", String(on));
    pipButton?.setAttribute(
      "aria-label",
      on ? "Back to the page" : "Picture in picture",
    );
    pipButton?.setAttribute(
      "title",
      on ? "Back to the page (I)" : "Picture in picture (I)",
    );
  };
  const togglePip = () => {
    if (floating) {
      floating.close();
      return;
    }
    if (!pip || !deck || opening) return;
    opening = true;
    const width = Math.min(480, Math.round(window.innerWidth / 2));
    const ratio =
      Number(stage?.dataset.height) / Number(stage?.dataset.width) || 9 / 16;
    const moving = [deck, controls].filter(
      (el): el is HTMLElement => el instanceof HTMLElement,
    );
    float(pip, moving, { width, height: Math.round(width * ratio) }, () => {
      floating = undefined;
      away.remove();
      markPip(false);
      fit();
    })
      .then((opened) => {
        floating = opened;
        const doc = opened.window.document;
        doc.addEventListener("keydown", onKey);
        doc.addEventListener("click", onClick);
        doc.addEventListener("pointermove", revealControls);
        opened.window.addEventListener("resize", fit);
        document.body.append(away);
        markPip(true);
        fit();
      })
      .catch(() => {})
      .finally(() => {
        opening = false;
      });
  };
  if (pip && pipButton) {
    pipButton.hidden = false;
    pipButton.addEventListener("click", togglePip);
  }
  awayButton.addEventListener("click", togglePip);

  const onKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (page === "view" && (event.key === "f" || event.key === "F")) {
      event.preventDefault();
      toggleFullscreen();
      return;
    }
    if (pip && (event.key === "i" || event.key === "I")) {
      event.preventDefault();
      togglePip();
      return;
    }
    if (presenter?.key(event.key) || created.key(event.key))
      event.preventDefault();
  };
  document.addEventListener("keydown", onKey);

  const onClick = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey) return;
    if (event.shiftKey || event.altKey) return;
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[data-hinote-to]");
    if (!link || !link.closest(".hinote-stage")) return;
    if (link.target && link.target !== "_self") return;
    const target = slides.hrefs.indexOf(link.getAttribute("href") ?? "");
    if (target < 0) return;
    event.preventDefault();
    created.go({ slide: target, step: 0 }, "local");
  };
  document.addEventListener("click", onClick);

  if (role === "presenter" && deck) {
    deck.addEventListener("pointermove", (event) => {
      const active = activeSlide();
      if (!active || !presenter?.laser) return;
      const normalized = normalizePointer(
        active.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      if (!normalized) point(false);
      else point(true, normalized.x, normalized.y);
    });
    deck.addEventListener("pointerleave", () => point(false));
  }
}

// A copy of a drawn slide to put on the stage.
function activeCopy(drawn: Drawn): HTMLElement {
  const copy = drawnCopy(drawn.slide);
  copy.classList.add("is-active");
  return copy;
}
