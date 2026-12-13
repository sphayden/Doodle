# Codex web summary

## CHUNK1

- Added the Vite and React shell, History API routing, typed Socket.IO commands, an external snapshot store, and tab-scoped resume credentials with one-use binding proof and explicit takeover.
- Built landing, invite join, responsive lobby, and the host settings sheet. Added room-full, locked, missing, kicked, closed, version-mismatch, and other-tab screens. Midgame joins use the player role so the server can admit them to the next round while they watch the current one.
- Centralized the paper theme and feature flags, kept the exact Fontsource pins already in the lockfile, and added lint and build checks for theme literals and installed font families. Extended the shared test-ID contract for all phases and major actions, including screens scheduled for later chunks.
- Frozen install, pin check, typecheck, lint, build, and all 99 Vitest tests passed. A temporary Chrome smoke run passed desktop creation, settings and reload, dialog focus restoration, mobile join and watch toggle, duplicate-tab takeovers, room capacity, kicks, and server game start. The coordinator's Playwright suite is absent from this worktree, so `pnpm test:e2e` exited with zero e2e tests and discovered Vitest files instead.
- The server can advance beyond the lobby. Later phases currently show a shell placeholder. Drawing playback, D22b and D29 browser measurements, judging, results, QR sharing, and the remaining overlays and moderation UI are deferred to Chunks 2 and 3. Custom words save as a batch with a dedicated button. No protocol requests or server, Docker, CI, or coordinator test-file changes.
- Proposed commit order for review: web theme, font checks and test IDs; room state, routing and session lifecycle; entry screens, lobby and settings. No commit or push.

## CHUNK2

- Built server-driven word voting with four cards, anonymous turnout dots, and the server’s tiebreak, tallies and word reveal.
- Added responsive drawing, submitted-watching, spectator and pens-down states. The raw 4:3 canvas uses normalized pointer input, Perfect Freehand outlines, a cached drawing layer and the shared blank gate. Added brush, eraser, six swatches, three sizes, undo, clear confirmation and submit confirmation.
- Added the sequenced, ack-driven outbox with 50 ms capture batches and replay of unacknowledged mutations on a valid same-round resume. Submitted players and spectators receive chunked baselines and ordered live frames for their declared tiles. Phone subscriptions track the viewport. Tiles can open a larger live view.
- Frozen install, pin check, typecheck, lint with the theme check, build, diff check and all 99 Vitest tests passed. One temporary Chromium smoke scenario passed with desktop and phone drawers plus a phone spectator. It covered the tied vote, live paint and replay, blank gating, undo, clear, submit cancellation, submit, enlarged view and pens down. The coordinator’s e2e directory is empty in this worktree, so the coordinator suite contributed zero runs.
- D22b failed the browser authority gate with 2 false blanks and 58 false visibles out of 2,952 comparisons. Submit still uses the frozen shared function. The D29 loopback diagnostic at 250 ms observed p50 277 ms and p95/max 286 ms across 12 dots. The representative LAN run remains pending. The measurement matrix and limits are in NOTES.md.
- The browser uses the default reveal timings to position the tie animation within the server’s reveal window. Pens down holds the accepted canvas for an 850 ms presentation beat at the judging transition. Chunk 3 still owns judging, results, game over and the remaining room UI. No protocol, server, Docker, CI or coordinator-owned test files were changed.
- Proposed commit order for review: canvas renderer, capture and outbox; word vote, drawing flow and live viewing; browser measurement notes. No commit or push.
