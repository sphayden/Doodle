import { BRUSH_SIZES, hasVisibleMark, PALETTE, TIMERS } from "@doodle/protocol";
import type { RoomSnapshot, Stroke } from "@doodle/protocol";
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { Surface } from "../canvas/Surface";
import { useCapture } from "../canvas/capture";
import { Dialog } from "../components/Dialog";
import { getRoom, useRoom } from "../room/roomStore";
import { drawingOutbox as outbox } from "../room/outbox";
import { errorText, send } from "../room/socket";
import { screenFor } from "../screen";
import { ids } from "../testids";
import { LiveGrid } from "./LiveGrid";
import { RoundClock, useServerTime } from "./RoundClock";
import { WordReveal } from "./WordVote";

/** Letters in the word's longest run, so a narrow HUD can size the word to fit without breaking it. */
function longestWord(word: string) {
  return Math.max(1, ...word.split(/\s+/).map((part) => part.length));
}

const sizeNames = ["Small", "Medium", "Large"];

function Icon({ path }: { path: string }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={path} />
    </svg>
  );
}

const Editor = memo(function Editor({ roundId, cutoff }: { roundId: string; cutoff: number }) {
  const [tool, setTool] = useState<Stroke["tool"]>("pen");
  const [color, setColor] = useState<Stroke["color"]>(PALETTE[0].id);
  const [size, setSize] = useState<Stroke["size"]>(1);
  const [dialog, setDialog] = useState<"submit" | "clear" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const online = useRoom((state) => state.connection === "online");
  const brush = useMemo(() => ({ tool, color, size }), [tool, color, size]);
  const capture = useCapture(brush, !dialog && !pending, cutoff);
  const strokes = useSyncExternalStore(outbox.preview.subscribe, outbox.preview.getStrokes);
  const visible = useMemo(() => hasVisibleMark(strokes), [strokes]);

  function open(action: "submit" | "clear") {
    capture.finish();
    setError("");
    setDialog(action);
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        dialog ||
        pending ||
        event.altKey ||
        event.repeat ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input, textarea, select, [contenteditable], dialog"))
      )
        return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key !== "z") return;
      if (key === "b") setTool("pen");
      else if (key === "e") setTool("eraser");
      else if (key === "z" && outbox.preview.strokes.length) {
        capture.finish();
        outbox.push({ kind: "undo" });
      } else if (key === "1" || key === "2" || key === "3") setSize(Number(key) - 1);
      else if (
        key === "enter" &&
        online &&
        visible &&
        !(event.target instanceof HTMLElement && event.target.closest("button, a"))
      ) {
        capture.finish();
        setError("");
        setDialog("submit");
      } else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [capture, dialog, online, pending, visible]);

  async function submit() {
    setPending(true);
    setError("");
    const ready = await outbox.flush();
    if (getRoom().snapshot?.roundId !== roundId || !outbox.canDraw()) {
      setPending(false);
      return;
    }
    const ack = ready
      ? await send("drawing:submit", { roundId, throughSeq: outbox.accepted.cursor })
      : ({ ok: false, code: "NETWORK" } as const);
    if (!ack.ok) {
      setError(ack.code === "EMPTY_DRAWING" ? "Add a visible mark to submit." : errorText(ack.code));
      setPending(false);
    }
  }

  return (
    <div className="drawing-editor">
      <div className="drawing-board">
        <Surface
          store={outbox.preview}
          active={capture.active}
          data-testid={ids.canvas}
          aria-label="Drawing canvas"
          onPointerDown={capture.onPointerDown}
          onPointerMove={capture.onPointerMove}
          onPointerUp={capture.onPointerUp}
          onPointerCancel={capture.onPointerCancel}
          onLostPointerCapture={capture.onLostPointerCapture}
        />
      </div>
      <div className="drawing-tools dock" data-testid={ids.tools}>
        <div className="dock-group dock-tools" aria-label="Drawing tools" role="group">
          <button
            className="dock-icon"
            data-testid={ids.brush}
            aria-label="Brush"
            title="Brush (B)"
            aria-pressed={tool === "pen"}
            onClick={() => setTool("pen")}
          >
            <Icon path="M4 20c2.5 0 4-1.5 4-3.5S6.5 13 5 14.5 4 18 4 20Zm4-4L19 5l1 1L9 17" />
          </button>
          <button
            className="dock-icon"
            data-testid={ids.eraser}
            aria-label="Eraser"
            title="Eraser (E)"
            aria-pressed={tool === "eraser"}
            onClick={() => setTool("eraser")}
          >
            <Icon path="M9 20h11M4.5 15.5l9-9a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L10 20H8.9l-4.4-4.5Zm4-4L15 18" />
          </button>
        </div>
        <div className="dock-group dock-sizes" aria-label="Brush size" role="group">
          {BRUSH_SIZES.map((diameter, index) => (
            <button
              key={diameter}
              className="dock-icon dock-size"
              data-testid={ids.size}
              data-size={index}
              aria-label={sizeNames[index]}
              title={`${sizeNames[index]} (${index + 1})`}
              aria-pressed={size === index}
              onClick={() => setSize(index)}
            />
          ))}
        </div>
        <div className="dock-group swatches" aria-label="Brush color" role="group">
          {PALETTE.map((swatch) => (
            <button
              key={swatch.id}
              className="swatch"
              data-testid={ids.swatch}
              data-color={swatch.id}
              aria-label={swatch.name}
              title={swatch.name}
              aria-pressed={tool === "pen" && color === swatch.id}
              onClick={() => {
                setColor(swatch.id);
                setTool("pen");
              }}
            />
          ))}
        </div>
        <div className="dock-group dock-history" aria-label="History" role="group">
          <button
            className="dock-icon"
            data-testid={ids.undo}
            aria-label="Undo"
            title="Undo (Z)"
            disabled={!strokes.length}
            onClick={() => {
              capture.finish();
              outbox.push({ kind: "undo" });
            }}
          >
            <Icon path="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-4" />
          </button>
          <button
            className="dock-icon dock-clear"
            data-testid={ids.clear}
            aria-label="Clear"
            title="Clear"
            disabled={!strokes.length}
            onClick={() => open("clear")}
          >
            <Icon path="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />
          </button>
        </div>
        <button
          className="primary dock-submit"
          data-testid={ids.submit}
          disabled={!visible || !online || pending}
          onClick={() => open("submit")}
        >
          Submit
        </button>
      </div>
      {dialog === "clear" && (
        <Dialog
          id={ids.clearConfirm}
          title="Clear drawing?"
          closeId={ids.cancel}
          onClose={() => setDialog(null)}
        >
          <p>Clearing removes all strokes and can’t be undone.</p>
          <button
            className="primary"
            data-testid={ids.confirm}
            onClick={() => {
              outbox.push({ kind: "clear" });
              setDialog(null);
            }}
          >
            Clear drawing
          </button>
        </Dialog>
      )}
      {dialog === "submit" && (
        <Dialog
          id={ids.submitDialog}
          title="Submit and watch?"
          closeId={ids.cancel}
          closeLabel="Keep drawing"
          closeDisabled={pending}
          onClose={() => {
            if (!pending) setDialog(null);
          }}
        >
          <p>Submitting locks your drawing and opens the live gallery.</p>
          {error && (
            <p className="error" role="alert" data-testid={ids.error}>
              {error}
            </p>
          )}
          <button
            className="primary"
            data-testid={ids.submitConfirm}
            disabled={pending || !online || !visible}
            onClick={() => void submit()}
          >
            {pending ? "Submitting…" : "Submit"}
          </button>
        </Dialog>
      )}
    </div>
  );
});

