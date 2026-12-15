import { TIMERS } from "@doodle/protocol";
import { useEffect, useState, useSyncExternalStore } from "react";
import { bannerState, cardHoldsToast } from "./room/connection";
import type { RoomState } from "./room/roomStore";
import { gameInProgress, roomCode, navigate } from "./route";
import { retry } from "./room/socket";
import { holdToast, useRoom } from "./room/roomStore";
import { cardHidesToast, subscribeCardHidesToast } from "./theme/layout";
import { ids } from "./testids";
import { Drawing } from "./screens/Drawing";
import { WordVote } from "./screens/WordVote";
import { Entry, ExitScreen } from "./screens/Entry";
import { Lobby } from "./screens/Lobby";
import { Judging } from "./screens/Judging";
import { GameOver, Results } from "./screens/Results";
import { HostMenu, ShareMenu } from "./components/RoomMenus";
import { useDrawingWakeLock } from "./screens/drawingWakeLock";

const phases = {
  lobby: "Lobby",
  wordVote: "Word vote",
  drawing: "Drawing",
  judging: "Judging",
  results: "Results",
  gameOver: "Game over",
};

function ConnectionBanner({ connection, lostAt }: { connection: RoomState["connection"]; lostAt: number }) {
  const [time, setTime] = useState(() => performance.now());
  useEffect(() => {
    const deadline = lostAt + TIMERS.silentReconnectMs;
    const timer = setTimeout(
      () => setTime(performance.now()),
      Math.max(0, Math.ceil(deadline - performance.now())),
    );
    return () => clearTimeout(timer);
  }, [lostAt]);
  const state = bannerState(connection, lostAt, time);
  // The toast is hidden under the card on compact short landscape; hold its timer until the card goes.
  const hidesToast = useSyncExternalStore(subscribeCardHidesToast, cardHidesToast);
  const holding = cardHoldsToast(state, hidesToast);
  useEffect(() => {
    if (!holding) return;
    holdToast(true);
    return () => holdToast(false);
  }, [holding]);
  if (!state) return null;
  return (
    <div className="connection-overlay">
      <div className="connection-banner" role="status" data-testid={ids[state]}>
        {state === "offline" ? "Connection lost" : state === "syncing" ? "Syncing…" : "Reconnecting…"}
        {state === "offline" && (
          <button data-testid={ids.retry} onClick={() => retry()}>
            Retry
          </button>
        )}
      </div>
    </div>
  );
}

export function App() {
  const { code, connection, exit, snapshot, pensDown, toast, lostAt } = useRoom((state) => state);
  useDrawingWakeLock(gameInProgress(snapshot));
  // Each phase starts at the top, even if the previous screen (e.g. the game-over gallery) was scrolled.
  const roomPhase = snapshot?.phase;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [roomPhase]);
  const phase = snapshot && phases[snapshot.phase];
  return (
    <div className="shell" data-testid={ids.app}>
      <header className="topbar">
        <a
          className="wordmark"
          href="/"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            navigate("/");
          }}
        >
          Doodle<span>.</span>
        </a>
        {snapshot && (
          <div className="actions">
            {snapshot.roundNumber > 0 && (
              <span className="label topbar-round">
                Round {snapshot.roundNumber} / {snapshot.totalRounds}
              </span>
            )}
            <span className="label" data-testid={ids.phase} aria-live="polite">
              {phase}
            </span>
            {snapshot.phase !== "lobby" && (
              <>
                <ShareMenu code={snapshot.roomCode} label={snapshot.roomCode} />
                <HostMenu room={snapshot} />
              </>
            )}
          </div>
        )}
      </header>
      <main>
        {exit ? (
          <ExitScreen exit={exit} />
        ) : !snapshot ? (
          <Entry code={code} />
        ) : (
          <>
            {lostAt !== null && <ConnectionBanner key={lostAt} connection={connection} lostAt={lostAt} />}
            {pensDown ? (
              <Drawing key={pensDown.roundId} room={pensDown} locked />
            ) : snapshot.phase === "lobby" ? (
              <Lobby room={snapshot} />
            ) : snapshot.phase === "wordVote" ? (
              <WordVote key={snapshot.roundId} room={snapshot} />
            ) : snapshot.phase === "drawing" ? (
              <Drawing key={snapshot.roundId} room={snapshot} />
            ) : snapshot.phase === "judging" ? (
              <Judging key={snapshot.roundId} room={snapshot} />
            ) : snapshot.phase === "results" ? (
              <Results key={snapshot.roundId} room={snapshot} />
            ) : (
              <GameOver key={snapshot.gameId} room={snapshot} />
            )}
            {toast && (
              <p className="toast" data-testid={ids.toast} role="status">
                {toast}
              </p>
            )}
          </>
        )}
        {code && !snapshot && !exit && connection !== "online" && connection !== "offline" && (
          <p className="loading" role="status" data-testid={ids.loading}>
            {roomCode(location.pathname) ? "Checking room…" : "Connecting…"}
          </p>
        )}
      </main>
    </div>
  );
}
