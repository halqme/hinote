import { describe, expect, test } from "bun:test";

import { type ErrorHandler, Hono } from "hono";

import { HinoteError } from "../src/errors.ts";
import {
  type AnyHinote,
  Card,
  Center,
  Cite,
  clientModule,
  Column,
  Contents,
  Flow,
  Grid,
  Hinote,
  hinote,
  type LayoutProps,
  Link,
  Morph,
  Play,
  presenter,
  Progress,
  sync,
  References,
  Row,
  Script,
  SectionBar,
  SectionDots,
  States,
  Step,
  Table,
  themes,
} from "../src/index.ts";

function textSlide(text: string) {
  return new Hinote().slide(() => <p>{text}</p>);
}

function deckOf(...slides: Hinote[]) {
  const app = new Hinote();
  for (const slide of slides) app.slide(slide);
  return app;
}

function served(deck: AnyHinote) {
  return new Hono()
    .use(presenter({ enabled: true }))
    .use(sync({ enabled: true }))
    .route("/", deck);
}

describe("Hinote", () => {
  test("renders one slide and keeps Japanese text", async () => {
    const html = await deckOf(textSlide("こんにちは")).render();
    expect(html).toContain("こんにちは");
    expect(html).toContain("<!doctype html>");
    expect(html).toContain('class="slide is-active"');
  });

  test("puts options on the slide, and notes on the presenter page only, escaped", async () => {
    const slide = new Hinote().slide(
      {
        title: "題",
        notes: "<script>alert(1)</script>",
        background: "#123456",
        class: "opening extra",
      },
      () => <h1>題</h1>,
    );
    const html = await deckOf(slide).renderSlide(0, "presenter");
    expect(html).toContain("<title>題</title>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    // Notes are for the presenter: the audience view and the built file never carry them.
    expect(await deckOf(slide).renderSlide(0)).not.toContain("alert(1)");
    expect(await deckOf(slide).render()).not.toContain("alert(1)");
    expect(html).toContain("opening extra");
    expect(html).toContain("#123456");
  });

  test("a deck title wins over slide titles", async () => {
    const deck = new Hinote({ document: { title: "全体" } }).slide(
      { title: "一枚目" },
      () => <p>x</p>,
    );
    expect(await deck.render()).toContain("<title>全体</title>");
  });

  test("flattens nested decks in order", async () => {
    const nested = new Hinote().slide(textSlide("BBB")).slide(textSlide("CCC"));
    const deck = new Hinote()
      .slide(textSlide("AAA"))
      .slide(nested)
      .slide(deckOf(textSlide("DDD")));
    const html = await deck.render();
    const positions = ["AAA", "BBB", "CCC", "DDD"].map((text) =>
      html.indexOf(text),
    );
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions]).toEqual(
      [...positions].sort((left, right) => left - right),
    );
  });

  test("a nested deck theme reaches its slides, and a slide theme still wins", async () => {
    const nested = new Hinote({ theme: { colors: { bg: "#aaaaaa" } } })
      .slide(textSlide("inherits"))
      .slide({ theme: { colors: { bg: "#bbbbbb" } } }, () => <p>own</p>);
    const html = await new Hinote()
      .slide(textSlide("plain"))
      .slide(nested)
      .render();
    const sections = html.split("<section").slice(1);
    expect(sections[0]).not.toContain("#aaaaaa");
    expect(sections[1]).toContain("--hinote-color-bg:#aaaaaa");
    expect(sections[2]).toContain("--hinote-color-bg:#bbbbbb");
    expect(sections[2]).not.toContain("#aaaaaa");
  });

  test("a render function receives its slide title and the sections around it", async () => {
    const heading = new Hinote().slide(
      { title: "Results" },
      ({ title, sections }) => <h2>{[...sections, title].join(" / ")}</h2>,
    );
    const deck = new Hinote({ section: "Talk" })
      .slide(
        new Hinote({ section: "Experiment 1" }).slide(
          new Hinote({ section: "1-1" }).slide(heading),
        ),
      )
      .slide(({ title, sections }) => (
        <p>{`${title ?? "untitled"} in ${sections.length}`}</p>
      ));
    const sections = (await deck.render()).split("<section").slice(1);
    expect(sections[0]).toContain(
      "<h2>Talk / Experiment 1 / 1-1 / Results</h2>",
    );
    expect(sections[1]).toContain("<p>untitled in 1</p>");
    expect(() => new Hinote({ section: 1 } as never)).toThrow(HinoteError);
  });

  test("a top-level lang is on every page, and a deck without one has no lang", async () => {
    const deck = new Hinote({ document: { lang: "ja" } }).slide(textSlide("x"));
    for (const html of [
      await deck.renderSlide(0),
      await deck.renderSlide(0, "presenter"),
      await deck.render(),
    ])
      expect(html).toMatch(/<html\b[^>]*\blang="ja"/);
    expect(
      await new Hinote({ document: { lang: "ja-JP" } })
        .slide(textSlide("x"))
        .render(),
    ).toMatch(/<html\b[^>]*\blang="ja-JP"/);
    expect(
      await new Hinote({ document: { lang: "zh-Hans" } })
        .slide(textSlide("x"))
        .render(),
    ).toMatch(/<html\b[^>]*\blang="zh-Hans"/);
    expect(await deckOf(textSlide("こんにちは")).render()).not.toMatch(
      /<html\b[^>]*\slang=/,
    );
  });

  test("lang must be a language tag, on the top-level deck only", () => {
    expect(() =>
      new Hinote({ document: { lang: "" } }).slide(textSlide("x")),
    ).toThrow(HinoteError);
    expect(() =>
      new Hinote({ document: { lang: "ja_JP" } }).slide(textSlide("x")),
    ).toThrow(HinoteError);
    expect(() =>
      new Hinote({ document: { lang: 'ja"><script>' } }).slide(textSlide("x")),
    ).toThrow(HinoteError);
    expect(() =>
      new Hinote({ document: { lang: 1 } } as never).slide(textSlide("x")),
    ).toThrow(HinoteError);
    const inner = new Hinote({ document: { lang: "en" } }).slide(
      textSlide("x"),
    );
    expect(() => new Hinote().slide(inner)).toThrow(HinoteError);
    expect(() =>
      new Hinote().slide({ lang: "ja" } as never, () => <p>x</p>),
    ).toThrow(HinoteError);
  });

  test("Link points at a slide id and gets the URL of its page, relative to the deck root", async () => {
    const deck = new Hinote()
      .slide(() => (
        <p>
          <Link to="method" class="next">
            Method
          </Link>
        </p>
      ))
      .slide(
        new Hinote({ section: "Experiment" })
          .slide(() => <p>setup</p>)
          .slide({ id: "method" }, () => <h2>Method</h2>),
      );
    const href = (html: string) =>
      /<a href="([^"]*)" data-hinote-to="method" class="next">Method<\/a>/.exec(
        html,
      )?.[1];

    expect(href(await deck.renderSlide(0))).toBe("3");
    expect(href(await deck.renderSlide(0, "presenter"))).toBe("presenter/3");
    // Mounted under /talk, the page names /talk/ as its root, so the link holds.
    const mounted = await new Hono().route("/talk", deck).request("/talk");
    const html = await mounted.text();
    expect(html).toContain('<base href="/talk/"/>');
    expect(href(html)).toBe("3");
    const single = await deck.render();
    expect(single).toContain('data-hinote-id="method"');
    expect(href(single)).toBe("#3");
    // One slide rendered alone, as check and inspect do, still resolves.
    const [first] = await deck.renderEach();
    expect(first && "html" in first && href(first.html)).toBe("#3");
  });

  test("Link passes target and rel on to the anchor", async () => {
    const deck = new Hinote()
      .slide(() => (
        <Link to="end" target="_blank" rel="noreferrer">
          End
        </Link>
      ))
      .slide({ id: "end" }, () => <p>end</p>);
    expect(await deck.renderSlide(0)).toContain(
      '<a href="2" data-hinote-to="end" target="_blank" rel="noreferrer">End</a>',
    );
  });

  test("Contents lists the deck's sections, links each to its first slide, and marks the current one", async () => {
    const toc = new Hinote().slide({ title: "Contents" }, (slide) => (
      <Contents slide={slide} />
    ));
    const deck = new Hinote()
      .slide(toc)
      .slide(
        new Hinote({ section: "Method" })
          .slide({ id: "method", title: "How we measured" }, () => <p>m</p>)
          .slide(new Hinote({ section: "Setup" }).slide(() => <p>s</p>)),
      )
      .slide(
        new Hinote({ section: "Results" }).slide(
          { title: "What we found" },
          (slide) => <Contents slide={slide} depth={1} />,
        ),
      );
    const [first, , , last] = (await deck.render()).split("<section").slice(1);
    // Linked by the first slide's id, with its title beside the name.
    expect(first).toMatch(
      /<a href="#2" data-hinote-to="method" class="hinote-contents-entry"><span class="hinote-contents-name">Method<\/span><span class="hinote-contents-title">How we measured<\/span><\/a>/,
    );
    // A first slide without an id gives the name without a link.
    expect(first).toContain(
      '<span class="hinote-contents-entry"><span class="hinote-contents-name">Setup</span></span>',
    );
    expect(first).not.toContain("is-current");
    // On a slide inside a section, that section is current, and depth stops nesting.
    expect(last).toMatch(
      /<li class="hinote-contents-item is-current" aria-current="true"><span class="hinote-contents-entry"><span class="hinote-contents-name">Results/,
    );
    expect(last).not.toContain("Setup");
    // Rendered alone, a slide still lists the whole deck.
    const alone = (await deck.renderEach())[3];
    expect(alone && "html" in alone && alone.html).toContain("Method");
    const flat = new Hinote().slide((slide) => (
      <Contents slide={slide} depth={0} />
    ));
    await expect(deckOf(flat).render()).rejects.toThrow("<Contents depth>");
  });

  test("Contents with skipCurrent leaves out the section the slide is in", async () => {
    const deck = new Hinote().slide(
      new Hinote({ section: "Part" })
        .slide(
          new Hinote({ section: "Contents" }).slide((slide) => (
            <Contents slide={slide} skipCurrent />
          )),
        )
        .slide(new Hinote({ section: "Method" }).slide(textSlide("m"))),
    );
    const html = await deck.render();
    expect(html).not.toContain(">Contents<");
    // The section around it is current too, but it is not the slide's own.
    expect(html).toContain(">Part<");
    expect(html).toContain(">Method<");
  });

  test("SectionBar, SectionDots, and Progress show where the slide is in the deck", async () => {
    const indicators = new Hinote().slide((slide) => (
      <div>
        <SectionBar slide={slide} />
        <SectionDots slide={slide} />
        <Progress slide={slide} />
      </div>
    ));
    const deck = new Hinote()
      .slide(textSlide("cover"))
      .slide(
        new Hinote({ section: "Method" })
          .slide({ id: "method" }, () => <p>m</p>)
          .slide(indicators)
          .slide(textSlide("m3")),
      )
      .slide(new Hinote({ section: "Results" }).slide(textSlide("r")));
    const third = (await deck.render()).split("<section").slice(1)[2] ?? "";
    // The bar links the sections and marks the one the slide is in.
    expect(third).toMatch(
      /<li class="hinote-section-bar-item is-current" aria-current="true"><a href="#2" data-hinote-to="method" class="hinote-section-bar-name">Method<\/a><\/li><li class="hinote-section-bar-item"><span class="hinote-section-bar-name">Results<\/span>/,
    );
    // Method has three slides, and this is its second.
    expect(third).toContain('aria-label="Method: slide 2 of 3"');
    expect(third).toContain('<li></li><li class="is-current"></li><li></li>');
    // Slide 3 of 5, with ticks where Method (slide 2) and Results (slide 5) start.
    expect(third).toContain('aria-valuenow="3"');
    expect(third).toContain("--hinote-progress:0.6");
    expect(third).toContain("--hinote-at:0.2");
    expect(third).toContain("--hinote-at:0.8");
    // Outside every section there are no dots.
    const first = new Hinote().slide((slide) => <SectionDots slide={slide} />);
    expect(await first.render()).not.toContain('hinote-section-dots"');
  });

  test("SectionBar, SectionDots, and Progress mark themselves as chrome by default, and take morph={false} or a custom name", async () => {
    const deck = new Hinote().slide(
      new Hinote({ section: "Method" })
        .slide((slide) => (
          <div>
            <SectionBar slide={slide} />
            <SectionDots slide={slide} />
            <Progress slide={slide} />
          </div>
        ))
        .slide((slide) => (
          <div>
            <SectionBar slide={slide} morph={false} />
            <SectionDots slide={slide} morph={false} />
            <Progress slide={slide} morph={false} />
          </div>
        ))
        .slide((slide) => (
          <div>
            <SectionBar slide={slide} morph="top-bar" />
            <SectionDots slide={slide} morph="top-dots" />
            <Progress slide={slide} morph="top-progress" />
            <Progress slide={slide} morph={true} />
          </div>
        ))
        .slide((slide) => (
          <Morph name="bar">
            <Progress slide={slide} />
          </Morph>
        )),
    );
    const sections = (await deck.render()).split("<section").slice(1);
    expect(sections[0]).toContain('data-hinote-chrome="section-bar"');
    expect(sections[0]).toContain('data-hinote-chrome="section-dots"');
    expect(sections[0]).toContain('data-hinote-chrome="progress"');
    expect(sections[1]).not.toContain("data-hinote-chrome");
    expect(sections[2]).toContain('data-hinote-chrome="top-bar"');
    expect(sections[2]).toContain('data-hinote-chrome="top-dots"');
    expect(sections[2]).toContain('data-hinote-chrome="top-progress"');
    expect(sections[2]).toContain('data-hinote-chrome="progress"');
    expect(sections[3]).toContain('data-hinote-morph="bar"');
    expect(sections[3]).toContain('data-hinote-chrome="progress"');
  });

  test("indicators reject malformed morph names and duplicate chrome names on one slide", async () => {
    for (const render of [
      () =>
        new Hinote()
          .slide((slide) => <Progress slide={slide} morph="" />)
          .render(),
      () =>
        new Hinote()
          .slide((slide) => <SectionBar slide={slide} morph="bad name" />)
          .render(),
      () =>
        new Hinote()
          .slide((slide) => <SectionDots slide={slide} morph="bad name" />)
          .render(),
    ]) {
      await expect(render()).rejects.toThrow(/morph> must be/);
    }

    const duplicate = new Hinote().slide((slide) => (
      <div>
        <Progress slide={slide} />
        <Progress slide={slide} />
      </div>
    ));
    await expect(duplicate.render()).rejects.toThrow(
      /Slide 1 has two chrome elements named "progress"/,
    );

    const acrossScenes = new Hinote().slide((slide) => (
      <States>
        <Progress slide={slide} />
        <Progress slide={slide} />
      </States>
    ));
    expect(await acrossScenes.render()).toContain(
      'data-hinote-chrome="progress"',
    );
  });

  test("two nested decks with one section next to each other are one entry", async () => {
    const deck = new Hinote()
      .slide(new Hinote({ section: "Part" }).slide(textSlide("a")))
      .slide(new Hinote({ section: "Part" }).slide(textSlide("b")))
      .slide((slide) => <Contents slide={slide} />);
    const html = await deck.render();
    expect(html.match(/hinote-contents-name">Part</g)).toHaveLength(1);
  });

  test("Cite numbers sources across the deck, and References lists the cited ones in that order", async () => {
    const sources = {
      knuth: "Knuth, Structured Programming with go to Statements, 1974.",
      unused: "Never cited.",
      vaswani: (
        <>
          Vaswani et al., <i>Attention Is All You Need</i>, 2017.
        </>
      ),
    };
    const deck = new Hinote()
      .slide(() => (
        <p>
          Attention <Cite source="vaswani" />
        </p>
      ))
      .slide(
        new Hinote({ section: "Method" }).slide(() => (
          <p>
            Both <Cite source={["knuth", "vaswani"]} />, again{" "}
            <Cite source="vaswani" />
          </p>
        )),
      )
      .slide(() => <References sources={sources} />);
    const cites = (html: string) =>
      [...html.matchAll(/class="hinote-cite">([^<]*)</g)].map(([, n]) => n);
    const listed = (html: string) =>
      [...html.matchAll(/<li data-hinote-source="(\w+)" value="(\d+)">/g)].map(
        ([, name, n]) => `${n} ${name}`,
      );

    const html = await deck.render();
    expect(cites(html)).toEqual(["[1]", "[1, 2]", "[1]"]);
    expect(listed(html)).toEqual(["1 vaswani", "2 knuth"]);
    expect(html).toContain("<i>Attention Is All You Need</i>");
    expect(html).toContain('<li data-hinote-source="unused" hidden="">');

    // Each slide rendered alone, as check and inspect do, keeps the deck's numbers.
    const each = await deck.renderEach();
    const pages = each.map((result) => ("html" in result ? result.html : ""));
    expect(pages.flatMap(cites)).toEqual(["[1]", "[1, 2]", "[1]"]);
    expect(listed(pages[2] ?? "")).toEqual(["1 vaswani", "2 knuth"]);
  });

  test("citing a source References does not list, or a malformed name, is an error", async () => {
    const deck = new Hinote()
      .slide(() => <Cite source="nowhere" />)
      .slide(() => <References sources={{ knuth: "Knuth." }} />);
    await expect(deck.render()).rejects.toThrow('Slide 1 cites "nowhere"');
    await expect(
      deckOf(new Hinote().slide(() => <Cite source="two words" />)).render(),
    ).rejects.toThrow(HinoteError);
    await expect(
      deckOf(new Hinote().slide(() => <Cite source={[]} />)).render(),
    ).rejects.toThrow(HinoteError);
  });

  test("a duplicate slide id, an unknown target, or a malformed id is an error", async () => {
    const twice = new Hinote()
      .slide({ id: "a" }, () => <p>1</p>)
      .slide(new Hinote().slide({ id: "a" }, () => <p>2</p>));
    await expect(twice.render()).rejects.toThrow('both have the id "a"');
    const unknown = new Hinote().slide(() => <Link to="nowhere">?</Link>);
    await expect(unknown.render()).rejects.toThrow('"nowhere"');
    expect(() => new Hinote().slide({ id: "two words" }, () => <p />)).toThrow(
      HinoteError,
    );
    await expect(
      deckOf(new Hinote().slide(() => <Link to="a b">x</Link>)).render(),
    ).rejects.toThrow(HinoteError);
  });

  test("only the top-level deck may set document", () => {
    const inner = new Hinote({ document: { aspect: "4:3" } }).slide(
      textSlide("x"),
    );
    expect(() => new Hinote().slide(inner)).toThrow(HinoteError);
    const titled = new Hinote({ document: { title: "t" } }).slide(
      textSlide("x"),
    );
    expect(() => new Hinote().slide(titled)).toThrow(HinoteError);
    const numbered = new Hinote({ document: { pageNumber: true } }).slide(
      textSlide("x"),
    );
    expect(() => new Hinote().slide(numbered)).toThrow(HinoteError);
    const withAssets = new Hinote({
      document: { assets: ["../shared"] },
    }).slide(textSlide("x"));
    expect(() => new Hinote().slide(withAssets)).toThrow(HinoteError);
    // The error names what was set and where it belongs.
    expect(() => new Hinote().slide(inner)).toThrow(
      expect.objectContaining({
        code: "deck-option",
        message: expect.stringContaining('"document"'),
        hint: expect.stringContaining("the Hinote that deck.tsx exports"),
      }),
    );
  });

  test("document.assets accepts an array of non-empty directory paths and rejects invalid values", () => {
    const dirs = ["../shared", "../../node_modules"];
    const deck = new Hinote({ document: { assets: dirs } });
    expect(deck.config.document?.assets).toEqual([
      "../shared",
      "../../node_modules",
    ]);
    dirs.push("../other");
    expect(deck.config.document?.assets).toEqual([
      "../shared",
      "../../node_modules",
    ]);

    expect(
      () => new Hinote({ document: { assets: "../shared" as never } }),
    ).toThrow(HinoteError);
    expect(() => new Hinote({ document: { assets: [""] } })).toThrow(
      HinoteError,
    );
    expect(() => new Hinote({ document: { assets: ["   "] } })).toThrow(
      HinoteError,
    );
    expect(() => new Hinote({ document: { assets: [123 as never] } })).toThrow(
      HinoteError,
    );
  });

  // A slip in a name is answered with the nearest one, wherever it belongs.
  test("an unknown option suggests the one meant, or lists them when none is near", () => {
    const hint = (make: () => unknown) => {
      try {
        make();
      } catch (error) {
        return error instanceof HinoteError ? error.hint : undefined;
      }
      return undefined;
    };
    expect(hint(() => new Hinote({ them: {} } as never))).toBe(
      'Did you mean "theme"?',
    );
    expect(hint(() => new Hinote({ aspect: "4:3" } as never))).toBe(
      'Did you mean "document.aspect"?',
    );
    expect(
      hint(() => new Hinote({ document: { aspct: "4:3" } } as never)),
    ).toBe('Did you mean "aspect"?');
    expect(
      hint(() => new Hinote().slide({ titel: "x" } as never, () => null)),
    ).toBe('Did you mean "title"?');
    expect(hint(() => new Hinote({ transition: "slid" as never }))).toBe(
      'Did you mean "slide"?',
    );
    expect(hint(() => new Hinote({ theme: { color: {} } as never }))).toBe(
      'Did you mean "colors"?',
    );
    expect(hint(() => new Hinote({ zzzz: 1 } as never))).toBe(
      'It takes "document", "section", "theme", "transition", "css".',
    );
    expect(hint(() => new Hinote({ title: "x" } as never))).toBe(
      'Did you mean "document.title"?',
    );
    expect(
      hint(() => new Hinote().slide({ section: "x" } as never, <p>x</p>)),
    ).toContain("new Hinote({ section })");
  });

  test("a slide body is JSX as it is, or a function for SlideContext and await", async () => {
    const app = new Hinote()
      .slide(<h1>Hello</h1>)
      .slide({ title: "結果" }, <h2>Results</h2>)
      .slide({ title: "Named" }, (slide) => <h2>{slide.title}</h2>)
      .slide(async () => <p>{await Promise.resolve("awaited")}</p>)
      .slide(
        <>
          <p>one</p>
          <p>two</p>
        </>,
      );
    expect(app.slides.map((slide) => slide.options.title)).toEqual([
      undefined,
      "結果",
      "Named",
      undefined,
      undefined,
    ]);
    const html = await app.render();
    for (const text of [
      "<h1>Hello</h1>",
      "<h2>Results</h2>",
      "<h2>Named</h2>",
      "<p>awaited</p>",
      "<p>one</p><p>two</p>",
    ])
      expect(html).toContain(text);
  });

  test("each .slide() adds the routes of its slides, in the order of the calls", async () => {
    const app = new Hinote().slide(<p>first</p>);
    app.slide(new Hinote().slide(<p>second</p>).slide(<p>third</p>));
    for (const [path, text] of [
      ["/", "first"],
      ["/2", "second"],
      ["/3", "third"],
    ] as const)
      expect(await (await app.request(path)).text()).toContain(
        `<p>${text}</p>`,
      );
    expect((await app.request("/4")).status).toBe(404);
  });

  test("a slide registered after the deck answered a request says so", async () => {
    const app = new Hinote().slide(<p>first</p>);
    await app.request("/");
    expect(() => app.slide(<p>late</p>)).toThrow(
      expect.objectContaining({ code: "slide-late" }),
    );
  });

  test("page numbers are the flattened position, and one slide can hide its own", async () => {
    const deck = new Hinote({ document: { pageNumber: true } })
      .slide({ pageNumber: false }, () => <p>title</p>)
      .slide(new Hinote().slide(textSlide("b")))
      .slide(textSlide("c"));
    const sections = (await deck.render()).split("<section").slice(1);
    expect(sections[0]).not.toContain("hinote-page");
    expect(sections[1]).toContain("2 / 3");
    expect(sections[2]).toContain("3 / 3");
    const alone = await deck.renderEach();
    const third = alone[2];
    expect(third && "html" in third && third.html).toContain("3 / 3");
    expect(await new Hinote().slide(textSlide("x")).render()).not.toContain(
      '<p class="hinote-page">',
    );
    expect(() =>
      new Hinote({ document: { pageNumber: "yes" } } as never).slide(
        textSlide("x"),
      ),
    ).toThrow(HinoteError);
    expect(() =>
      new Hinote().slide({ pageNumber: "yes" } as never, () => <p>x</p>),
    ).toThrow(HinoteError);
  });

  test("renders an empty deck without inventing a slide", async () => {
    const html = await new Hinote().render();
    expect(html).not.toContain('class="slide');
    expect(html).toContain('id="deck"');
  });

  test("rejects calls that are not a slide or a deck", () => {
    const app = new Hinote();
    const slide = app.slide.bind(app) as (...args: unknown[]) => unknown;
    expect(() => slide()).toThrow(HinoteError);
    expect(() => slide({ title: "x" })).toThrow(HinoteError);
    expect(() =>
      slide(
        () => <p>x</p>,
        () => <p>y</p>,
      ),
    ).toThrow(HinoteError);
    expect(() => slide(<p>x</p>, { title: "x" })).toThrow(HinoteError);
    expect(() => slide({ nope: true }, () => <p>x</p>)).toThrow(HinoteError);
    expect(() => slide({ title: "x" }, "text")).toThrow(HinoteError);
    expect(() => slide(textSlide("x"), () => <p>x</p>)).toThrow(HinoteError);
    expect(() => new Hinote({ notes: "x" } as never)).toThrow(HinoteError);
    expect(() => new Hinote({ document: { aspect: "wide" } } as never)).toThrow(
      HinoteError,
    );
    expect(() => new Hinote({ document: { aspect: "0:9" } })).toThrow(
      HinoteError,
    );
    expect(app.slides).toEqual([]);
  });

  // Rendering such a value would print it as text: an array joined with commas.
  test.each([
    ["text", "hello", "element"],
    ["a number", 1, "element"],
    ["an array of elements", [<p>a</p>, <p>b</p>], "fragment"],
    ["null", null, "function"],
    ["true", true, "function"],
    ["a promise", Promise.resolve(<p>x</p>), "async function"],
  ])("rejects %s as a body when .slide() is called", (_name, body, hint) => {
    for (const call of [
      () => new Hinote().slide(body as never),
      () => new Hinote().slide({ title: "x" }, body as never),
    ])
      expect(call).toThrow(
        expect.objectContaining({
          code: "slide-shape",
          hint: expect.stringContaining(hint),
        }),
      );
  });

  test("the slides read from a nested Hinote are not a body; the Hinote is", () => {
    const part = new Hinote().slide(<p>a</p>);
    expect(() => new Hinote().slide(part.slides[0] as never)).toThrow(
      expect.objectContaining({
        code: "slide-shape",
        hint: expect.stringContaining("app.slide(section)"),
      }),
    );
  });
});

