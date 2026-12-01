// The deck in a server of its own, with the bundles `bun run build` made.
//   bun run build && bun run start
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

import { Hono } from "hono";

import deck from "./deck.tsx";

const dist = fileURLToPath(new URL("./dist", import.meta.url));

// Each file the slides import, by its file URL, with the bundle that serves it.
const built: unknown = JSON.parse(
  await readFile(`${dist}/importmap.json`, "utf8"),
);
deck.importMap = Object.fromEntries(
  Object.entries(built ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  ),
);

export const app = new Hono();

app.get("/assets/:file", async (c) => {
  const file = Bun.file(`${dist}/assets/${basename(c.req.param("file"))}`);
  if (!(await file.exists())) return c.notFound();
  return c.body(await file.text(), 200, {
    "content-type": "text/javascript; charset=utf-8",
  });
});

app.route("/", deck);

export default app;
