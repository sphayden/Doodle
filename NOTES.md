# Doodle rebuild notes

Stage 1 implements the protocol and server on the `rebuild` branch. The brief and frozen Revision 3 plan are the source of truth. The server and protocol use TypeScript source in development, and esbuild packages the server for production.

## Run and verify

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm check-pins
pnpm build
pnpm dev
```

Node 24.22.3 and pnpm 10.34.6 are pinned. The workspace uses the sibling `.pnpm-store` directory and requires exact versions. The Stage 2 and 3 package pins are in the lockfile. The registry engine and peer checks matched Node 24, React 19.3, Vite 8 and ESLint 10. Perfect Freehand 1.2.3, UQR and the three font packages declared no engine or peer constraints. Prettier requires Node 14+, Playwright 20+, and the React Hooks plugin 18+.

`pnpm dev` runs the server on port 3000. `pnpm --filter @doodle/server start` runs the bundle. `GET /healthz` returns the live room count and uptime. If `WEB_DIST` is present at startup, the server serves its assets and returns its index at `/` and valid `/r/:CODE` paths. The web workspace currently contains its pinned manifest.

Server environment settings include `PORT`, `HOST`, `CORS_ORIGIN` (comma-separated HTTP origins), `TRUST_PROXY`, `WEB_DIST`, `LOG_LEVEL` and `MAX_ROOMS`. Use `DOODLE_FAST_TIMERS=1` for short test phases, or override individual timers with names such as `DOODLE_DRAWING_MS`, `DOODLE_WORD_VOTE_MS` and `DOODLE_HOST_HANDOVER_MS`. Mock judge options include `MOCK_JUDGE_FAIL` (`never`, `always`, `first-attempt`, `invalid`, `hang`, or `rounds:1,3`) and `MOCK_JUDGE_HEALTH`. Test timer and mock overrides require `DOODLE_ALLOW_TEST_TIMERS=1` in production.

## Rendering and traffic checkpoints

- `pnpm test` writes the D22b raster screen to `test-results/blank-parity.json`. The Perfect Freehand outline candidate advances under the frozen decision rule. Stage 2 still needs to compare the same contract with actual browser paint and Submit state across layouts and pixel ratios.
- `pnpm bench:fanout` runs the headless D29 screen with 16 clients, a 50 ms outbox, and five 60 s trials at 250, 200, 150 and 100 ms. It writes latency percentiles, Engine.IO application message bytes/count, process CPU and queue high-water marks to `test-results/fanout.json`. `DOODLE_BENCH_DURATION_MS`, `DOODLE_BENCH_REPEATS` and `DOODLE_BENCH_INTERVALS` can shorten a diagnostic run. Stage 2 measures generation-to-visible-paint before changing the 250 ms default.
- The client declares visible peers with `canvas:view` on drawing entry and after resume. The session ack carries the author’s own cursor and canvas. A viewer must assemble the newest baseline before applying contiguous frames.

## Deviations from joint plan

The room owns one coalescing flush handle. Its pending live frame lists are per binding so the deferred budget can charge each recipient’s queued work and scroll-out can discard that binding’s frames immediately. The lists share mutation payload references.

The default frame interval and browser blank check are Stage 2 gates. Browser UI, browser end-to-end tests, and Docker/CI packaging are later stages.

### Chunk 2 browser checkpoints

D22b ran in system Chromium using the shipped canvas renderer and the frozen `hasVisibleMark`. Each layout/DPR pair rendered eight stage-1 fixtures and the first 320 drawings from its seed 41267 corpus. The browser check counted a backing-store pixel with alpha ≥128 as ink. Counts below compare that observation to the shared function that gates Submit.

| Viewport | Canvas CSS width | DPR | False blanks | False visibles |
| --- | ---: | ---: | ---: | ---: |
| Phone portrait, 390 × 844 | 356 | 1 | 0 | 23 |
| Phone portrait, 390 × 844 | 356 | 2 | 0 | 7 |
| Phone portrait, 390 × 844 | 356 | 3 | 0 | 3 |
| Phone landscape, 844 × 390 | 520 | 1 | 0 | 13 |
| Phone landscape, 844 × 390 | 520 | 2 | 0 | 3 |
| Phone landscape, 844 × 390 | 520 | 3 | 1 | 2 |
| Desktop, 1280 × 800 | 736 | 1 | 0 | 5 |
| Desktop, 1280 × 800 | 736 | 2 | 0 | 1 |
| Desktop, 1280 × 800 | 736 | 3 | 1 | 1 |

The 2,952 comparisons produced two false blanks and 58 false visibles. With fixtures first and zero-based indexing, sample 57 was a false blank at landscape and desktop DPR 3, and sample 230 was a false visible at every DPR 3 size. This fails the D22b authority gate. A joint decision on the candidate or rendering contract is needed before rerunning both stages. This chunk uses the frozen shared gate for Submit as specified.

D29 loopback diagnostic at the interim 250 ms fan-out default used one desktop drawer and one phone-sized Chromium watcher on the same machine. Twelve isolated pointer-down dots were timed on the shared system clock through the first animation-frame callback that observed ink on the remote canvas. Nearest-rank p50 was 277 ms, p95 and max were 286 ms, and all 12 appeared. This measured canvas readback, with no compositor presentation measurement or queue high-water capture. The representative LAN workload, repetitions and interval comparison remain pending. Browser capture batches held strokes every 50 ms and flushes on pointer-up.
