// The commands people run day to day. Each is a few plumbing steps in a row;
// its help names them.
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, relative, resolve, sep } from "node:path";

import type { AnyHinote } from "@hinotejs/core/internal";

import {
  copyAssets,
  embedAssets,
  resolveAssetRoots,
  rewriteHtmlUrls,
} from "../build/assets.ts";
import { deckPath, loadDeckFile } from "../build/load.ts";
import { serve } from "../build/runtime.ts";
import { renderSingle, serveScripts } from "../build/scripts.ts";
import { createDevApp } from "../build/server.ts";
import { writeSite } from "../build/site.ts";
import { HinoteError, isHinoteError, UsageError } from "../errors.ts";
import { takeSnapshots } from "../snapshot/snapshot.ts";
import { booleanFlag, numberFlag, stringFlag, stringListFlag } from "./args.ts";
import type { Command } from "./command.ts";
import { COMMANDS, diffProject, initProject, packageManager } from "./init.ts";
import {
  ASSETS_FLAG,
  DECK_ARG,
  issueLines,
  OUTPUT_FLAG,
  plural,
  writeOutput,
} from "./plumbing.ts";

function isLoopback(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

// The addresses to print for a host. A wildcard host listens on every
// interface, so list this machine's network addresses as well.
function reachableAddresses(host: string): string[] {
  if (host !== "0.0.0.0" && host !== "::")
    return [host.includes(":") ? `[${host}]` : host];
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && net.family === "IPv4" && !net.internal)
    .map((net) => net!.address);
  return ["127.0.0.1", ...lan];
}

// Edits under these directories do not change the deck.
const IGNORED_DIRS = new Set(["node_modules", ".git", ".tmp", "dist"]);

function isIgnored(root: string, file: string): boolean {
  const path = relative(root, resolve(root, file));
  return path.split(sep).some((part) => IGNORED_DIRS.has(part));
}

export const init: Command = {
  name: "init",
  group: "porcelain",
  summary: "Create a deck project and install it",
  args: "[dir]",
  maxArgs: 1,
  description: `Writes deck.tsx, style.css, tsconfig.json, and package.json into the directory (the current one by default), then installs with the package manager that ran hinote: bunx runs bun install, npx runs npm install. It never overwrites a file. Where a package.json already exists it is left alone, nothing is installed, and the packages to add are printed.

--diff writes nothing. It compares an existing project with what this version of init writes: tsconfig.json line by line, and the package ranges in package.json. deck.tsx and style.css are yours, so it leaves them out. Take what you want from the report by hand.`,
  flags: {
    install: {
      type: "boolean",
      description: "Install the packages. --no-install only writes the files.",
      default: "true",
    },
    diff: {
      type: "boolean",
      description:
        "Compare an existing project with what this version writes, and change nothing.",
    },
  },
  examples: [
    "bunx hinote init my-talk",
    "npx hinote init my-talk --no-install",
    "bunx hinote init --diff",
  ],
  async run(args, out) {
    const dir = args.positionals[0] ?? ".";
    const pm = packageManager();
    if (args.flags.diff === true) {
      const diff = await diffProject(dir);
      const text: string[] = [];
      for (const file of diff.files) {
        if (file.status === "same") continue;
        text.push(
          file.status === "missing"
            ? `${file.file}: missing`
            : `${file.file}: differs\n--- ${file.file}\n+++ hinote init ${diff.version}\n${file.lines?.join("\n") ?? ""}`,
        );
      }
      for (const pkg of diff.packages)
        text.push(
          `package.json: ${pkg.name} ${pkg.have ?? "(missing)"} -> ${pkg.want}`,
        );
      out.result(
        diff,
        text.length > 0 ? text : `Matches hinote init ${diff.version}.`,
      );
      return;
    }
    const commands = COMMANDS[pm];
    const { files: written, wrotePackage } = await initProject(dir);
    const install = commands.install.join(" ");
    const next = `${commands.hinote} dev`;
    const guide = "Guide: hinote skills get core";
    const report = (
      installed: boolean,
      steps: string[],
      extra: string[] = [],
    ) =>
      out.result({ files: written, installed, next: steps }, [
        ...written,
        ...extra,
        `\nNext: ${steps.join(" && ")}\n${guide}`,
      ]);

    // Someone else's package.json: say what to add instead of changing it.
    if (!wrotePackage) {
      const add = [`${commands.add} hinote hono`];
      report(
        false,
        [...add, next],
        [
          `\npackage.json already exists, so add the packages yourself:`,
          ...add.map((line) => `  ${line}`),
        ],
      );
      return;
    }
    if (args.flags.install === false) {
      report(false, [`cd ${dir}`, install, next]);
      return;
    }

    if (!out.json) console.log(`\n> ${install}`);
    const [bin = "", ...rest] = commands.install;
    const code = await new Promise<number>((done) => {
      // With --json, stdout is for JSON only, so the installer's output goes
      // to stderr.
      const child = spawn(bin, rest, {
        cwd: resolve(dir),
        stdio: ["ignore", out.json ? 2 : "inherit", "inherit"],
      });
      child.on("error", () => done(1));
      child.on("exit", (status) => done(status ?? 1));
    });
    if (code !== 0)
      // The files stay: installing again is all that is left.
      throw new HinoteError(`${install} failed. The files are in place.`, {
        code: "install-failed",
        hint: `cd ${dir} && ${install}`,
      });
    report(true, [`cd ${dir}`, next]);
  },
};

