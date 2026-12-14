import { useState } from "react";
import type { RoomSnapshot } from "@doodle/protocol";
import { inviteUrl } from "../route";
import { updateRoom, useRoom } from "../room/roomStore";
import { errorText, roomAction } from "../room/socket";
import { ids } from "../testids";
import { Dialog } from "./Dialog";
import { InviteQr } from "./InviteQr";

export async function copyInvite(code: string) {
  try {
    await navigator.clipboard.writeText(inviteUrl(location.origin, code));
    updateRoom({ toast: "Link copied." });
    return true;
  } catch {
    updateRoom({ toast: "Couldn’t copy the link. Select the invite link to copy it manually." });
    return false;
  }
}

export function ShareMenu({ code, label = "Share" }: { code: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const url = inviteUrl(location.origin, code);
  return (
    <>
      <button
        className="code-button"
        data-testid={ids.share}
        onClick={() => {
          setStatus("");
          setOpen(true);
        }}
      >
        {label}
      </button>
      {open && (
        <Dialog
          id={ids.shareMenu}
          title="Invite to Doodle"
          closeId={ids.cancel}
          onClose={() => setOpen(false)}
        >
          <input
            className="invite-url"
            aria-label="Invite link"
            readOnly
            value={url}
            onFocus={(event) => event.target.select()}
          />
          <div className="actions">
            <button
              data-testid={ids.copy}
              onClick={async () => {
                setStatus(
                  (await copyInvite(code)) ? "Link copied." : "Select the invite link to copy it manually.",
                );
              }}
            >
              Copy link
            </button>
            {typeof navigator.share === "function" && (
              <button
                data-testid={ids.nativeShare}
                onClick={() => {
                  void navigator.share({ title: "Join my Doodle room", url }).catch((reason: unknown) => {
                    if (!(reason instanceof DOMException && reason.name === "AbortError"))
                      setStatus("Couldn’t open sharing. Use Copy link instead.");
                  });
                }}
              >
                Share…
              </button>
            )}
          </div>
          {status && <p role="status">{status}</p>}
          <InviteQr origin={location.origin} code={code} />
        </Dialog>
      )}
    </>
  );
}

export function HostMenu({ room, memberId }: { room: RoomSnapshot; memberId?: string }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState("");
  const disabled = useRoom((state) => state.connection !== "online" || !!state.pending);
  const seats = memberId
    ? room.roster.filter((seat) => seat.memberId === memberId && seat.memberId !== room.you.memberId)
    : room.roster;
  // The ✓ count is drawing turnout, so it only shows while drawings are coming in or being judged.
  const draws =
    room.view.phase === "drawing" || room.view.phase === "judging"
      ? room.roster.filter((seat) => seat.inRound)
      : [];
  const done = draws.filter((seat) => seat.submitted).length;
  const target = seats.find((seat) => seat.memberId === confirm);
  if (!seats.length || (memberId && !room.you.isHost)) return null;

  async function act(event: "room:host" | "room:move" | "room:kick", id: string) {
    const ack = await roomAction(event, { memberId: id });
    if (ack.ok) {
      setConfirm(null);
      setOpen(false);
    } else setError(errorText(ack.code));
  }

  return (
    <>
      <button
        data-testid={ids.hostMenu}
        aria-label={
          memberId
            ? `Manage ${seats[0]?.nickname}`
            : draws.length
              ? `Players, ${done} of ${draws.length} done`
              : "Players"
        }
        onClick={() => {
          setError("");
          setConfirm(null);
          setOpen(true);
        }}
      >
        {memberId ? (
          "⋯"
        ) : (
          <>
            <span className={draws.length ? "players-wide" : undefined}>Players</span>
            {draws.length > 0 && (
              <span className="players-compact">
                {done}/{draws.length} ✓
              </span>
            )}
          </>
        )}
      </button>
      {open && (
        <Dialog
          id={target ? ids.kickDialog : ids.roomMenu}
          title={target ? `Remove ${target.nickname}?` : memberId ? seats[0]!.nickname : "Players"}
          closeId={ids.cancel}
          sheet={!memberId}
          onClose={() => (target ? setConfirm(null) : setOpen(false))}
        >
          {target ? (
            <button
              className="primary"
              data-testid={ids.kickConfirm}
              disabled={disabled}
              onClick={() => void act("room:kick", target.memberId)}
            >
              Remove player
            </button>
          ) : (
            seats.map((seat) => (
              <div className="stack player-actions" key={seat.memberId}>
                {!memberId && (
                  <strong>
                    {seat.nickname}
                    {seat.memberId === room.you.memberId ? " (you)" : ""}
                  </strong>
                )}
                {room.you.isHost && seat.memberId !== room.you.memberId && (
                  <div className="actions">
                    <button
                      data-testid={ids.makeHost}
                      disabled={disabled || !seat.connected}
                      onClick={() => void act("room:host", seat.memberId)}
                    >
                      Make host
                    </button>
                    <button
                      data-testid={ids.move}
                      disabled={disabled || (seat.nextRole ?? seat.role) === "watcher"}
                      onClick={() => void act("room:move", seat.memberId)}
                    >
                      Move to watching
                    </button>
                    <button
                      data-testid={ids.kick}
                      disabled={disabled}
                      onClick={() => setConfirm(seat.memberId)}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
          {error && (
            <p role="alert" data-testid={ids.error}>
              {error}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

export function HideActions({
  room,
  roundId,
  target,
  local,
  onLocal,
}: {
  room: RoomSnapshot;
  roundId: string;
  target: string;
  local: boolean;
  onLocal: () => void;
}) {
  const disabled = useRoom((state) => state.connection !== "online" || !!state.pending);
  return (
    <div className="actions">
      <button data-testid={ids.localHide} onClick={onLocal}>
        {local ? "Show on my screen" : "Hide on my screen"}
      </button>
      {room.you.isHost && (
        <button
          data-testid={ids.hide}
          disabled={disabled}
          onClick={async () => {
            const ack = await roomAction("room:hide", { roundId, target });
            if (!ack.ok) updateRoom({ toast: errorText(ack.code) });
          }}
        >
          Hide for everyone
        </button>
      )}
    </div>
  );
}
