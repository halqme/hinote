// Keeps tsconfig.client.json from matching nothing, and guards the
// @hinotejs/core/client global types used by browser files.
import type { Position, Role } from "@hinotejs/core/client";

const role: Role = hinote.role;
hinote.on("position", (position: Position) => position.slide);

export { role };