describe("canvas", () => {
  async function canvasOf(aspect?: string) {
    const deck = new Hinote(
      aspect ? { document: { aspect: aspect as "16:9" } } : {},
    ).slide(textSlide("x"));
    const html = await deck.render();
    const width = Number(/data-width="(\d+)"/.exec(html)?.[1]);
    const height = Number(/data-height="(\d+)"/.exec(html)?.[1]);
    return { width, height };
  }

  test("is 16:9 by default and takes 4:3 or any ratio", async () => {
    const wide = await canvasOf();
    expect(wide.width / wide.height).toBeCloseTo(16 / 9, 2);
    const classic = await canvasOf("4:3");
    expect(classic.width / classic.height).toBeCloseTo(4 / 3, 2);
    const cinema = await canvasOf("2.39:1");
    expect(cinema.width / cinema.height).toBeCloseTo(2.39, 2);
  });
});

describe("transition", () => {
  // The page reads each slide's transition from data-transition when it enters.
  const transitions = (html: string) =>
    [...html.matchAll(/<section[^>]*data-transition="(\w+)"/g)].map(
      (match) => match[1],
    );

  test("slides take the deck transition unless they set their own", async () => {
    const nested = new Hinote({ transition: "slide" })
      .slide(textSlide("lent"))
      .slide({ transition: "none" }, () => <p>own</p>);
    const deck = new Hinote({ transition: "fade" })
      .slide(textSlide("deck"))
      .slide({ transition: "slide" }, () => <p>slide</p>)
      .slide(nested);
    expect(transitions(await deck.render())).toEqual([
      "fade",
      "slide",
      "slide",
      "none",
    ]);
    expect(transitions(await deckOf(textSlide("x")).render())).toEqual([
      "none",
    ]);
  });

  test("a transition with its own timing passes its duration and easing to the slide", async () => {
    const deck = new Hinote({
      transition: { name: "zoom", duration: 600, easing: "ease-out" },
    }).slide(textSlide("x"));
    const html = await deck.render();
    expect(html).toMatch(
      /<section[^>]*data-transition="zoom" data-transition-duration="600ms" data-transition-easing="ease-out"/,
    );
  });

  test.each([
    { name: "spin" },
    { name: "fade", duration: -1 },
    { name: "fade", easing: "ease;color:red" },
    { name: "fade", speed: 2 },
  ])("rejects the transition %j", (transition) => {
    expect(() =>
      new Hinote().slide({ transition } as never, () => <p>x</p>),
    ).toThrow(HinoteError);
  });

  test("rejects unknown transitions", () => {
    expect(() => new Hinote({ transition: "spin" } as never)).toThrow(
      HinoteError,
    );
    expect(() =>
      new Hinote().slide({ transition: "spin" } as never, () => <p>x</p>),
    ).toThrow(HinoteError);
  });
});

