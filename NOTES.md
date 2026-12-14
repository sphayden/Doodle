# Doodle rebuild notes

Milestone 1 includes the protocol, game server, browser app, test suite and deployment files. The brief and frozen Revision 3 plan govern the rebuild, with later rulings recorded in the decisions erratum.

## Run and verify

Use the pinned Node 24.22.3 and pnpm 10.34.6. The lockfile pins dependencies exactly.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm typecheck
pnpm lint
pnpm check-pins
pnpm test
```

`pnpm dev` runs the server on port 3000 and starts Vite, which proxies `/socket.io` to the server. To serve the production build, run `pnpm build` and then `pnpm --filter @doodle/server start`. The server serves the web build at `/` and valid `/r/:CODE` routes, and `GET /healthz` reports uptime and live room count. Use `WEB_DIST` to set a different web build directory.

### Browser tests

Playwright launches `apps/server/dist/main.js` and serves the built browser app. Run a fresh build after code changes.

```sh
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

To use installed Chrome and a separate port, run `PW_SYSTEM_CHROME=1 E2E_PORT=4537 pnpm test:e2e`. `PW_CHROME_PATH` overrides the default `/usr/bin/google-chrome`. Set `SHOTS_DIR` to enable the screenshot capture harness. Playwright covers journeys such as two tabs playing a full game, watching, reloading, returning to the lobby and drawing by touch. Vitest covers rules and edge cases.

The Playwright server sets `NODE_ENV=test` and `DOODLE_CREATE_PER_IP_CAPACITY=500`. The override raises the burst capacity of the room creation bucket for runs from one address. Production rejects it, including with `DOODLE_ALLOW_TEST_TIMERS=1`.

Room creation allows a burst of five per IP and refills one token every 12 seconds. Room previews have a separate burst of 60 per IP and refill one token per second so parties sharing an address can join by code. Unknown or malformed codes on preview and join share a per-IP budget of 10 misses that refills one token every 30 seconds. Exhausting it blocks preview and join, even for valid codes, until a token refills. Session resume is exempt: it answers `INVALID_TOKEN` for a missing room and a wrong token alike, so it reveals nothing about codes, and reconnects after a restart or a housemate's typos must not be blocked. IPv6 addresses share these budgets within a /64.

## Configuration and decisions

- Server settings include `PORT`, `HOST`, `CORS_ORIGIN` (comma-separated HTTP origins), `TRUST_PROXY`, `WEB_DIST`, `LOG_LEVEL` and `MAX_ROOMS`.
- Use `DOODLE_FAST_TIMERS=1` for short test phases, or set individual timers such as `DOODLE_DRAWING_MS`, `DOODLE_WORD_VOTE_MS` and `DOODLE_HOST_HANDOVER_MS`. `MOCK_JUDGE_FAIL` accepts `never`, `always`, `first-attempt`, `invalid`, `hang` and selections such as `rounds:1,3`. Test timer, fan-out interval and mock overrides require `DOODLE_ALLOW_TEST_TIMERS=1` in production.
- The coordinator's 60 s drawing default is overridable by Steven. Hosts can choose 45, 60 or 90 s for a room.
- The coordinator's sessionStorage resume-token policy is overridable by Steven. It gives two tabs independent seats. A binding proof rotates on resume, and an unproven duplicate tab gets the **Play here?** prompt.
- Blind-until-submit applies to each seat's protocol permissions. Watchers and mid-round joiners can watch live, including when a drawer opens a separate seat in another tab.
- The host's Back to lobby action preserves the last game's standings on the server, including for late joins and resumes. Starting a game clears the summary. Protocol v3 restricts stroke IDs to letters, digits, underscores and hyphens with a maximum of 32 characters. The web client uses 32-character hex IDs. Canonical UUIDs take 36 characters.

## Rendering and traffic checkpoints

### D22b blank parity

Vitest writes the raster screen to `reports/blank-parity.json`, outside Playwright's output directory. CI uploads it as `blank-parity`. The shared server and Submit gate counts ink when any of a logical pixel's 2×2 sub-samples survives erasure. The independent forward raster agreed with the outline check over 10,000 seeded drawings and ten fixtures. The two former mismatch samples are pinned as fixtures. The measured server CPU p99 was 1.7 ms for the 12,000-point drawing, and the outline library measured 2,002 bytes gzipped.

The Chromium matrix used the production canvas renderer, eight original fixtures plus 320 seeded drawings per layout and DPR, and a backing-store alpha threshold of 128. The report records the indices for each mismatch. An enabled Submit on browser-invisible residue is permitted under the coordinator's ruling.

| Viewport                   | Canvas width | False blanks at DPR 1 / 2 / 3 | False visibles at DPR 1 / 2 / 3 |
| -------------------------- | -----------: | ----------------------------: | ------------------------------: |
| Phone portrait, 390 × 844  |       356 px |                     0 / 0 / 0 |                      24 / 8 / 4 |
| Phone landscape, 844 × 390 |       520 px |                     0 / 0 / 0 |                      14 / 4 / 2 |
| Desktop, 1280 × 800        |       736 px |                     0 / 0 / 0 |                       6 / 2 / 1 |

