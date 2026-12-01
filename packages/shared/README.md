# @hinote/shared

Code `@hinote/core` and the `@hinote/*` packages share: `dedent` for source written inside JSX, `PackageError`, the error hinote reports as its own, and `fnv1a`, the hash behind ids and versions. A deck does not import it; core and the packages that need it depend on it.