describe("Morph", () => {
  test("names the element it wraps, an HTML element or a component's, and adds none of its own", async () => {
    async function Late() {
      await Promise.resolve();
      return <p>late</p>;
    }
    const html = await deckOf(
      new Hinote().slide(() => (
        <section>
          <Morph name="title">
            <h1 class="big">x</h1>
          </Morph>
          <Morph name="card">
            <Card>
              <h3>Plan</h3>
            </Card>
          </Morph>
          <Morph name="late">
            <Late />
          </Morph>
        </section>
      )),
    ).render();
    expect(html).toContain('<h1 data-hinote-morph="title" class="big">x</h1>');
    expect(html).toMatch(/<div data-hinote-morph="card" class="hinote-card"/);
    expect(html).toContain('<p data-hinote-morph="late">late</p>');
  });

  // A Grid lines up the rows of its Cards; a Morph around one must not hide it.
  test("a Grid counts the rows of a Card inside a Morph", async () => {
    const html = await deckOf(
      new Hinote().slide(() => (
        <Grid>
          <Morph name="plan">
            <Card>
              <span>i</span>
              <h3>Plan</h3>
              <p>text</p>
            </Card>
          </Morph>
          <Card>
            <h3>Other</h3>
          </Card>
        </Grid>
      )),
    ).render();
    expect(html).toContain("--hinote-grid-rows:3");
  });

  test("a step inside a Morph is numbered with the slide's others", async () => {
    const html = await deckOf(
      new Hinote().slide(() => (
        <div>
          <Step>first</Step>
          <Morph name="later">
            <Step>second</Step>
          </Morph>
        </div>
      )),
    ).render();
    expect(html).toContain(
      '<div data-hinote-morph="later" data-hinote-step="2">second</div>',
    );
  });

  test("a Grid inside a Morph is named itself and keeps its Cards' rows", async () => {
    const html = await deckOf(
      new Hinote().slide(() => (
        <Morph name="grid">
          <Grid>
            <Card>
              <h3>a</h3>
              <p>b</p>
            </Card>
            <Card>
              <h3>c</h3>
            </Card>
          </Grid>
        </Morph>
      )),
    ).render();
    expect(html).toMatch(
      /<div data-hinote-morph="grid" class="hinote-grid" style="--hinote-grid-rows:2"/,
    );
  });

  test("a Grid spans the most rows any Card takes in a States scene", async () => {
    const html = await deckOf(
      new Hinote().slide(() => (
        <>
          <Grid>
            <States>
              <>
                <Card>
                  <h3>a</h3>
                </Card>
                <Card>
                  <h3>b</h3>
                  <p>c</p>
                  <p>d</p>
                  <p>e</p>
                </Card>
              </>
              <Morph name="short">
                <Card footer={<small>src</small>}>
                  <h3>f</h3>
                </Card>
              </Morph>
            </States>
          </Grid>
          <Grid>
            <States>
              <>
                <Card>
                  <h3>a</h3>
                  <p>b</p>
                </Card>
              </>
              <Morph name="tall">
                <Card footer={<small>src</small>}>
                  <h3>c</h3>
                  <p>d</p>
                  <p>e</p>
                  <p>f</p>
                </Card>
              </Morph>
            </States>
          </Grid>
        </>
      )),
    ).render();
    // The first grid's tallest card is the 4-row card in the fragment. The
    // second's is the 5-row card inside Morph. A sum of either scene is larger.
    expect(html).toContain("--hinote-grid-rows:4");
    expect(html).toContain("--hinote-grid-rows:5");
  });

  // Only one element can move into one twin; naming the first of several
  // would leave the rest behind and hide the Cards from their Grid.
  test("refuses several elements in one Morph, also when a component renders them", async () => {
    function Pair() {
      return (
        <>
          <Card>a</Card>
          <Card>b</Card>
        </>
      );
    }
    for (const inside of [
      <>
        <Card>a</Card>
        <Card>b</Card>
      </>,
      <Pair />,
      <>
        <p>a</p> and text
      </>,
    ]) {
      const slide = new Hinote().slide(() => (
        <Grid>
          <Morph name="pair">{inside}</Morph>
        </Grid>
      ));
      await expect(deckOf(slide).render()).rejects.toThrow(
        /<Morph name="pair"> needs one element inside/,
      );
    }
    // Whatever one element holds, it is still one: void, self-closed, and
    // raw-text elements included.
    const one = new Hinote().slide(() => (
      <Morph name="one">
        <figure>
          <img src="a.png" />
          <svg>
            <path d="M0 0" />
          </svg>
          <script
            type="module"
            dangerouslySetInnerHTML={{ __html: "if (1 < 2) '</p><p>';" }}
          />
        </figure>
      </Morph>
    ));
    expect(await deckOf(one).render()).toContain(
      '<figure data-hinote-morph="one">',
    );
  });

  test("refuses a name used twice on one slide, naming the slide", async () => {
    const twice = new Hinote().slide(() => (
      <>
        <Morph name="a">
          <p>1</p>
        </Morph>
        <Morph name="a">
          <p>2</p>
        </Morph>
      </>
    ));
    await expect(deckOf(textSlide("x"), twice).render()).rejects.toThrow(
      /Slide 2 has two <Morph name="a">/,
    );
  });

  test("from names another element, and resume is a flag on the element", async () => {
    const html = await deckOf(
      new Hinote().slide(() => (
        <Morph name="out" from="rule" resume>
          <span>x</span>
        </Morph>
      )),
    ).render();
    expect(html).toContain(
      '<span data-hinote-morph="out" data-hinote-from="rule" data-hinote-resume>',
    );
  });

  test("rejects a from that is missing, malformed, or the same name", async () => {
    const same = new Hinote().slide(() => (
      <Morph name="rule" from="rule">
        <span>x</span>
      </Morph>
    ));
    await expect(deckOf(same).render()).rejects.toThrow(/same name/);
    const bad = new Hinote().slide(() => (
      <Morph name="out" from="not a name">
        <span>x</span>
      </Morph>
    ));
    await expect(deckOf(bad).render()).rejects.toThrow(HinoteError);
  });

  test("rejects a name that is not letters, digits, _, or -, and contents that are not an element", async () => {
    const bad = new Hinote().slide(() => (
      <Morph name="a b">
        <p>x</p>
      </Morph>
    ));
    await expect(deckOf(bad).render()).rejects.toThrow(HinoteError);
    for (const inside of ["just text", undefined]) {
      const slide = new Hinote().slide(() => <Morph name="t">{inside}</Morph>);
      await expect(deckOf(slide).render()).rejects.toThrow(
        /needs one element inside/,
      );
    }
  });
});

