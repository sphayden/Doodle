# Doodle rebuild — notes

Ground-up rebuild of Doodle (multiplayer drawing game) on the orphan branch `rebuild`.
Nothing from the old app is reused. The brief lives outside the repo (SPEC.md); this file
records decisions, known gaps and how to run things.

## How to run

```sh
corepack enable            # uses pnpm@10.34.6 from package.json
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test                  # Vitest: unit + multi-client Socket.IO integration
pnpm dev                   # server on :3000 (tsx watch)
pnpm build                 # bundles apps/server to apps/server/dist
pnpm check-pins            # fails if any dependency version is not exact
```

Node 24 (`.nvmrc` = 24.22.3). All dependency versions are exact (`.npmrc` save-exact).

## Layout

- `packages/protocol` — zod schemas for every command/event, inferred types, constants
  (`CANVAS`, `ROOM_CAP`, timers, palette, limits). Consumed as TypeScript source
  (`exports` points at `src/index.ts`); the server bundle inlines it.
- `apps/server` — Node + Socket.IO. Transport-free room core (`src/game/`) driven by a
  scheduler, wired to sockets in `src/socket.ts`.
