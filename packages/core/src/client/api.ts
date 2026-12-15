// What a page offers scripts in the browser as `window.hinote`. The types are
// in ../types.ts, so a package can use them without importing this module.
// The global itself is declared in client-global.ts (`@hinotejs/core/client`).
// Declaring it here would type `hinote` in every file that imports "hinote",
// including slide render functions, which run on the server.
export type { HinoteClient, Observed, Position, Role } from "../types.ts";