describe("States", () => {
  test("the first scene is showing, later scenes take no space, and each later scene is one key", async () => {
    const html = await deckOf(
      new Hinote().slide(() => (
        <>
          <Step>before</Step>
          <States>
            <p>one</p>
            <p>two</p>
            <p>three</p>
          </States>
          <Step>after</Step>
        </>
      )),
    ).render();
    expect(html).toContain('data-hinote-step="1"');
    expect(html).toContain('data-hinote-scenes="2-3"');
    expect(html).toContain('data-hinote-step="4"');
    expect(html).toContain('<div data-hinote-state="0"><p>one</p></div>');
    expect(html).toContain(
      '<div data-hinote-state="1" class="is-hidden"><p>two</p></div>',
    );
    expect(html).toContain(
      '<div data-hinote-state="2" class="is-hidden"><p>three</p></div>',
    );
  });

  test("two scenes may share a morph name, and a name on screen twice may not", async () => {
    const shared = new Hinote().slide(() => (
      <States>
        <Morph name="title">
          <h1>big</h1>
        </Morph>
        <Morph name="title">
          <h2>small</h2>
        </Morph>
      </States>
    ));
    expect(await deckOf(shared).render()).toContain(
      'data-hinote-morph="title"',
    );
    const twice = new Hinote().slide(() => (
      <States>
        <>
          <Morph name="title">
            <h1>a</h1>
          </Morph>
          <Morph name="title">
            <h1>b</h1>
          </Morph>
        </>
        <p>next</p>
      </States>
    ));
    await expect(deckOf(twice).render()).rejects.toThrow(
      /two <Morph name="title">/,
    );
    const outside = new Hinote().slide(() => (
      <>
        <Morph name="title">
          <h1>stay</h1>
        </Morph>
        <States>
          <Morph name="title">
            <h1>scene</h1>
          </Morph>
          <p>next</p>
        </States>
      </>
    ));
    await expect(deckOf(outside).render()).rejects.toThrow(
      /two <Morph name="title">/,
    );
  });

  test("a step or another States inside a scene is refused, and one scene is not a progression", async () => {
    const stepped = new Hinote().slide(() => (
      <States>
        <Step>inside</Step>
        <p>next</p>
      </States>
    ));
    await expect(deckOf(stepped).render()).rejects.toThrow(
      /cannot contain <Step>, <Play>, or <States>/,
    );
    const counted = new Hinote().slide(() => (
      <States>
        <Play count={2}>
          <p>inside</p>
        </Play>
        <p>next</p>
      </States>
    ));
    await expect(deckOf(counted).render()).rejects.toThrow(
      /cannot contain <Step>, <Play>, or <States>/,
    );
    const nested = new Hinote().slide(() => (
      <States>
        <States>
          <p>a</p>
          <p>b</p>
        </States>
        <p>next</p>
      </States>
    ));
    await expect(deckOf(nested).render()).rejects.toThrow(
      /cannot contain <Step>, <Play>, or <States>/,
    );
    const one = new Hinote().slide(() => (
      <States>
        <p>only</p>
      </States>
    ));
    await expect(deckOf(one).render()).rejects.toThrow(/at least two scenes/);
  });
});

describe("Step", () => {
  test("numbers steps in document order unless `at` is given", async () => {
    const slide = new Hinote().slide(() => (
      <ul>
        <Step as="li">a</Step>
        <Step as="li">b</Step>
        <Step at={1}>with a</Step>
        <Step>c</Step>
      </ul>
    ));
    const html = await deckOf(slide).render();
    const steps = [...html.matchAll(/data-hinote-step="(\d+)"/g)].map((match) =>
      Number(match[1]),
    );
    expect(steps).toEqual([1, 2, 1, 3]);
    expect(html).toContain('<li data-hinote-step="1">a</li>');
  });

  test("restarts numbering on every slide", async () => {
    const one = new Hinote().slide(() => <Step>a</Step>);
    const two = new Hinote().slide(() => <Step>b</Step>);
    const html = await deckOf(one, two).render();
    expect(html.match(/data-hinote-step="1"/g)).toHaveLength(2);
  });

  test("an effect is written on the step for the page to animate", async () => {
    const html = await deckOf(
      new Hinote().slide(() => <Step effect="up">x</Step>),
    ).render();
    expect(html).toContain('data-hinote-effect="up"');
  });

  test("a step that gives its space back is marked, and an effect on it is refused", async () => {
    const dropped = await deckOf(
      new Hinote().slide(() => <Step space={false}>x</Step>),
    ).render();
    expect(dropped).toContain(
      '<div data-hinote-step="1" data-hinote-space="drop">x</div>',
    );
    const kept = await deckOf(
      new Hinote().slide(() => <Step space>x</Step>),
    ).render();
    expect(kept).toContain('<div data-hinote-step="1">x</div>');
    const both = new Hinote().slide(() => (
      <Step space={false} effect="up">
        x
      </Step>
    ));
    await expect(deckOf(both).render()).rejects.toThrow(/keep its space/);
  });

  test("rejects bad props", async () => {
    const effect = new Hinote().slide(() => (
      <Step effect={"spin" as never}>x</Step>
    ));
    await expect(deckOf(effect).render()).rejects.toThrow(HinoteError);
    const bad = new Hinote().slide(() => <Step at={0}>x</Step>);
    await expect(deckOf(bad).render()).rejects.toThrow(HinoteError);
    const tag = new Hinote().slide(() => (
      <Step as={"li onclick" as never}>x</Step>
    ));
    await expect(deckOf(tag).render()).rejects.toThrow(HinoteError);
    const space = new Hinote().slide(() => (
      <Step space={"no" as never}>x</Step>
    ));
    await expect(deckOf(space).render()).rejects.toThrow(HinoteError);
  });

  test("numbers steps in document order across async components", async () => {
    async function Late() {
      await Bun.sleep(5);
      return <Step>late</Step>;
    }
    const slide = new Hinote().slide(() => (
      <div>
        <Late />
        <Step>after</Step>
      </div>
    ));
    const html = await deckOf(slide).render();
    expect(html).toContain('<div data-hinote-step="1">late</div>');
    expect(html).toContain('<div data-hinote-step="2">after</div>');
  });
});

describe("Play", () => {
  test("reserves steps for the element, numbered with the slide's <Step>s", async () => {
    const slide = new Hinote().slide(() => (
      <div>
        <Step>before</Step>
        <Play count={2} class="chart">
          drawn
        </Play>
        <Step>after</Step>
      </div>
    ));
    const html = await deckOf(slide).render();
    expect(html).toContain('<div data-hinote-step="1">before</div>');
    expect(html).toContain(
      '<div data-hinote-play="2-3" class="chart">drawn</div>',
    );
    expect(html).toContain('<div data-hinote-step="4">after</div>');
  });

  test("rejects a count that is not a positive integer", async () => {
    for (const count of [0, 1.5, -1]) {
      const slide = new Hinote().slide(() => <Play count={count}>x</Play>);
      await expect(deckOf(slide).render()).rejects.toThrow(HinoteError);
    }
  });
});

describe("async rendering", () => {
  test("a slide may await data and use async components", async () => {
    async function Count(props: { of: Promise<string[]> }) {
      return <p>{(await props.of).length} items</p>;
    }
    const slide = new Hinote().slide(async () => {
      const title = await Promise.resolve("非同期");
      return (
        <div>
          <h2>{title}</h2>
          <Count of={Promise.resolve(["a", "b"])} />
        </div>
      );
    });
    const deck = deckOf(slide);
    const html = await deck.render();
    expect(html).toContain("<h2>非同期</h2>");
    expect(html).toContain("<p>2 items</p>");
    expect(await (await deck.request("/")).text()).toContain("2 items");
  });

  test("a rejected async component fails the render", async () => {
    async function Broken(): Promise<never> {
      throw new Error("no data");
    }
    const slide = new Hinote().slide(() => <Broken />);
    await expect(deckOf(slide).render()).rejects.toThrow("no data");
  });
});