export function Drawing({ room, locked = false }: { room: RoomSnapshot; locked?: boolean }) {
  const time = useServerTime();
  const { view, roundId, startsAt, deadlineAt } = room;
  if (view.phase !== "drawing" || !roundId || startsAt === null || deadlineAt === null) return null;
  const screen = locked ? "timesUp" : screenFor(room, time);
  if (screen === "reveal") return <WordReveal result={view.wordResult} remaining={startsAt - time} />;
  const end = Math.min(deadlineAt, view.endCheck?.endsAt ?? Infinity);
  const stateId =
    screen === "timesUp"
      ? ids.timesUp
      : screen === "submitted"
        ? ids.submitted
        : screen === "watcher"
          ? ids.watcher
          : undefined;
  const nextRole = room.roster.find((member) => member.memberId === room.you.memberId)?.nextRole;
  const away = room.roster.filter(
    (member) =>
      view.endCheck?.waitingFor.includes(member.memberId) &&
      !member.connected &&
      time - (member.awaySince ?? time) >= TIMERS.silentReconnectMs,
  );
  return (
    <section className="round-screen stage" data-editing={screen === "drawing"} data-testid={ids.drawing}>
      <div className="stage-frame" data-testid={stateId}>
        <header className="stage-hud">
          <div className="hud-word">
            <p className="label">{room.you.inRound ? "Draw this" : "This round’s word"}</p>
            <h1
              data-testid={ids.chosen}
              data-long={view.word.length > 14 || undefined}
              style={{ "--word-chars": longestWord(view.word) } as CSSProperties}
            >
              {view.word}
            </h1>
          </div>
          <div className="hud-turnout">
            <div className="turnout" data-many={view.participantCount > 8 || undefined}>
              <span className="label">
                {view.submittedCount} of {view.participantCount} done
              </span>
              <span className="dots" aria-hidden="true">
                {room.roster
                  .filter((member) => member.inRound)
                  .map((member) => (
                    <i key={member.memberId} data-filled={member.submitted} title={member.nickname} />
                  ))}
              </span>
            </div>
            {screen === "drawing" && (
              <p className="blind-note" data-testid={ids.blindPanel}>
                Others’ drawings unlock when you submit.
              </p>
            )}
          </div>
          <RoundClock drawing time={locked ? end : time} end={end} duration={Math.max(1, end - startsAt)} />
        </header>
        {screen === "timesUp" ? (
          <div className="stack">
            {room.you.inRound && (
              <div className="drawing-frozen panel">
                <Surface store={outbox.accepted} aria-label="Your locked drawing" data-testid={ids.canvas} />
              </div>
            )}
            <p className="panel round-notice" role="status">
              Pens down. Judging starts next.
            </p>
          </div>
        ) : screen === "drawing" ? (
          <Editor key={roundId} roundId={roundId} cutoff={end} />
        ) : (
          room.you.canSeeLive && (
            <div className="watch-layout" data-preview={screen === "submitted" || undefined}>
              {screen === "submitted" ? (
                <div className="submitted-preview panel">
                  <Surface
                    store={outbox.accepted}
                    aria-label="Your submitted drawing"
                    data-testid={ids.canvas}
                  />
                  <span className="label">Submitted</span>
                </div>
              ) : (
                <div className="actions">
                  <p>{room.you.role === "watcher" ? "You’re watching." : "You can draw next round."}</p>
                  {room.you.role === "watcher" &&
                    (nextRole === "player" ? (
                      <p>You’ll draw next round.</p>
                    ) : (
                      <p>You can switch to drawing after the round.</p>
                    ))}
                </div>
              )}
              {view.endCheck?.kind === "grace" && (
                <p role="status" data-testid={ids.grace}>
                  Everyone’s done. {Math.max(0, Math.ceil((end - time) / 1000))} seconds left.
                </p>
              )}
              {away.length > 0 && (
                <p role="status" data-testid={ids.waiting}>
                  Waiting for {away.map((member) => member.nickname).join(", ")} ·{" "}
                  {Math.max(0, Math.ceil((end - time) / 1000))} seconds
                </p>
              )}
              <LiveGrid room={room} time={time} />
            </div>
          )
        )}
      </div>
    </section>
  );
}
