# Codex milestone 1 handoff

## What changed

- Server forwarding uses the configured rightmost proxy hop and falls back to the peer address for invalid or incomplete chains. The create and peek rate limit uses that address throughout the connection.
- Send-budget accounting follows the Socket.IO connection through room join, leave and takeover. An over-budget transport closes without waiting for its backlog to drain. Replay and frame pacing share the connection's remaining budget. Pending gallery work clears when the room returns to the lobby or starts a word vote.
- Fresh joins return `LIMIT_EXCEEDED` when the sum of existing seats and permanently blocked nicknames reaches 1,024. Current seats can still resume or be kicked, and earlier nickname blocks stay in effect for the room's lifetime.
- The multi-stage Dockerfile uses Corepack with the root pnpm pin and a frozen install. The runtime runs as `node`, serves `apps/web/dist` through the bundled server and checks `/healthz`. The Compose example inherits the image health check. Docker Hub returned the exact digest in the frozen plan.
- CI uses the frozen action SHAs, separate checks and Chromium Playwright jobs, and a Docker smoke job for `/healthz` and `/r/ABCD`. The root `test:e2e` script invokes Playwright directly. Renovate keeps exact dependencies and image digests. The pin check validates exact versions, internal workspace references and the Node and pnpm pins.

## Verification

- Passed frozen install, typecheck, lint, pin check and the local build with Node 24.22.3 and pnpm 10.34.6.
- Passed 99 tests across six files, comprising 42 protocol tests, 39 server unit tests and 18 real-socket integration tests.
- The production server bundle returned healthy JSON at `/healthz` and served an HTML fixture at `/r/ABCD`.

## Remaining integration and protocol work

- Docker is unavailable in this environment. The Dockerfile and Compose configuration were checked by inspection. The image build and smoke test are wired into CI.
- This worktree has the web workspace manifest. The combined web build, theme check, Playwright, CI execution, phone checkpoint, browser blank parity and LAN paint timing remain after integration. The frame interval remains 250 ms pending measurement.
- Two proposed wire changes are in [protocol-change-requests.md](/workspace/doodle-rebuild-review/protocol-change-requests.md). Back to lobby currently returns to an ordinary lobby. A worst-case resume acknowledgement with heavily escaped stroke IDs can exceed the send budget and close its connection. Both proposals need joint approval.
- The web app, e2e suite, protocol and lockfile are untouched. The branch has no new commits.

## Proposed commits

1. Harden proxy address selection, connection budgets and moderation state, with regression tests.
2. Add the pinned production image, Compose example and GitHub Actions checks.
3. Strengthen pin checks, configure Renovate and record the Codex handoff.