describe("Script", () => {
  const poll = clientModule("file:///deck/poll.client.ts", (client) => {
    client.send("poll");
  });

  test("imports a client module by its file URL and runs its setup once, or loads a built script as is", async () => {
    let ran = false;
    const quiet = clientModule("file:///deck/quiet.client.ts", () => {
      ran = true;
    });
    const html = await deckOf(
      new Hinote().slide(() => (
        <div>
          <Script module={poll} />
          <Script module={quiet} />
          <Script src="/js/built.js" />
        </div>
      )),
    ).render();
    expect(html).toContain(
      '<script type="module" data-hinote-script="file:///deck/poll.client.ts">import client from "file:///deck/poll.client.ts";client.setup(hinote);</script>',
    );
    expect(html).toContain(
      '<script type="module" src="/js/built.js"></script>',
    );
    // The server only reads where the module is; its code runs in the page.
    expect(ran).toBe(false);
  });

  // The browser would request the source as it is and fail.
  test("rejects a string src that names a source file, and says to write a client module", async () => {
    for (const src of ["./widget.client.tsx", "./w.ts", "./w.jsx"]) {
      const slide = new Hinote().slide(() => <Script src={src} />);
      await expect(deckOf(slide).render()).rejects.toMatchObject({
        code: "script-src",
        hint: expect.stringContaining("clientModule(import.meta.url"),
      });
    }
  });

  // A file URL is imported by that URL, which a build names in the import
  // map. A page that would import a file nothing bundled is refused, with how
  // to name its bundle.
  test("a deck served on its own imports a client module through its import map, and refuses a page without it", async () => {
    const deck = deckOf(new Hinote().slide(() => <Script module={poll} />));
    let error: unknown;
    deck.onError((err, c) => {
      error = err;
      return c.text("failed", 500);
    });
    expect((await deck.request("/")).status).toBe(500);
    expect(error).toMatchObject({
      name: "HinoteError",
      code: "script-unbundled",
      hint: expect.stringContaining("importMap"),
    });

    deck.importMap = { [poll.url]: "/js/poll.js" };
    const page = await deck.request("/");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(
      `<script type="importmap">{"imports":{"${poll.url}":"/js/poll.js"}}</script></head>`,
    );

    const built = deckOf(
      new Hinote().slide(() => <Script src="/js/poll.js" />),
    );
    expect((await built.request("/")).status).toBe(200);
  });

  test("a script a package put in several slides runs once, at the end of the page", async () => {
    const packaged =
      '<script type="module" data-hinote-script="pkg">window.n=(window.n||0)+1</script>';
    const slide = () =>
      new Hinote().slide(() => (
        <div dangerouslySetInnerHTML={{ __html: packaged }} />
      ));
    const html = await deckOf(slide(), slide()).render();
    expect(html.split(packaged)).toHaveLength(2);
    expect(html.endsWith(`${packaged}</body></html>`)).toBe(true);
  });

  test("rejects a module that is not a client module, and an empty src", async () => {
    for (const script of [
      () => <Script module={{} as never} />,
      () => <Script src="" />,
    ])
      await expect(
        deckOf(new Hinote().slide(script)).render(),
      ).rejects.toMatchObject({ name: "HinoteError", code: "script-module" });
  });
});

describe("layout", () => {
  test("Column, Row, and Center expose gap, align, and justify as CSS variables", async () => {
    const slide = new Hinote().slide(() => (
      <Column gap={2} align="center" justify="space-between">
        <Row gap="1rem" align="end">
          <p>左</p>
        </Row>
        <Center align="start">
          <p>中</p>
        </Center>
      </Column>
    ));
    const html = await deckOf(slide).render();
    expect(html).toContain('class="hinote-column"');
    expect(html).toContain('class="hinote-row"');
    expect(html).toContain('class="hinote-center"');
    expect(html).toContain("--hinote-gap:calc(var(--hinote-space-unit) * 2)");
    expect(html).toContain("--hinote-align:center");
    expect(html).toContain("--hinote-justify:space-between");
    expect(html).toContain("--hinote-gap:1rem");
    expect(html).toContain("--hinote-align:end");
    expect(html).toContain("--hinote-align:start");
    // Flex rules live in @layer hinote, not on the style attribute.
    expect(html).toContain(
      ".hinote-row{flex-direction:row;align-items:var(--hinote-align,stretch);justify-content:var(--hinote-justify,start)}",
    );
    expect(html).toContain(
      ".hinote-column{flex-direction:column;align-items:var(--hinote-align,stretch);justify-content:var(--hinote-justify,start)}",
    );
    expect(html).toContain(
      ".hinote-center{flex:1;flex-direction:column;align-items:var(--hinote-align,center);justify-content:var(--hinote-justify,center)}",
    );
    // Props set variables only; gap / flex-direction stay out of the style attribute.
    for (const style of html.matchAll(/\bstyle="([^"]*)"/g)) {
      expect(style[1]).not.toMatch(/(?:^|;)\s*gap:/);
      expect(style[1]).not.toMatch(/flex-direction:/);
    }
  });

  test("Column, Row, and Center put class after their own class", async () => {
    const slide = new Hinote().slide(() => (
      <Column class="stack">
        <Row gap={5} class="grow">
          <p>左</p>
        </Row>
        <Center class="hero wide">
          <p>中</p>
        </Center>
      </Column>
    ));
    const html = await deckOf(slide).render();
    expect(html).toContain('class="hinote-column stack"');
    expect(html).toContain('class="hinote-row grow"');
    expect(html).toContain('class="hinote-center hero wide"');
  });

  test("rejects a layout value that would break out of the style attribute", async () => {
    const slide = new Hinote().slide(() => <Row align={"center}" as never} />);
    await expect(deckOf(slide).render()).rejects.toThrow(HinoteError);
  });

  // CSS drops a length without a unit, so the items would touch.
  test("rejects a gap string without a unit, and says how to write it", async () => {
    const slide = new Hinote().slide(() => <Column gap={"2" as never} />);
    await expect(deckOf(slide).render()).rejects.toMatchObject({
      code: "gap",
      hint: expect.stringContaining("gap={2}"),
    });
  });

  test("Grid and Card expose columns, gap, span, and one cell per child", async () => {
    const slide = new Hinote().slide(() => (
      <Grid columns={3} gap={2}>
        <Card span={2}>
          <h3>Title</h3>
          <p>Body</p>
        </Card>
        <Card>
          <h3>Other</h3>
        </Card>
      </Grid>
    ));
    const html = await deckOf(slide).render();
    expect(html).toContain('class="hinote-grid"');
    expect(html).toContain('class="hinote-card"');
    expect(html).toContain("--hinote-grid-columns:3");
    expect(html).toContain("--hinote-gap:calc(var(--hinote-space-unit) * 2)");
    expect(html).toContain("--hinote-card-span:2");
    expect(html).toContain("--hinote-card-rows:2");
    expect(html).toContain("--hinote-card-rows:1");
    expect(html).toContain("--hinote-grid-rows:2");
    expect(html.match(/class="hinote-card-cell"/g)?.length).toBe(3);
    expect(html).toContain(
      ".hinote-card{display:grid;grid-template-rows:subgrid;grid-row:span max(var(--hinote-card-rows,1),var(--hinote-grid-rows,1));grid-column:span var(--hinote-card-span,1);",
    );
  });

  test("a Card footer is one more row, and Grid spans the most rows any Card takes", async () => {
    const html = await deckOf(
      new Hinote().slide(() => (
        <Grid>
          <Card footer={<small>Source A</small>}>
            <h3>A</h3>
            <p>one</p>
            <p>two</p>
          </Card>
          <Card footer={<small>Source B</small>}>
            <h3>B</h3>
          </Card>
          <Card>
            <h3>C</h3>
          </Card>
        </Grid>
      )),
    ).render();
    expect(html).toContain("--hinote-grid-rows:4");
    expect(html.match(/--hinote-card-rows:(\d)/g)).toEqual([
      "--hinote-card-rows:4",
      "--hinote-card-rows:2",
      "--hinote-card-rows:1",
    ]);
    expect(
      html.match(/<div class="hinote-card-cell hinote-card-footer">/g),
    ).toHaveLength(2);
    expect(html).toContain(
      '<div class="hinote-card-cell hinote-card-footer"><small>Source B</small></div></div>',
    );
  });

  test("Flow puts an arrow between each pair of boxes and emphasizes one", async () => {
    const flow = async (count: number, emphasis?: number) => {
      const html = await deckOf(
        new Hinote().slide(() => (
          <Flow emphasis={emphasis} gap={4}>
            {["one", "two", "three"].slice(0, count).map((word) => (
              <p>{word}</p>
            ))}
          </Flow>
        )),
      ).render();
      const flowHtml =
        /<div class="hinote-flow"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
      return {
        html,
        order: [
          ...flowHtml.matchAll(/class="hinote-flow-(box|arrow)[^"]*"/g),
        ].map((m) => m[1]),
        emphasized: [
          ...flowHtml.matchAll(/class="hinote-flow-box is-emphasis"><p>(\w+)/g),
        ].map((m) => m[1]),
      };
    };
    const two = await flow(2);
    expect(two.order).toEqual(["box", "arrow", "box"]);
    expect(two.emphasized).toEqual([]);
    const three = await flow(3, 2);
    expect(three.order).toEqual(["box", "arrow", "box", "arrow", "box"]);
    expect(three.emphasized).toEqual(["two"]);
    expect(three.html).toContain(
      "--hinote-gap:calc(var(--hinote-space-unit) * 4)",
    );
    expect(three.html).toContain('.hinote-flow-arrow::before{content:"→"}');

    for (const emphasis of [0, 4, 1.5])
      await expect(flow(3, emphasis)).rejects.toThrow(HinoteError);
  });

  test("Table turns widths into columns and marks emphasized body rows", async () => {
    const table = (props: { widths?: number[]; emphasis?: number[] }) =>
      deckOf(
        new Hinote().slide(() => (
          <Table {...props}>
            <thead>
              <tr>
                <th>Model</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>A</td>
                <td>1</td>
              </tr>
              <tr class="mine">
                <td>B</td>
                <td>2</td>
              </tr>
            </tbody>
          </Table>
        )),
      ).render();

    const plain = await table({});
    expect(plain).toContain('<table class="hinote-table"><thead>');
    expect(plain).not.toContain("<colgroup>");
    expect(plain).toContain('<tr class="mine"><td>B</td>');

    const html = await table({ widths: [3, 1], emphasis: [2] });
    expect(html).toContain(
      '<table class="hinote-table" data-hinote-widths=""><colgroup><col style="--hinote-column-width:75%"/><col style="--hinote-column-width:25%"/></colgroup>',
    );
    expect(html).toContain('<tr class="mine is-emphasis"><td>B</td>');
    expect(html.match(/<tr class="[^"]*is-emphasis"/g)).toHaveLength(1);
    expect(html).toContain(
      ".hinote-table col{width:var(--hinote-column-width,auto)}",
    );

    for (const bad of [
      { emphasis: [3] },
      { emphasis: [0] },
      { widths: [1, 0] },
    ])
      await expect(table(bad)).rejects.toThrow(HinoteError);
  });

  test("rejects a non-positive Grid columns or Card span", async () => {
    await expect(
      deckOf(new Hinote().slide(() => <Grid columns={0} />)).render(),
    ).rejects.toThrow(HinoteError);
    await expect(
      deckOf(new Hinote().slide(() => <Card span={0} />)).render(),
    ).rejects.toThrow(HinoteError);
  });
});