const DEFAULT_PORT = 4321;

export const dev: Command = {
  name: "dev",
  group: "porcelain",
  summary: "Serve the deck, reload on edits, with the presenter view",
  args: DECK_ARG,
  maxArgs: 1,
  description: `Serves the deck at / and, on this machine, the presenter view at /presenter, and reloads open pages when a file in the deck directory changes. A deck that fails to load is reported, and the last one keeps serving. It runs until stopped.

Without --port it tries 4321 and advances to the next free port if it is in use. Pass --port 0 to let the OS pick a free port, or a specific port to require that port.

With --json it prints one {"event", "data"} line per event: listening (the URLs), notice (a warning, such as serving the network or switching from a busy port), reloaded, and reload-failed (the error).

--host 0.0.0.0 serves the network too. Every file in the deck directory can then be fetched, and the presenter view and sync stay off unless HINOTE_PRESENTER=1 and HINOTE_SYNC=1 are set.`,
  flags: {
    port: {
      type: "number",
      alias: "p",
      value: "port",
      default: "4321",
      description:
        "Port to listen on (0 for a free port; default advances if busy).",
    },
    host: {
      type: "string",
      value: "host",
      default: "127.0.0.1",
      description: "Address to listen on.",
    },
    assets: ASSETS_FLAG,
  },
  examples: [
    "hinote dev",
    "hinote dev --port 0 --json",
    "hinote dev talk/deck.tsx --port 5000 --json",
  ],
  async run(args, out) {
    const deckFile = deckPath(args.positionals[0]);
    const root = dirname(deckFile);
    const cliAssets = stringListFlag(args, "assets");
    const requestedPort = numberFlag(args, "port");
    if (
      requestedPort !== undefined &&
      (requestedPort < 0 || requestedPort > 65535)
    )
      throw new UsageError("--port must be from 0 to 65535.");
    const port = requestedPort ?? DEFAULT_PORT;
    // Only this machine by default. --host 0.0.0.0 lets a phone or another
    // laptop on the network open the deck and follow along.
    const host = stringFlag(args, "host") ?? "127.0.0.1";
    // The presenter view and page sync are for presenting from this machine.
    // On localhost dev turns both on; on the network they stay off unless set
    // by hand, since anyone who can reach the server could read the notes and
    // drive the slides. They are separate switches so a host can gate notes
    // without stopping audience pages from following.
    if (isLoopback(host)) {
      process.env.HINOTE_PRESENTER = "1";
      process.env.HINOTE_SYNC = "1";
    }
    const presenting = process.env.HINOTE_PRESENTER === "1";
    const syncing = process.env.HINOTE_SYNC === "1";
    const prepare = async (loaded: AnyHinote) => {
      loaded.live = true;
      await serveScripts(loaded);
      return loaded;
    };
    let deck = await prepare(await loadDeckFile(deckFile));
    const app = createDevApp(
      () => deck,
      root,
      () => resolveAssetRoots(root, deck.config.document?.assets, cliAssets),
    );
    const server = await serve({
      port,
      hostname: host,
      fetch: app.fetch,
      fallback: requestedPort === undefined,
    });

    const presenterPath = deck.config.document?.trailingSlash
      ? "/presenter/"
      : "/presenter";
    const urls = reachableAddresses(host).map((address) => ({
      deck: `http://${address}:${server.port}/`,
      presenter: presenting
        ? `http://${address}:${server.port}${presenterPath}`
        : undefined,
    }));
    out.event(
      "listening",
      { file: deckFile, urls },
      urls
        .flatMap((url) => [
          `hinote dev ${url.deck.slice(0, -1)}`,
          ...(url.presenter ? [`presenter ${url.presenter}`] : []),
        ])
        .join("\n"),
    );
    // Agents need these as much as people do, so they are events, not notes.
    const notice = (message: string) =>
      out.event("notice", { message }, message);
    if (requestedPort === undefined && server.port !== DEFAULT_PORT) {
      notice(
        `Port ${DEFAULT_PORT} is in use; listening on ${server.port} instead.`,
      );
    }
    if (!isLoopback(host)) {
      notice(
        `Serving ${root} to the network: every file in it can be fetched.`,
      );
      if (!presenting || !syncing)
        notice(
          !presenting && !syncing
            ? "The presenter view and sync are off on the network. Run with HINOTE_PRESENTER=1 HINOTE_SYNC=1 to turn them on."
            : !presenting
              ? "The presenter view is off on the network. Run with HINOTE_PRESENTER=1 to turn it on."
              : "Sync and the pointer are off on the network. Run with HINOTE_SYNC=1 to turn them on.",
        );
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = Promise.resolve();
    const reload = () => {
      loading = loading.then(async () => {
        try {
          // Building the new deck tells open pages to reload (see deck/hub.ts).
          deck = await prepare(await loadDeckFile(deckFile));
          out.event("reloaded", { file: deckFile }, "reloaded");
        } catch (error) {
          // Keep serving the last deck that loaded.
          const message =
            error instanceof Error ? error.message : String(error);
          if (out.json) out.event("reload-failed", { message }, message);
          else console.error(isHinoteError(error) ? message : error);
        }
      });
    };
    const watcher = watch(root, { recursive: true }, (_event, file) => {
      if (file && isIgnored(root, file)) return;
      clearTimeout(timer);
      timer = setTimeout(reload, 100);
    });

    const shutdown = () => {
      watcher.close();
      server.stop();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  },
};

export const build: Command = {
  name: "build",
  group: "porcelain",
  summary: "Write the deck as a site, one page per slide",
  args: DECK_ARG,
  maxArgs: 1,
  description: `Writes every page the deck serves into a directory for GitHub Pages, Cloudflare Pages, Netlify, or any static host: 1.html, 2.html, 3.html for the slides and index.html for the deck root, which shows the first, the stylesheet and runtime they share under _hinote/, and the files the slides refer to. The host answers /2 with 2.html, as those hosts do (Vercel with cleanUrls). Moving to a slide fetches its page, so the site has to be served; opened from disk it shows only the first slide. Links are relative to the deck root, so the site works under any path, such as a GitHub Pages project site.

With --presenter (or HINOTE_PRESENTER=1 in the environment) it also writes presenter.html and presenter/2.html, which sync with the audience pages in the same browser. Anyone can open those and read the notes. --no-presenter leaves them out even when HINOTE_PRESENTER=1 is set.

With --single it writes one HTML file instead, which opens without a server: every slide, the slide in the hash (#3), no presenter, no sync. It copies the files the slides refer to next to it, or with --embed puts them into the HTML as data: URLs, so the one file is the whole deck, to attach or send. Large images make it large.

--single is the same as:
  hinote render | hinote inline -o dist/index.html
  hinote assets -o dist`,
  flags: {
    output: OUTPUT_FLAG(
      "The directory to write, or with --single the HTML file.",
      "dist, or dist/index.html with --single",
    ),
    presenter: {
      type: "boolean",
      description:
        "Also write presenter.html and presenter/<n>.html (with speaker notes). --no-presenter leaves them out even when HINOTE_PRESENTER=1 is set.",
    },
    single: {
      type: "boolean",
      description: "Write one HTML file that opens without a server.",
    },
    embed: {
      type: "boolean",
      description:
        "With --single, put the files the slides load into the HTML, so it is one file to send.",
    },
    assets: ASSETS_FLAG,
  },
  examples: [
    "hinote build",
    "hinote build --presenter",
    "hinote check && hinote build -o site",
    "hinote build --single --embed -o talk.html",
  ],
  async run(args, out) {
    const deckFile = deckPath(args.positionals[0]);
    const single = args.flags.single === true;
    const presenter = booleanFlag(args, "presenter");
    if (args.flags.embed && !single)
      throw new UsageError(
        "--embed puts the files into one HTML file, which only --single writes.",
        "hinote build --single --embed",
      );
    if (presenter === true && single)
      throw new UsageError(
        "--single writes one audience HTML file and never includes the presenter view.",
        "Run without --single to write presenter pages: hinote build --presenter",
      );
    const deck = await loadDeckFile(deckFile);
    const deckDir = dirname(deckFile);
    const allowedRoots = resolveAssetRoots(
      deckDir,
      deck.config.document?.assets,
      stringListFlag(args, "assets"),
    );
    if (!single) {
      const outDir = resolve(stringFlag(args, "output") ?? "dist");
      const {
        pages,
        copied,
        presenter: wrotePresenter,
      } = await writeSite(deck, deckDir, outDir, { presenter, allowedRoots });
      out.result({ output: outDir, pages, copied, presenter: wrotePresenter }, [
        outDir,
        plural(pages.length, "page") +
          (wrotePresenter ? " (including presenter)" : "") +
          (copied.length > 0
            ? `, copied ${plural(copied.length, "file")}`
            : ""),
      ]);
      return;
    }
    const output = resolve(stringFlag(args, "output") ?? "dist/index.html");
    const html = await renderSingle(deck);
    if (args.flags.embed) {
      const embedded = await embedAssets(html, deckDir, allowedRoots);
      await writeOutput(output, embedded.html);
      out.result(
        { output, embedded: embedded.embedded, bytes: embedded.bytes },
        [
          output,
          ...(embedded.embedded.length > 0
            ? [
                `embedded ${plural(embedded.embedded.length, "file")}, ${Math.round(embedded.bytes / 1024)} KB`,
              ]
            : []),
        ],
      );
      return;
    }
    const { copied, rewrites } = await copyAssets(
      html,
      deckDir,
      dirname(output),
      allowedRoots,
    );
    await writeOutput(
      output,
      rewriteHtmlUrls(html, rewrites, { keepSuffix: true }),
    );
    out.result({ output, copied }, [
      output,
      ...(copied.length > 0 ? [`copied ${plural(copied.length, "file")}`] : []),
    ]);
  },
};

export const assets: Command = {
  name: "assets",
  group: "porcelain",
  summary: "Copy the files the slides refer to, for a server of your own",
  args: DECK_ARG,
  maxArgs: 1,
  description: `Copies only the files the slides refer to (see hinote refs) into one directory, keeping their paths. Serve that directory beside the deck: serveStatic({ root: "./public" }) on Bun and Node, or [assets] directory = "./public" in wrangler.toml. Nothing else in the deck directory, such as its source, ends up there.`,
  flags: {
    output: OUTPUT_FLAG("The directory to copy into.", "public"),
    assets: ASSETS_FLAG,
  },
  examples: ["hinote assets", "hinote assets talk/deck.tsx -o talk/public"],
  async run(args, out) {
    const deckFile = deckPath(args.positionals[0]);
    const outDir = resolve(stringFlag(args, "output") ?? "public");
    const deck = await loadDeckFile(deckFile);
    const deckDir = dirname(deckFile);
    const allowedRoots = resolveAssetRoots(
      deckDir,
      deck.config.document?.assets,
      stringListFlag(args, "assets"),
    );
    const { copied } = await copyAssets(
      await deck.render(),
      deckDir,
      outDir,
      allowedRoots,
    );
    out.result(
      { output: outDir, copied },
      copied.length > 0 ? copied : "The slides refer to no files.",
    );
  },
};

// "2,5,8" → [2, 5, 8]: whole numbers from 1, in ascending order, each once.
function slideNumbers(list: string): number[] {
  const parts = list.split(",").map((part) => part.trim());
  if (parts.some((part) => !/^[1-9]\d*$/.test(part)))
    throw new UsageError(
      `--slides ${JSON.stringify(list)} is not a list of slide numbers.`,
      "Give numbers from 1, separated by commas: --slides 2,5,8",
    );
  return [...new Set(parts.map(Number))].sort((a, b) => a - b);
}

export const snapshot: Command = {
  name: "snapshot",
  group: "porcelain",
  summary: "Write one PNG per slide and report layout problems",
  args: DECK_ARG,
  maxArgs: 1,
  description: `Serves the deck on this machine, opens each slide in a browser, reveals every \`<Step>\` (with no fade), and writes shots/1.png, shots/2.png, and so on. Each picture is the canvas (1920×1080 at 16:9), not the window, and shows the finished slide the way print does. The same pass reports layout issues: elements that leave the canvas (\`overflow\`) or whose content is clipped inside a box (\`clipped\`) are problems; elements that cross the safe area (\`safe-area\`, the theme's \`spacing.safe\` inset) a title, the slide's first heading, that takes more than one line (\`title-wrap\`), and text that wraps and leaves one character alone on a line (\`lone-character\`, code excluded) are warnings. Problems exit 1; warnings alone exit 0. Mark intentional bleed with \`data-hinote-bleed\`. The server stops when the pictures are written. Presenter pages are not included. Default \`hinote check\` still does not open a browser.

--slides 2,5,8 photographs and measures only those slides. Pictures keep the slide's number (shots/5.png), and the report covers only those slides. A number the deck does not have is a usage error.

The pictures are taken by a Chromium hinote drives over the Chrome DevTools Protocol: Google Chrome, Chromium, or Edge where they are installed, else the newest build Playwright (and Vitest's browser mode), Puppeteer, or agent-browser downloaded. HINOTE_CHROME names the binary instead. As root, hinote adds --no-sandbox. Extra Chromium flags go in HINOTE_CHROME_FLAGS; a start failure puts Chrome's stderr tail in the error hint.`,
  flags: {
    output: OUTPUT_FLAG("The directory to write the PNGs into.", "shots"),
    slides: {
      type: "string",
      value: "n,n,...",
      default: "every slide",
      description:
        "Only these slide numbers, comma-separated, counted as in /<n>.",
    },
    assets: ASSETS_FLAG,
  },
  examples: [
    "hinote snapshot",
    "hinote snapshot --slides 2,5,8",
    "hinote snapshot -o shots",
    "hinote snapshot --json",
  ],
  async run(args, out) {
    const slides = stringFlag(args, "slides");
    const only = slides === undefined ? undefined : slideNumbers(slides);
    const deckFile = deckPath(args.positionals[0]);
    const outDir = resolve(stringFlag(args, "output") ?? "shots");
    const shot = await takeSnapshots(
      deckFile,
      outDir,
      only,
      stringListFlag(args, "assets"),
    );
    const ok = shot.problems.length === 0;
    const lines = [...shot.files, ...issueLines(shot.problems, shot.warnings)];
    out.result(shot, lines, ok);
    return ok ? 0 : 1;
  },
};
