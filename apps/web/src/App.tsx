import { roomCode, navigate } from "./route";
import { leaveRoom, retry } from "./room/socket";
import { useRoom } from "./room/roomStore";
import { ids } from "./testids";
import { Drawing } from "./screens/Drawing";
import { WordVote } from "./screens/WordVote";
import { Entry, ExitScreen } from "./screens/Entry";
import { copyInvite, Lobby } from "./screens/Lobby";

const phases = {
  lobby: "Lobby",
  wordVote: "Word vote",
  drawing: "Drawing",
  judging: "Judging",
  results: "Results",
  gameOver: "Game over",
};

export function App() {
  const { code, connection, exit, snapshot, pensDown, toast } = useRoom((state) => state);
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
              <span className="label">
                Round {snapshot.roundNumber} / {snapshot.totalRounds}
              </span>
            )}
            <span className="label" data-testid={ids.phase} aria-live="polite">
              {phase}
            </span>
            <button
              className="code-button"
              aria-label={`Copy invite for ${snapshot.roomCode}`}
              onClick={() => void copyInvite(snapshot.roomCode)}
            >
              {snapshot.roomCode}
            </button>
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
            {connection !== "online" && (
              <div
                className="connection-banner"
                role="status"
                data-testid={
                  connection === "offline"
                    ? ids.offline
                    : connection === "syncing"
                      ? ids.syncing
                      : ids.reconnecting
                }
              >
                {connection === "offline"
                  ? "Connection lost"
                  : connection === "syncing"
                    ? "Syncing…"
                    : "Reconnecting…"}
                {connection === "offline" && (
                  <button data-testid={ids.retry} onClick={() => retry()}>
                    Retry
                  </button>
                )}
              </div>
            )}
            {pensDown ? (
              <Drawing key={pensDown.roundId} room={pensDown} locked />
            ) : snapshot.phase === "lobby" ? (
              <Lobby room={snapshot} />
            ) : snapshot.phase === "wordVote" ? (
              <WordVote key={snapshot.roundId} room={snapshot} />
            ) : snapshot.phase === "drawing" ? (
              <Drawing key={snapshot.roundId} room={snapshot} />
            ) : (
              <section className="panel exit">
                <h1>{phase}</h1>
                <p>
                  Round {snapshot.roundNumber} of {snapshot.totalRounds}
                </p>
                <button data-testid={ids.leave} onClick={() => void leaveRoom()}>
                  Leave room
                </button>
              </section>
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