describe("theme and output", () => {
  test("a named preset replaces the default palette, and ink is that default", async () => {
    const slide = new Hinote().slide(() => <p>x</p>);
    const bare = await new Hinote().slide(slide).render();
    const ink = await new Hinote({ theme: themes.ink }).slide(slide).render();
    const paper = await new Hinote({ theme: themes.paper })
      .slide(slide)
      .render();
    const slate = await new Hinote({ theme: themes.slate })
      .slide(slide)
      .render();
    const token = (html: string, name: string) =>
      new RegExp(`${name}:([^;}]+)`).exec(html)?.[1];
    expect(token(ink, "--hinote-color-bg")).toBe(
      token(bare, "--hinote-color-bg"),
    );
    expect(token(paper, "--hinote-color-bg")).not.toBe(
      token(bare, "--hinote-color-bg"),
    );
    expect(token(slate, "--hinote-color-bg")).not.toBe(
      token(paper, "--hinote-color-bg"),
    );
    // A preset leaves out the type scale, so the default sizes remain.
    expect(token(paper, "--hinote-text-h1")).toBe(
      token(bare, "--hinote-text-h1"),
    );
    expect(token(paper, "--hinote-font-heading")).not.toBe(
      token(bare, "--hinote-font-heading"),
    );
    expect(bare).toContain("font-size:var(--hinote-text-h3)");
    expect(bare).toContain(":is(ul,ol)");
    expect(bare).toContain("var(--hinote-color-surface)");
    expect(bare).toContain("var(--hinote-color-border)");
    const overridden = await new Hinote({ theme: themes.paper })
      .slide({ theme: { colors: { bg: "#123456" } } }, () => <p>x</p>)
      .render();
    const paperBg = token(paper, "--hinote-color-bg");
    const section = overridden.split("<section")[1] ?? "";
    expect(paperBg).toBeTruthy();
    expect(section).toContain("--hinote-color-bg:#123456");
    expect(section).not.toContain(paperBg ?? "");
  });

  test("inlines theme variables, per-slide overrides, css, and the runtime", async () => {
    const deck = new Hinote({ theme: { colors: { accent: "#111111" } } })
      .slide({ theme: { colors: { bg: "#abc123" } } }, () => <p>one</p>)
      .slide(() => <img src="./pic.png" alt="会場" />);
    const html = await deck.render();
    expect(html).toContain("--hinote-color-accent:#111111");
    expect(html).toContain("--hinote-color-bg:#abc123");
    const first = html.indexOf("#abc123");
    const image = html.indexOf("./pic.png");
    expect(first).toBeGreaterThan(-1);
    expect(image).toBeGreaterThan(first);
    expect(html.slice(image)).not.toContain("#abc123");
    expect(html).not.toContain("data:image");
    expect(html).not.toContain("<script src");
    expect(html).not.toContain('<link rel="stylesheet"');
    // The single file is an audience view only.
    expect(html).not.toContain('id="hinote-panel"');
  });

  test("the single file inlines a runtime the browser can parse, and the deck serves the same one", async () => {
    const deck = deckOf(textSlide("x"), textSlide("y"));
    const html = await deck.render();
    const start = html.indexOf("<script>");
    const end = html.lastIndexOf("</script>");
    const script = html.slice(start + "<script>".length, end);
    expect(script).not.toContain("</script");
    // Parses the inlined client script without running it.
    // oxlint-disable-next-line typescript/no-implied-eval
    expect(() => new Function(script)).not.toThrow();
    const runtime = await deck.request("/_hinote/client.js");
    expect(runtime.headers.get("content-type")).toContain("text/javascript");
    expect(script).toContain((await runtime.text()).trim());
  });

  test("spacing.safe is the default slide padding", async () => {
    const html = await deckOf(textSlide("x")).render();
    expect(html).toContain(
      "--hinote-space-safe:calc(var(--hinote-space-unit) * 6)",
    );
    expect(html).toContain("padding:var(--hinote-space-safe)");
  });

  test("tokens beyond the built-in names become CSS variables too", async () => {
    const deck = new Hinote({
      theme: { colors: { brand: "#ff5500" }, spacing: { gutter: "3rem" } },
    }).slide({ theme: { colors: { brand: "#00aa55" } } }, () => (
      <p style="color:var(--hinote-color-brand)">x</p>
    ));
    const html = await deck.render();
    expect(html).toContain("--hinote-color-brand:#ff5500");
    expect(html).toContain("--hinote-space-gutter:3rem");
    const section = html.split("<section")[1] ?? "";
    expect(section).toContain("--hinote-color-brand:#00aa55");
    // A slide theme declares only what it changes.
    expect(section).not.toContain("--hinote-color-fg");
  });

  test("rejects theme groups and token names it cannot turn into variables", () => {
    const deckWith = (theme: unknown) => () =>
      new Hinote({ theme } as never).slide(textSlide("x"));
    expect(deckWith({ palette: { a: "red" } })).toThrow(HinoteError);
    expect(deckWith({ colors: { "my color": "red" } })).toThrow(HinoteError);
    expect(deckWith({ colors: { "1st": "red" } })).toThrow(HinoteError);
    expect(deckWith({ colors: { bg: 1 } })).toThrow(HinoteError);
    expect(deckWith({ radius: { md: "4px" } })).toThrow(HinoteError);
  });

  test("rejects theme values that would break out of the style tag", () => {
    expect(() =>
      new Hinote().slide({ theme: { colors: { bg: "red</style>" } } }, () => (
        <p>x</p>
      )),
    ).toThrow(HinoteError);
    expect(() =>
      new Hinote().slide({ theme: { colors: { bg: "red}" } } }, () => <p>x</p>),
    ).toThrow(HinoteError);
    expect(
      () => new Hinote({ theme: { colors: { bg: "red</style>" } } }),
    ).toThrow(HinoteError);
  });

  test("a synchronous thrown slide does not produce html", async () => {
    const slide = new Hinote().slide(() => {
      throw new Error("boom");
    });
    await expect(deckOf(slide).render()).rejects.toThrow("boom");
  });
});

describe("layouts", () => {
  const Framed = ({ children, slide }: LayoutProps) => (
    <div class="framed">
      <h1>{slide.title}</h1>
      {children}
      <footer>
        {slide.number} of {slide.total}
      </footer>
    </div>
  );
  const Plain = ({ children }: LayoutProps) => (
    <div class="plain">{children}</div>
  );
  const page = async (deck: AnyHinote, path: string) =>
    (await deck.request(path)).text();

  test("a slide is drawn inside the layout it names, which reads its SlideContext", async () => {
    const deck = new Hinote()
      .layout("framed", Framed)
      .slide({ title: "Results", layout: "framed" }, <p>body</p>)
      .slide(<p>bare</p>);
    const first = await page(deck, "/1");
    expect(first).toContain(
      '<div class="framed"><h1>Results</h1><p>body</p><footer>1 of 2</footer></div>',
    );
    const second = await page(deck, "/2");
    expect(second).toContain("<p>bare</p>");
    expect(second).not.toContain('class="framed"');
  });

  test('"default" is for slides that name none, and layout: false opts out', async () => {
    const deck = new Hinote()
      .layout("default", Plain)
      .layout("framed", Framed)
      .slide(<p>one</p>)
      .slide({ layout: false }, <p>two</p>)
      .slide({ layout: "framed" }, <p>three</p>);
    expect(await page(deck, "/1")).toContain(
      '<div class="plain"><p>one</p></div>',
    );
    const two = await page(deck, "/2");
    expect(two).toContain("<p>two</p>");
    expect(two).not.toContain('class="plain"');
    const three = await page(deck, "/3");
    expect(three).toContain('class="framed"');
    expect(three).not.toContain('class="plain"');
  });

  test("a nested Hinote's slides find the layouts of the Hinotes around it, and its own win", async () => {
    const chapter = new Hinote<{
      Layouts: { framed: typeof Framed; default: typeof Plain };
    }>()
      .slide({ layout: "framed" }, <p>inner</p>)
      .slide(<p>unnamed</p>);
    const own = new Hinote()
      .layout("framed", Plain)
      .slide({ layout: "framed" }, <p>own</p>);
    const deck = new Hinote()
      .layout("framed", Framed)
      .layout("default", Plain)
      .slide(chapter)
      .slide(own);
    expect(await page(deck, "/1")).toContain('class="framed"');
    expect(await page(deck, "/2")).toContain(
      '<div class="plain"><p>unnamed</p></div>',
    );
    const third = await page(deck, "/3");
    expect(third).toContain('<div class="plain"><p>own</p></div>');
    expect(third).not.toContain('class="framed"');
  });

  test("a layout registered after the slides that name it, here or in a Hinote around them, is found when they are drawn", async () => {
    const chapter = new Hinote<{ Layouts: { framed: typeof Framed } }>().slide(
      { layout: "framed" },
      <p>inner</p>,
    );
    const deck = new Hinote<{ Layouts: { plain: typeof Plain } }>()
      .slide(chapter)
      .slide({ layout: "plain" }, <p>outer</p>)
      .layout("framed", Framed)
      .layout("plain", Plain);
    expect(await page(deck, "/1")).toContain('class="framed"');
    expect(await page(deck, "/2")).toContain(
      '<div class="plain"><p>outer</p></div>',
    );
  });

  test("an async layout is awaited", async () => {
    const deck = new Hinote()
      .layout("default", async ({ children }: LayoutProps) => (
        <div class="late">
          {await Promise.resolve("later")}
          {children}
        </div>
      ))
      .slide(<p>x</p>);
    expect(await page(deck, "/1")).toContain(
      '<div class="late">later<p>x</p></div>',
    );
  });

  test("a layout no Hinote registered is an error that names the nearest", async () => {
    const chapter = new Hinote<{ Layouts: { framd: typeof Framed } }>().slide(
      { layout: "framd" },
      <p>x</p>,
    );
    const deck = new Hinote().layout("framed", Framed).slide(chapter);
    await expect(deck.renderSlide(0)).rejects.toMatchObject({
      code: "layout",
      message: expect.stringContaining('Slide 1 uses layout "framd"'),
      hint: expect.stringContaining('"framed"'),
    });
  });

  test("refuses a name registered twice, a layout that is not a component, and a layout option that is not a name", () => {
    const deck = new Hinote().layout("framed", Framed);
    expect(() => deck.layout("framed", Plain)).toThrow(
      expect.objectContaining({ code: "layout" }),
    );
    expect(() =>
      // @ts-expect-error not a component
      new Hinote().layout("framed", <div />),
    ).toThrow(expect.objectContaining({ code: "layout" }));
    expect(() =>
      // @ts-expect-error true is not a layout name
      new Hinote().slide({ layout: true }, <p>x</p>),
    ).toThrow('Slide option "layout"');
  });
});

test("previous and next are left out when there is nowhere to move", async () => {
  const nav = 'id="hinote-nav"';
  expect(await new Hinote().slide(<p>alone</p>).render()).not.toContain(nav);
  expect(
    await new Hinote()
      .slide(
        <ul>
          <Step as="li">a</Step>
        </ul>,
      )
      .render(),
  ).toContain(nav);
  expect(await deckOf(textSlide("a"), textSlide("b")).render()).toContain(nav);
  const app = new Hono().use(hinote()).get("/", (c) => c.render(<p>alone</p>));
  expect(await (await app.request("/")).text()).not.toContain(nav);
  const view = async (from: AnyHinote) => (await from.request("/")).text();
  expect(await view(deckOf(textSlide("a"), textSlide("b")))).toContain(nav);
  expect(await view(new Hinote().slide(<p>alone</p>))).not.toContain(nav);
});

