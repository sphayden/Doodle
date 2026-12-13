import { useState } from "react";
import { MIN_PLAYERS, ROOM_CAP, WORD_OPTION_COUNT } from "@doodle/protocol";
import type { RoomSnapshot, StartPreview } from "@doodle/protocol";
import { Dialog } from "../components/Dialog";
import { updateRoom, useRoom } from "../room/roomStore";
import { errorText, leaveRoom, roomAction } from "../room/socket";
import { inviteUrl } from "../route";
import { ids } from "../testids";
import { Settings } from "./Settings";

const modeName = { players: "Players vote", ai: "AI judge", unscored: "Unscored" };
export async function copyInvite(code: string) {
  try {
    await navigator.clipboard.writeText(inviteUrl(location.origin, code));
    updateRoom({ toast: "Link copied." });
  } catch {
    updateRoom({ toast: "Couldn’t copy the link. Select it to copy it manually." });
  }
}

export function Lobby({ room }: { room: RoomSnapshot }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirm, setConfirm] = useState<StartPreview | null>(null);
  const [error, setError] = useState("");
  const { connection, pending } = useRoom((state) => state);
  const preview = room.startPreview;
  const host = room.roster.find((seat) => seat.memberId === room.hostId);
  const watching = room.you.role === "watcher";
  const disabled = connection !== "online" || !!pending;
  const missingPlayers = Math.max(0, MIN_PLAYERS - (preview?.connectedPlayers ?? 0));
  const smallPool = !!preview && preview.wordCount < room.settings.rounds + WORD_OPTION_COUNT - 1;
  const url = inviteUrl(location.origin, room.roomCode);

  async function start(plan: StartPreview, confirmUnscored = false) {
    setError("");
    const ack = await roomAction("game:start", { revision: plan.revision, confirmUnscored });
    if (ack.ok) setConfirm(null);
    else {
      setConfirm(null);
      setError(ack.code === "STALE_ROUND" ? errorText("CONFIRM_REQUIRED") : errorText(ack.code));
    }
  }

  async function changeRole() {
    setError("");
    const ack = await roomAction("room:role", { role: watching ? "player" : "watcher" });
    if (!ack.ok) setError(errorText(ack.code));
  }

  return (
    <section className="lobby" data-testid={ids.lobbyScreen}>
      <div className="lobby-main">
        <p className="label">Room code</p>
        <h1 className="room-code">{room.roomCode}</h1>
        <div className="invite">
          <input
            aria-label="Invite link"
            className="invite-url"
            readOnly
            value={url}
            onFocus={(event) => event.target.select()}
          />
          <button data-testid={ids.copy} onClick={() => void copyInvite(room.roomCode)}>
            Copy link
          </button>
          {typeof navigator.share === "function" && (
            <button
              data-testid={ids.share}
              onClick={() => {
                void navigator.share({ title: "Join my Doodle room", url }).catch((reason: unknown) => {
                  if (!(reason instanceof DOMException && reason.name === "AbortError"))
                    void copyInvite(room.roomCode);
                });
              }}
            >
              Share
            </button>
          )}
        </div>
        <h2 className="label roster-title">
          Players · {room.roster.length} of {ROOM_CAP}
        </h2>
        <ul
          className="panel roster"
          data-testid={ids.roster}
          data-columns={room.roster.length > 8 ? "two" : "one"}
        >
          {room.roster.map((seat) => (
            <li data-testid={ids.seat} key={seat.memberId}>
              <span className="avatar" aria-hidden="true">
                {Array.from(seat.nickname)[0]?.toUpperCase()}
              </span>
              <span className="seat-name">{seat.nickname}</span>
              {seat.memberId === room.you.memberId && (
                <span className="seat-status" data-testid={ids.you}>
                  you
                </span>
              )}
              {seat.awaySince !== undefined && (
                <span className="seat-status" data-testid={ids.away}>
                  Away
                </span>
              )}
              {seat.role === "watcher" && (
                <span className="seat-status" data-testid={ids.watching}>
                  Watching
                </span>
              )}
              {seat.memberId === room.hostId && (
                <span className="tag" data-testid={ids.host}>
                  Host
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <aside className="lobby-side stack">
        <div className="panel stack settings-summary">
          <h2>{room.you.isHost ? "Host settings" : "Room settings"}</h2>
          <p>
            {room.settings.rounds} {room.settings.rounds === 1 ? "round" : "rounds"} ·{" "}
            {room.settings.drawTimeSec}s · {modeName[preview?.mode ?? room.settings.judgeMode]}
            {room.settings.relaxedTimers && " · Relaxed"}
            {room.settings.locked && " · Locked"}
          </p>
          {room.settings.judgeMode === "ai" && room.judgeHealth === "down" && (
            <p>
              AI judge unavailable.{" "}
              {room.settings.aiFallback === "players_vote"
                ? "Players vote if possible."
                : "Rounds will be unscored."}
            </p>
          )}
          {room.you.isHost && (
            <button data-testid={ids.settings} onClick={() => setSettingsOpen(true)}>
              Edit settings
            </button>
          )}
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            data-testid={ids.watch}
            checked={watching}
            disabled={disabled}
            onChange={() => void changeRole()}
          />
          I’ll watch
        </label>
        {watching && <p data-testid={ids.watcher}>You’re watching. Uncheck “I’ll watch” to draw.</p>}
        <div className="lobby-start stack">
          {room.you.isHost ? (
            <>
              {missingPlayers > 0 && (
                <p>
                  Need {missingPlayers} more {missingPlayers === 1 ? "player" : "players"}.
                </p>
              )}
              {smallPool && <p className="error">{errorText("WORD_POOL_TOO_SMALL")}</p>}
              <button
                className="primary"
                data-testid={ids.start}
                disabled={disabled || !preview || !!missingPlayers || smallPool}
                onClick={() => {
                  if (!preview) return;
                  if (preview.mode === "unscored") setConfirm(preview);
                  else void start(preview);
                }}
              >
                Start game
              </button>
            </>
          ) : (
            <p>Waiting for {host?.nickname ?? "the host"} to start…</p>
          )}
          {error && (
            <p role="alert" className="error" data-testid={ids.error}>
              {error}
            </p>
          )}
          <button data-testid={ids.leave} disabled={!!pending} onClick={() => void leaveRoom()}>
            Leave room
          </button>
        </div>
      </aside>
      {settingsOpen && room.you.isHost && (
        <Settings room={room} disabled={disabled} close={() => setSettingsOpen(false)} />
      )}
      {confirm && (
        <Dialog
          id={ids.unscoredConfirm}
          title="Start an unscored casual game?"
          closeId={ids.cancel}
          onClose={() => setConfirm(null)}
        >
          <p>There are too few voters for player judging or the AI judge is unavailable.</p>
          <button
            className="primary"
            data-testid={ids.confirm}
            disabled={disabled || preview?.revision !== confirm.revision}
            onClick={() => void start(confirm, true)}
          >
            Start unscored game
          </button>
          {preview?.revision !== confirm.revision && (
            <p>The room changed. Close this dialog and check the settings.</p>
          )}
        </Dialog>
      )}
    </section>
  );
}
