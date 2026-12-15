# Doodle Stage 1 summary

The protocol, server, and server tests are ready for review on `rebuild`. The working tree is uncommitted.

## What shipped

- **Protocol** — strict Zod commands, acknowledgments and events, one 4:3 canvas constant, four-option word votes, sequenced canvas mutations, and anonymous judging entries.
- **Room and game rules** — one deadline wake per room, a 16-seat cap, watching and room lock, rotating resume proofs, host handover and moderation. Lobby settings cover rounds, 45/60/90-second drawing with a 60-second default, relaxed timers, judging and fallback, and built-in and custom words.
- **Drawing and judging** — blind-until-submit routing, chunked replay and catch-up, the 10-second away wait and 3-second grace, 2/1 player ballots, and a mock judge with one retry and configurable failure. Results include standings and tie-breaks, game over, rematch, and back to lobby.
- **Server and tooling** — membership checks, weighted rate limits, malformed-packet handling, environment config, `/healthz`, and static serving. Reused the draft scheduler, logger, and token bucket and rebuilt the keyed limiter. Exact dependency pins are locked with pnpm 10.34.6 and `save-exact=true`.

## Verification

`pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm check-pins`, and `pnpm build` passed. The production bundle returned 200 from `/healthz`.

The suite includes 42 protocol tests, 38 server unit tests, and 16 real-socket integration tests. All ten D12b cutoff scenarios passed.

```text
 Test Files  6 passed (6)
      Tests  96 passed (96)
```

The D22b raster screen found zero outline mismatches across 10,000 generated drawings and eight fixtures. The outline check took 1.84 ms p99 on the 12,000-point fixture. The grid produced 4,230 false visibles. [Raster report](test-results/blank-parity.json)

The D29 loopback screen completed five 60-second trials per interval with 16 clients and a 50 ms outbox. The largest interval below 200 ms p95 generation-to-receipt was 150 ms. The report includes message bytes and counts, CPU, and queue high-water marks. [Fan-out report](test-results/fanout.json)

| Frame interval | p95 generation-to-receipt |
| --- | --- |
| 250 ms | 289.4–289.8 ms |
| 200 ms | 241.5–242.6 ms |
| 150 ms | 193.0–194.1 ms |
| 100 ms | 145.0–145.7 ms |

## Deviation and remaining work

- The room owns one coalescing flush handle with per-binding frame lists. This lets the server charge each viewer’s deferred budget and discard that viewer’s queued work on scroll-out. The lists share mutation payload references. [NOTES.md](NOTES.md)
- The interim interval is 250 ms. Stage 2 selects the final interval using browser paint and validates the blank check against the browser renderer. Browser UI and end-to-end tests, Docker, and CI belong to later stages.
- An early static-serving test cleaned up its own generated fixture under `/tmp`. The final test creates and cleans up its fixture inside the repository.

## Files and proposed commits

1. **Pin dependencies and implement the protocol and room rules** — `.npmrc`, `package.json` pin changes, `pnpm-lock.yaml`, `apps/web/package.json`, `eslint.config.js`, `prettier.config.js`, `packages/protocol/`, `apps/server/src/{core,words}/`, `apps/server/src/judge/provider.ts`, `apps/server/vitest.config.ts`, `apps/server/test/helpers/points.ts`, and `apps/server/test/unit/machine.test.ts`.
2. **Wire the room runtime, Socket.IO gateway, and HTTP server** — `apps/server/build.mjs`, the rest of `apps/server/src/`, `apps/server/test/helpers/socket.ts`, `apps/server/test/unit/utilities.test.ts`, and `apps/server/test/integration/`.
3. **Add the fan-out benchmark and Stage 1 handoff** — `apps/server/bench/`, the `bench:fanout` scripts in `package.json` and `apps/server/package.json`, `apps/server/tsconfig.json`, `NOTES.md`, and `STAGE1-SUMMARY.md`.