describe("hinote() middleware", () => {
  // The error a request ended in, as Hono's onError sees it.
  const failure = async (
    app: {
      onError(handler: ErrorHandler): unknown;
      request(path: string): Response | Promise<Response>;
    },
    path: string,
  ) => {
    let caught: unknown;
    app.onError((error, c) => {
      caught = error;
      return c.text("failed", 500);
    });
    expect((await app.request(path)).status).toBe(500);
    return caught;
  };

  test("c.render() answers with one slide as a page that opens by itself, in the document and theme given", async () => {
    const app = new Hono()
      .use(
        hinote({
          document: { title: "Talk", lang: "ja" },
          css: ".hello{color:teal}",
        }),
      )
      .get("/", (c) => c.render(<h1 class="hello">Hello</h1>))
      .get("/titled", (c) =>
        c.render(
          (slide) => (
            <p>
              {slide.title} {slide.number}/{slide.total}
            </p>
          ),
          { title: "Results" },
        ),
      );
    const response = await app.request("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    const html = await response.text();
    expect(html).toStartWith("<!doctype html>");
    expect(html).toContain('<html lang="ja" data-page="static">');
    expect(html).toContain("<title>Talk</title>");
    expect(html).toContain('<h1 class="hello">Hello</h1>');
    expect(html).toContain(".hello{color:teal}");
    expect(await (await app.request("/titled")).text()).toContain(
      "<p>Results 1/1</p>",
    );
  });

  test("what needs the other slides of a deck is an error in c.render()", async () => {
    const contents = new Hono()
      .use(hinote())
      .get("/", (c) => c.render((slide) => <Contents slide={slide} />));
    expect(await failure(contents, "/")).toMatchObject({
      code: "render-alone",
    });
    const deck = new Hono()
      .use(hinote())
      // @ts-expect-error a Hinote is mounted, not rendered
      .get("/", (c) => c.render(new Hinote().slide(<p>x</p>)));
    expect(await failure(deck, "/")).toMatchObject({ code: "slide-shape" });
  });

  test('refuses "section", which names part of a Hinote', () => {
    // @ts-expect-error section belongs to new Hinote()
    expect(() => hinote({ section: "Part" })).toThrow(
      expect.objectContaining({ code: "deck-option" }),
    );
  });

  test("a document set in front of a mounted Hinote wins over the deck's, and the deck's routes read it from c.var", async () => {
    const deck = new Hinote({ document: { title: "Deck", lang: "ja" } }).slide(
      <p>x</p>,
    );
    deck.get("/lang", (c) => c.text(c.var.document?.lang ?? "none"));
    const app = new Hono()
      .use(hinote({ document: { title: "Front", lang: "en" } }))
      .route("/", deck);
    const front = await (await app.request("/")).text();
    expect(front).toContain("<title>Front</title>");
    expect(front).toContain('lang="en"');
    expect(await (await app.request("/lang")).text()).toBe("en");
    // The deck served by itself keeps its own, drawn apart from the other.
    const own = await (await deck.request("/")).text();
    expect(own).toContain("<title>Deck</title>");
    expect(own).toContain('lang="ja"');
    expect(await (await deck.request("/lang")).text()).toBe("ja");
  });
});

describe("deck as a Hono app", () => {
  test("serves the presenter view where HINOTE_PRESENTER=1 is in the environment, and a presenter() in front decides over it", async () => {
    const deck = new Hinote().slide({ notes: "secret notes" }, <p>x</p>);
    const before = process.env.HINOTE_PRESENTER;
    try {
      process.env.HINOTE_PRESENTER = "1";
      // Read on each request, so the same deck follows the environment.
      expect((await deck.request("/presenter")).status).toBe(200);
      expect(await (await deck.request("/presenter")).text()).toContain(
        "secret notes",
      );
      // Presenter alone does not turn sync on.
      expect(await (await deck.request("/")).text()).not.toContain("data-sync");
      const off = new Hono()
        .use(presenter({ enabled: false }))
        .route("/", deck);
      expect((await off.request("/presenter")).status).toBe(404);
      // Only "1" turns it on.
      process.env.HINOTE_PRESENTER = "true";
      expect((await deck.request("/presenter")).status).toBe(404);
    } finally {
      if (before === undefined) delete process.env.HINOTE_PRESENTER;
      else process.env.HINOTE_PRESENTER = before;
    }
  });

  test("syncs pages where HINOTE_SYNC=1 is in the environment, and a sync() in front decides over it", async () => {
    const deck = new Hinote().slide(<p>x</p>);
    const before = process.env.HINOTE_SYNC;
    try {
      process.env.HINOTE_SYNC = "1";
      expect(await (await deck.request("/")).text()).toContain(
        'data-sync="server"',
      );
      expect((await deck.request("/_hinote/events")).status).toBe(200);
      expect((await deck.request("/presenter")).status).toBe(404);
      const off = new Hono().use(sync({ enabled: false })).route("/", deck);
      expect(await (await off.request("/")).text()).not.toContain("data-sync");
      process.env.HINOTE_SYNC = "true";
      expect(await (await deck.request("/")).text()).not.toContain("data-sync");
    } finally {
      if (before === undefined) delete process.env.HINOTE_SYNC;
      else process.env.HINOTE_SYNC = before;
    }
  });

  test("a middleware in front can decide per request, and the deck's routes read the decision from c.var", async () => {
    const deck = new Hinote().slide({ notes: "secret notes" }, <p>x</p>);
    deck.get("/whoami", (c) =>
      c.text(`${String(c.var.presenter)}:${String(c.var.sync)}`),
    );
    const app = new Hono()
      .use("/talk/presenter/*", async (c, next) => {
        if (c.req.header("authorization") === "speaker")
          c.set("presenter", true);
        await next();
      })
      .use("/talk/*", async (c, next) => {
        c.set("sync", true);
        await next();
      })
      .route("/talk", deck);
    const speaker = { headers: { authorization: "speaker" } };
    expect((await app.request("/talk/presenter", speaker)).status).toBe(200);
    expect((await app.request("/talk/presenter")).status).toBe(404);
    expect(await (await app.request("/talk/1")).text()).toContain(
      'data-sync="server"',
    );
    // Auth only opens /presenter; audience routes still sync without notes.
    expect(await (await app.request("/talk/whoami", speaker)).text()).toBe(
      "false:true",
    );
    expect(await (await app.request("/talk/whoami")).text()).toBe(
      "false:true",
    );
  });

  test("presenter() and sync() take only enabled, true or false", () => {
    // @ts-expect-error not an option
    expect(() => presenter({ on: true })).toThrow(
      expect.objectContaining({ code: "presenter-option" }),
    );
    // @ts-expect-error not a boolean
    expect(() => presenter({ enabled: "yes" })).toThrow(
      expect.objectContaining({ code: "presenter-option" }),
    );
    // @ts-expect-error not an option
    expect(() => sync({ on: true })).toThrow(
      expect.objectContaining({ code: "sync-option" }),
    );
    // @ts-expect-error not a boolean
    expect(() => sync({ enabled: "yes" })).toThrow(
      expect.objectContaining({ code: "sync-option" }),
    );
  });

  test("refuses document: { presenter }, and says the environment turns it on", () => {
    expect(
      () =>
        // @ts-expect-error The option is gone.
        new Hinote({ document: { presenter: true } }),
    ).toThrow(
      expect.objectContaining({
        code: "deck-option",
        hint: expect.stringContaining("HINOTE_PRESENTER=1"),
      }),
    );
  });

  test("keeps the presenter view, sync, and pointer off unless the environment turns them on", async () => {
    const deck = new Hinote()
      .slide({ notes: "secret notes" }, () => <p>one</p>)
      .slide(textSlide("two"));
    expect((await deck.request("/")).status).toBe(200);
    for (const path of ["/presenter", "/presenter/2", "/_hinote/events"])
      expect((await deck.request(path)).status).toBe(404);
    const post = await deck.request("/_hinote/sync", {
      method: "POST",
      body: JSON.stringify({
        channel: "",
        from: "a",
        message: { type: "hello" },
      }),
    });
    expect(post.status).toBe(404);
    const view = await (await deck.request("/")).text();
    expect(view).not.toContain("secret notes");
    expect(view).not.toContain('id="hinote-pointer"');
    expect(view).not.toContain("data-sync");
  });

  test("has a route for each slide, and each answers with that slide alone", async () => {
    const deck = deckOf(textSlide("one"), textSlide("two"), textSlide("three"));
    const page = async (path: string) => {
      const response = await served(deck).request(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      return response.text();
    };
    for (const [path, text] of [
      ["/", "one"],
      ["/2", "two"],
      ["/3", "three"],
      ["/presenter", "one"],
      ["/presenter/2", "two"],
    ] as const) {
      const html = await page(path);
      const slides = html.match(/<section class="slide/g) ?? [];
      expect(slides).toHaveLength(1);
      expect(html).toContain(`<p>${text}</p>`);
      for (const other of ["one", "two", "three"])
        if (other !== text) expect(html).not.toContain(`<p>${other}</p>`);
    }
    // Each page names its neighbors, relative to the root, and how many
    // slides there are, not each of them.
    const second = await page("/2");
    expect(second).toContain('<link rel="prev" href="1"/>');
    expect(second).toContain('<link rel="next" href="3"/>');
    expect(second).toContain('data-hinote-count="3"');
    const panel = await page("/presenter/2");
    expect(panel).toContain('<link rel="next" href="presenter/3"/>');
    expect(panel).toContain('id="hinote-panel"');
    expect(second).not.toContain('id="hinote-panel"');
    // Following rel="next" from a page reaches the next slide.
    const next = /<link rel="next" href="([^"]*)"/.exec(second)?.[1];
    expect(await page(new URL(next ?? "", "http://h/").pathname)).toContain(
      "<p>three</p>",
    );
    // The root answers with the first slide too; paths do not nest below the
    // slide number.
    expect(await page("/1")).toBe(await page("/"));
    for (const path of ["/4", "/2/1"])
      expect((await served(deck).request(path)).status).toBe(404);
  });

  test("the single file carries the runtime, and the slides read one by one for check do not", async () => {
    const deck = new Hinote()
      .slide(<p>one</p>)
      .slide(<img src="photo.png" alt="" />);
    const inlineScripts = (html: string) =>
      html.match(/<script>[^<]/g)?.length ?? 0;
    expect(inlineScripts(await deck.render())).toBe(1);
    const each = await deck.renderEach();
    expect(each).toHaveLength(2);
    for (const result of each) {
      expect("html" in result).toBe(true);
      if ("html" in result) expect(inlineScripts(result.html)).toBe(0);
    }
    // What a reader of those pages looks for is still there.
    const second = each[1];
    expect(second && "html" in second && second.html).toContain(
      'src="photo.png"',
    );
  });

  test("a presenter page is the same size whatever the number of slides", async () => {
    const page = async (count: number) => {
      const deck = new Hinote();
      for (let i = 0; i < count; i++) deck.slide(<p>slide</p>);
      return (await served(deck).request("/presenter/2")).text();
    };
    const small = await page(3);
    const large = await page(300);
    // Only the slide count, written twice, has more digits.
    expect(large.length - small.length).toBe(4);
    expect(large).toContain('data-hinote-count="300"');
    expect(large).toContain('aria-label="Slide 1 of 300"');
  });

  test("a slide's body runs once for its view, presenter, and single page, and again after it fails", async () => {
    let runs = 0;
    let fail = true;
    const deck = new Hinote()
      .slide(() => {
        runs++;
        if (fail) throw new Error("not yet");
        return <p>ready</p>;
      })
      .slide(<p>two</p>);
    expect((await served(deck).request("/1")).status).toBe(500);
    fail = false;
    for (const path of ["/1", "/presenter/1", "/2", "/presenter/2"])
      expect(await (await served(deck).request(path)).text()).toContain("<p>");
    expect(await deck.render()).toContain("<p>ready</p>");
    expect(await deck.renderSlide(0, "presenter")).toContain("<p>ready</p>");
    expect(runs).toBe(2);
  });

  test("pages share one stylesheet and runtime, and a slide's own CSS comes with its page", async () => {
    const deck = deckOf(
      textSlide("one"),
      new Hinote().slide({ css: ".mine{color:red}" }, () => (
        <p class="mine">two</p>
      )),
    );
    const first = await (await served(deck).request("/")).text();
    const second = await (await served(deck).request("/2")).text();
    const stylesheet = /<link rel="stylesheet" href="([^"]*)"/.exec(first)?.[1];
    expect(stylesheet).toMatch(/^_hinote\/deck\.css\?v=/);
    expect(second).toContain(`<link rel="stylesheet" href="${stylesheet}"/>`);
    const css = await served(deck).request(`/${stylesheet}`);
    expect(css.headers.get("content-type")).toContain("text/css");
    expect(await css.text()).toContain("@layer hinote,");
    // A slide's own CSS is on its page alone.
    expect(first).not.toContain(".mine");
    expect(second).toMatch(/<style data-hinote-slide="2">[^<]*\.mine/);
    const script = /<script src="([^"]*)"/.exec(first)?.[1];
    expect(script).toMatch(/^_hinote\/client\.js\?v=/);
    expect((await served(deck).request(`/${script}`)).status).toBe(200);
  });

  test("middleware in front of the deck runs for every slide that is opened", async () => {
    const deck = deckOf(textSlide("free"), textSlide("paid"));
    const seen: string[] = [];
    const app = new Hono();
    app.use("*", async (c, next) => {
      seen.push(c.req.path);
      await next();
    });
    app.use("/talk/2", async (c) => c.text("locked", 402));
    app.route("/talk", deck);
    expect(await (await app.request("/talk")).text()).toContain("free");
    const locked = await app.request("/talk/2");
    expect(locked.status).toBe(402);
    expect(await locked.text()).not.toContain("paid");
    expect(seen).toEqual(["/talk", "/talk/2"]);
  });

  test("relative URLs in slides resolve against the deck root on every page", async () => {
    const deck = deckOf(
      new Hinote().slide(() => <img src="./pic.png" alt="" />),
      textSlide("two"),
    );
    const baseOf = async (
      app: { request(path: string): Response | Promise<Response> },
      path: string,
    ) =>
      /<base href="([^"]*)"/.exec(await (await app.request(path)).text())?.[1];
    const resolved = async (
      app: { request(path: string): Response | Promise<Response> },
      path: string,
    ) =>
      new URL(
        "./pic.png",
        new URL((await baseOf(app, path)) ?? "", `http://h${path}`),
      ).pathname;
    for (const path of ["/", "/1", "/2", "/presenter", "/presenter/2"])
      expect(await resolved(served(deck), path)).toBe("/pic.png");
    const app = new Hono()
      .use(presenter({ enabled: true }))
      .route("/talk", deck);
    for (const path of ["/talk", "/talk/1", "/talk/2", "/talk/presenter/2"])
      expect(await resolved(app, path)).toBe("/talk/pic.png");
    // The built file resolves images next to itself.
    expect(await deck.render()).not.toContain("<base");
  });

  test("keeps Hono routing, including routes the author adds and mounting", async () => {
    const deck = deckOf(textSlide("one"));
    deck.get("/hello", (c) => c.text("hi"));
    deck.options("/hello", (c) => c.body(null, 204));
    expect(await (await served(deck).request("/hello")).text()).toBe("hi");
    expect(
      (await served(deck).request("/hello", { method: "OPTIONS" })).status,
    ).toBe(204);

    const app = new Hono()
      .use(presenter({ enabled: true }))
      .route("/talk", deck);
    expect(await (await app.request("/talk/presenter")).text()).toContain(
      "one",
    );
  });

  test("a render error answers 500 and the next request renders again", async () => {
    let fail = true;
    const deck = deckOf(
      new Hinote().slide(() => {
        if (fail) throw new Error("boom");
        return <p>recovered</p>;
      }),
    );
    expect((await deck.request("/")).status).toBe(500);
    fail = false;
    expect(await (await deck.request("/")).text()).toContain("recovered");
  });
});

