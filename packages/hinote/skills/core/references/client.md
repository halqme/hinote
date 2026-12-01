# Code in the browser

Slides are HTML rendered on the server. For anything interactive, put the code in a client module, a `*.client.tsx` file that exports `clientModule(import.meta.url, setup)`, import it in the slide with a relative path, and add it with `<Script module>`.

```tsx
// slides/poll.tsx
import { Hinote, Script } from "hinote";

import poll from "../components/poll.client.tsx";

export default new Hinote().slide(
  <section>
    <h2>Poll</h2>
    <div class="poll" />
    <Script module={poll} />
  </section>,
);
```

```tsx
// components/poll.client.tsx
/** @jsxImportSource hono/jsx/dom */
import { clientModule, type Position } from "hinote";
import { render } from "hono/jsx/dom";

export default clientModule(import.meta.url, (hinote) => {
  hinote.on("position", (position: Position) => position.slide);
  hinote.on("poll:vote", (choice) => count(choice as string));

  hinote.mount(".poll", (slot) => {
    render(
      <button onClick={() => hinote.send("poll:vote", "a")}>A</button>,
      slot,
    );
  });
});
```

- The server imports the module only to learn its URL; `setup` runs in the page, once, when the first slide that uses it enters, however many slides use it, with the page's `hinote`. Keep the module's top level free of browser code, such as `document`: the server reads it too.
- The hinote CLI bundles every client module for the browser in one build and has the page import it; in a server of your own, your build does, and the deck's import map names each bundle (see `--ref serving`). `hinote check` reports a module that does not bundle (`script`).
- `/** @jsxImportSource hono/jsx/dom */` at the top makes the file's JSX the DOM's, for TypeScript and for every bundler. A module without JSX needs nothing.
- A page holds one slide at a time: moving to another fetches it and swaps it in. So a script finds its elements with `hinote.mount(selector, setup)`, not `document.querySelectorAll`, which would see only the slide on screen when the script ran. `setup` runs for each matching element of every slide as the slide enters, now and later. What it returns, if a function, runs as the slide leaves. A slide that enters again comes back as the server drew it, and `setup` runs again.
- `hinote` exists only in the page; `hinote check` reports a `hinote.` in a slide (`browser-global`). `Position`, `Role`, and `HinoteClient` are types from `hinote`.
- The presenter's previews copy the slide's markup; `hinote.mount` never sees them.
- `<Script src="/js/built.js" />` loads a script you built yourself as it is.

## Code that plays with its slide

`hinote.observe(element, handler)` tells a script when the element's slide is shown and left, so an animation can start when its slide opens. Wrap the element in `<Play count={n}>` and the slide gives it n steps, numbered with its `<Step>`s; `step` then counts only those, from 0 to n:

```tsx
// slides/growth.tsx
import counter from "../components/counter.client.ts";

<Play count={2} class="counter">0</Play>
<Script module={counter} />
```

```ts
// components/counter.client.ts
import { clientModule } from "hinote";

export default clientModule(import.meta.url, (hinote) => {
  hinote.mount(".counter", (el) => {
    hinote.observe(el, ({ active, step }) => {
      el.textContent = active ? String(step * 100) : "0";
    });
  });
});
```

- The handler runs at once, then when `active` or `step` changes. Without `<Play>`, `step` is the slide's. It reports `active: false` one last time as its slide leaves the page, and then stops.
- An element outside the deck, such as a copy in the presenter's previews, is never active, so `observe` needs no `#deck`.

## hinote in the page

|                                    |                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| `hinote.role`                      | `"presenter"` or `"view"`                                                                      |
| `hinote.sync`                      | `"server"`, `"broadcast"`, or `"none"`: how far `send` reaches                                 |
| `hinote.position`                  | `{ slide, step }`, slide counted from 0                                                        |
| `hinote.on(name, handler)`         | Every event with that name; returns a function that stops it                                   |
| `hinote.on("position", handler)`   | Fires at once, then on every slide or step change                                              |
| `hinote.mount(selector, setup)`    | `setup(element)` for each match on every slide as it enters; what it returns runs as it leaves |
| `hinote.observe(element, handler)` | `{ active, step, steps }` for the element's slide, at once and on every change                 |
| `hinote.send(name, data)`          | To every page of the deck, this one included; JSON, a few KB at most; names without spaces     |
| `hinote.toCanvas(event)`           | Pointer position in canvas pixels of the current slide                                         |

- Under `hinote dev` with the presenter on, events reach every page through the server. Pages `hinote build` wrote for a static host reach other windows of the same browser. The built single file reaches only itself.
- A page opened later has not seen earlier events, and a reload starts with no step revealed. Keep state that others need to follow in one page (the presenter, say) and have it answer a request event: the leader sends the board with `hinote.send`, and a page that opens or reloads asks for it so it never starts behind.
- The slide is a scaled canvas: use `hinote.toCanvas(event)` instead of `clientX`.
