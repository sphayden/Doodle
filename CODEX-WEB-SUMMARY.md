# Codex web summary

## CHUNK1

- Added the Vite and React shell, History API routing, typed Socket.IO commands, an external snapshot store, and tab-scoped resume credentials with one-use binding proof and explicit takeover.
- Built landing, invite join, responsive lobby, and the host settings sheet. Added room-full, locked, missing, kicked, closed, version-mismatch, and other-tab screens. Midgame joins use the player role so the server can admit them to the next round while they watch the current one.
- Centralized the paper theme and feature flags, kept the exact Fontsource pins already in the lockfile, and added lint and build checks for theme literals and installed font families. Extended the shared test-ID contract for all phases and major actions, including screens scheduled for later chunks.
- Frozen install, pin check, typecheck, lint, build, and all 99 Vitest tests passed. A temporary Chrome smoke run passed desktop creation, settings and reload, dialog focus restoration, mobile join and watch toggle, duplicate-tab takeovers, room capacity, kicks, and server game start. The coordinator's Playwright suite is absent from this worktree, so `pnpm test:e2e` exited with zero e2e tests and discovered Vitest files instead.
- The server can advance beyond the lobby. Later phases currently show a shell placeholder. Drawing playback, D22b and D29 browser measurements, judging, results, QR sharing, and the remaining overlays and moderation UI are deferred to Chunks 2 and 3. Custom words save as a batch with a dedicated button. No protocol requests or server, Docker, CI, or coordinator test-file changes.
- Proposed commit order for review: web theme, font checks and test IDs; room state, routing and session lifecycle; entry screens, lobby and settings. No commit or push.