describe("sync over the deck server", () => {
  async function listen(deck: AnyHinote, id: string, channel = "") {
    const controller = new AbortController();
    const query = new URLSearchParams({ id, channel });
    const response = await served(deck).request(`/_hinote/events?${query}`, {
      signal: controller.signal,
    });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const next = async (): Promise<unknown> => {
      while (true) {
        const data = /^data: (.*)$/m.exec(buffer);
        if (data) {
          buffer = buffer.slice(data.index + data[0].length);
          return JSON.parse(data[1] ?? "null");
        }
        const chunk = await reader.read();
        if (chunk.done) throw new Error("stream closed");
        buffer += decoder.decode(chunk.value);
      }
    };
    return { next, close: () => controller.abort() };
  }

  const send = (deck: AnyHinote, body: string) =>
    served(deck).request("/_hinote/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });

  test("relays a message to the other pages, not back to the sender", async () => {
    const deck = deckOf(textSlide("x"));
    const a = await listen(deck, "a");
    const b = await listen(deck, "b");
    try {
      const message = { type: "navigate", slide: 1, step: 0 };
      const sent = await send(
        deck,
        JSON.stringify({ channel: "", from: "a", message }),
      );
      expect(sent.status).toBe(204);
      expect(await b.next()).toEqual(message);
      const reply = { type: "hello" };
      await send(
        deck,
        JSON.stringify({ channel: "", from: "b", message: reply }),
      );
      // a's first message is b's reply, so a never saw its own navigate.
      expect(await a.next()).toEqual(reply);
    } finally {
      a.close();
      b.close();
    }
  });

  test("pages on another channel do not follow", async () => {
    const deck = deckOf(textSlide("x"));
    const talk = await listen(deck, "talk", "/talk");
    const other = await listen(deck, "other", "/other");
    try {
      const message = { type: "navigate", slide: 1, step: 0 };
      await send(
        deck,
        JSON.stringify({ channel: "/other", from: "x", message }),
      );
      expect(await other.next()).toEqual(message);
      const own = { type: "hello" };
      await send(
        deck,
        JSON.stringify({ channel: "/talk", from: "x", message: own }),
      );
      // The first message on /talk is its own, not the one sent to /other.
      expect(await talk.next()).toEqual(own);
    } finally {
      talk.close();
      other.close();
    }
  });

  test("building a deck while pages are open tells them to reload", async () => {
    const deck = deckOf(textSlide("old"));
    const page = await listen(deck, "page", "/talk");
    try {
      // What `bun --hot` and `hinote dev` do when deck.tsx changes.
      deckOf(textSlide("new"));
      expect(await page.next()).toEqual({ type: "reload" });
    } finally {
      page.close();
    }
  });

  test("refuses bodies that are not sync messages", async () => {
    const deck = deckOf(textSlide("x"));
    expect((await send(deck, "nope")).status).toBe(400);
    // The page sends JSON; a form or a plain text body is not a message.
    const plain = await served(deck).request("/_hinote/sync", {
      method: "POST",
      body: JSON.stringify({ channel: "", from: "a", message: {} }),
    });
    expect(plain.status).toBe(400);
    expect((await send(deck, JSON.stringify({ message: {} }))).status).toBe(
      400,
    );
    expect(
      (
        await send(
          deck,
          JSON.stringify({ from: "a", message: "x".repeat(5000) }),
        )
      ).status,
    ).toBe(413);
  });
});

describe("document.trailingSlash", () => {
  test("serves slides and presenter with trailing slashes, updates links and <base href>, and keeps --single on hashes", async () => {
    const deck = new Hinote({ document: { trailingSlash: true } })
      .slide(
        <p>
          <Link to="end">end</Link>
        </p>,
      )
      .slide(<p>middle</p>)
      .slide({ id: "end" }, <p>end</p>);
    const app = served(deck);

    const root = await (await app.request("/")).text();
    expect(root).toContain('<base href="./"/>');
    expect(root).toContain('data-hinote-trailing-slash=""');
    expect(root).toContain('<link rel="next" href="2/"/>');
    expect(root).toContain('<a href="3/" data-hinote-to="end">end</a>');

    const second = await (await app.request("/2/")).text();
    expect(second).toContain('<base href="../"/>');
    expect(second).toContain('<link rel="prev" href="1/"/>');
    expect(second).toContain('<link rel="next" href="3/"/>');

    const presenterRoot = await (await app.request("/presenter/")).text();
    expect(presenterRoot).toContain('<base href="../"/>');
    expect(presenterRoot).toContain('<link rel="next" href="presenter/2/"/>');
    expect(presenterRoot).toContain(
      '<a href="presenter/3/" data-hinote-to="end">end</a>',
    );

    const presenterSecond = await (await app.request("/presenter/2/")).text();
    expect(presenterSecond).toContain('<base href="../../"/>');
    expect(presenterSecond).toContain('<link rel="prev" href="presenter/1/"/>');
    expect(presenterSecond).toContain('<link rel="next" href="presenter/3/"/>');

    const single = await deck.render();
    expect(single).toContain('<a href="#3" data-hinote-to="end">end</a>');
    expect(single).toContain('<html data-page="static">');
  });

  test("redirects slashless slide and presenter URLs with 301 without redirecting assets or unknown paths", async () => {
    const deck = new Hinote({ document: { trailingSlash: true } })
      .slide(<p>one</p>)
      .slide(<p>two</p>);
    const app = served(deck);

    for (const [from, to] of [
      ["/1", "http://localhost/1/"],
      ["/2", "http://localhost/2/"],
      ["/2?x=1", "http://localhost/2/?x=1"],
      ["/presenter", "http://localhost/presenter/"],
      ["/presenter/2", "http://localhost/presenter/2/"],
    ] as const) {
      const response = await app.request(from);
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe(to);
    }

    for (const missing of [
      "/photo.png",
      "/assets/logo.svg",
      "/0",
      "/3",
      "/01",
      "/presenter/3",
      "/nope",
    ]) {
      expect((await app.request(missing)).status).toBe(404);
    }

    const mounted = new Hono()
      .use("/slides/talk/*", presenter({ enabled: true }))
      .route("/slides/talk/", deck);
    expect((await mounted.request("/slides/talk/")).status).toBe(200);
    expect((await mounted.request("/slides/talk/2/")).status).toBe(200);
    expect((await mounted.request("/slides/talk/presenter/2/")).status).toBe(
      200,
    );
    const redirected = await mounted.request("/slides/talk/2");
    expect(redirected.status).toBe(301);
    expect(redirected.headers.get("location")).toBe(
      "http://localhost/slides/talk/2/",
    );
    const redirectedPresenter = await mounted.request(
      "/slides/talk/presenter/2",
    );
    expect(redirectedPresenter.status).toBe(301);
    expect(redirectedPresenter.headers.get("location")).toBe(
      "http://localhost/slides/talk/presenter/2/",
    );
  });

  test("rejects non-boolean trailingSlash", () => {
    expect(
      () =>
        new Hinote({
          // @ts-expect-error trailingSlash must be boolean
          document: { trailingSlash: "always" },
        }),
    ).toThrow('Document option "trailingSlash" must be true or false.');
  });
});
