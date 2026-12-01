import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

export async function tempDir(): Promise<string> {
  const scratch = join(import.meta.dir, "../.tmp");
  await mkdir(scratch, { recursive: true });
  return mkdtemp(join(scratch, "hinote-"));
}

// Runs `use` in a new directory under .tmp and removes it afterwards.
export async function inTempDir<T>(
  use: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await tempDir();
  try {
    return await use(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