The original matrix yielded 0 false blanks and 65 false visibles in 2,952 comparisons (149 false visibles across all 4,920 comparisons; an earlier draft said 61, corrected by Codex's round-7 re-run). The landscape flow then measured the letterboxed canvas at about 294–308 CSS px as the layout settled. Testing both widths at all three DPRs added 1,968 comparisons, with 0 false blanks and 84 false visibles (28 / 9 / 4 at 294 px and 27 / 9 / 7 at 308 px).

### D29 fan-out

`pnpm bench:fanout` runs the headless screen with 16 clients, 8 drawers generating 60 points/s each, 8 viewers, a 50 ms outbox and five 60 s trials per interval. It records generation-to-receipt latency, Engine.IO application bytes and messages, process CPU and queue high-water marks. `DOODLE_BENCH_DURATION_MS`, `DOODLE_BENCH_REPEATS` and `DOODLE_BENCH_INTERVALS` control diagnostic run length and candidates.

The headless screen recorded a receipt for every sent point × viewer. A few trials ended one scheduled point per drawer early. The browser screen explicitly generated all 3,600 points per drawer in every trial.

| Frame interval | Receipt p50 range (ms) | Receipt p95 range (ms) | Max (ms) | Application MB / trial | Messages / trial | CPU seconds / trial | Transport / deferred peak bytes |
| -------------- | ---------------------: | ---------------------: | -------: | ---------------------: | ---------------: | ------------------: | ------------------------------: |
| 250 ms         |            166.6–168.8 |            289.7–290.4 |    311.0 |              18.6–18.7 |    21,160–21,224 |             1.8–2.4 |                 11,510 / 11,368 |
| 200 ms         |            140.6–144.2 |            241.4–242.2 |    260.7 |              18.7–18.7 |    21,560–21,616 |             1.7–1.8 |                   9,902 / 9,768 |
| 150 ms         |            114.9–117.2 |            193.3–194.2 |    209.5 |              18.7–18.8 |    22,168–22,256 |             1.7–1.8 |                   8,126 / 8,000 |
| 100 ms         |              89.0–90.6 |            145.1–146.1 |    160.5 |              18.8–18.8 |    23,232–23,328 |             1.7–1.8 |                   7,172 / 6,440 |

The browser screen used eight real Chromium viewer pages, each painting eight visible tiles with the app's canvas store and renderer. Each interval pooled 1,152,000 point × viewer samples across five 60 s trials. The paint timestamp was the animation frame after the renderer applied the mutation. The worst Node-to-Chromium clock calibration uncertainty was 1.5 ms. The server and browsers ran on one host via its LAN address, which routed locally. Cross-device LAN and compositor presentation measurements remain open.

| Frame interval | p50 (ms) | p95 (ms) | Max (ms) | Recovered / missed samples | Transport / deferred peak bytes |
| -------------- | -------: | -------: | -------: | -------------------------: | ------------------------------: |
| 250 ms         |    186.3 |    304.1 |    354.2 |                      0 / 0 |                 11,486 / 11,344 |
| 200 ms         |    158.8 |    253.7 |    295.5 |                      0 / 0 |                   9,806 / 9,672 |
| 150 ms         |    136.1 |    206.2 |    237.4 |                      0 / 0 |                   8,142 / 8,016 |
| 100 ms         |    107.3 |    159.0 |    181.3 |                      0 / 0 |                   7,192 / 6,328 |

Repeating the two closest candidates with the production acknowledgement-driven outbox yielded the same selection.

| Frame interval | p50 (ms) | p95 (ms) | Max (ms) | Recovered / missed samples | Transport / deferred peak bytes |
| -------------- | -------: | -------: | -------: | -------------------------: | ------------------------------: |
| 150 ms         |    132.3 |    207.4 |    252.3 |                      0 / 0 |                   8,126 / 8,000 |
| 100 ms         |    105.5 |    158.7 |    194.4 |                      0 / 0 |                   7,192 / 6,440 |

The largest screened interval with browser p95 ≤ 200 ms was **100 ms**. The default `FRAME_INTERVAL_MS` uses that result. The dated baseline logs contain per-trial metrics and the benchmark source archive.

## Known gaps

- Chromium was used for the phone drawing flow. Physical iPhone Safari input and a full-room phone run with a throttled viewer and scroll-triggered baseline still need manual verification.
- Client coverage for the wake-lock lifecycle, browser gesture suppression, timed screen-reader announcements, keyboard gallery navigation and saved-image captions is incomplete. The reduced-motion tie overlay, unscored-result copy and local-hide behavior also need focused client coverage. Server integration verifies anonymous judging projections and the server-side takeover path.
- Docker image smoke runs in CI. This workspace has no Docker binary.
