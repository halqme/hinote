import type { Context, MiddlewareHandler } from "hono";
import { env } from "hono/adapter";

import { HinoteError } from "../errors.ts";
import { isPlainObject } from "../guards.ts";

declare module "hono" {
  interface ContextVariableMap {
    sync?: boolean;
  }
}

type SyncEnv = { HINOTE_SYNC?: string };

export type SyncOptions = {
  // true or false decides for every request this middleware sees. Left out,
  // a sync() in front of it decides, else HINOTE_SYNC=1.
  enabled?: boolean;
};

function isSyncing(c: Context): boolean {
  return c.get("sync") ?? env<SyncEnv>(c).HINOTE_SYNC === "1";
}

/**
 * Decides whether the decks behind it sync pages (SSE, POST, BroadcastChannel,
 * and the pointer) and sets `c.var.sync`. Independent of `presenter()`, which
 * only gates the presenter view and notes. Every Hinote runs one with no
 * options, which keeps a decision made in front of it and otherwise follows
 * HINOTE_SYNC=1. Put one in front of a mounted deck to decide in code:
 * `app.use("/talk/*", sync({ enabled: true }))`.
 */
export function sync(options: SyncOptions = {}): MiddlewareHandler {
  if (!isPlainObject(options))
    throw new HinoteError("sync() takes an options object.", {
      code: "sync-option",
      hint: "Write sync({ enabled: true }).",
    });
  for (const key of Object.keys(options))
    if (key !== "enabled")
      throw new HinoteError(`Unknown sync option "${key}".`, {
        code: "sync-option",
        hint: 'sync() takes only "enabled".',
      });
  const { enabled } = options;
  if (enabled !== undefined && typeof enabled !== "boolean")
    throw new HinoteError('sync option "enabled" must be true or false.', {
      code: "sync-option",
    });
  return async (c, next) => {
    c.set("sync", enabled ?? isSyncing(c));
    await next();
  };
}
