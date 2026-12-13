import { BRUSH_SIZES, hasVisibleMark, PALETTE, TIMERS } from "@doodle/protocol";
import type { RoomSnapshot, Stroke } from "@doodle/protocol";
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Surface } from "../canvas/Surface";
import { useCapture } from "../canvas/capture";
import { Dialog } from "../components/Dialog";
import { getRoom, useRoom } from "../room/roomStore";
import { drawingOutbox as outbox } from "../room/outbox";
import { errorText, send } from "../room/socket";
import { useDrawingWakeLock } from "./drawingWakeLock";
import { screenFor } from "../screen";
import { ids } from "../testids";
import { LiveGrid } from "./LiveGrid";
import { RoundClock, useServerTime } from "./RoundClock";
import { WordReveal } from "./WordVote";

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
  useSyncExternalStore(outbox.preview.subscribe, outbox.preview.getSnapshot);
  const strokes = outbox.preview.strokes;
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
      <div className="drawing-board panel">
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
      <div className="drawing-tools stack" data-testid={ids.tools}>
        <div className="segments" aria-label="Drawing tools" role="group">
          <button data-testid={ids.brush} aria-pressed={tool === "pen"} onClick={() => setTool("pen")}>
            Brush
          </button>
          <button data-testid={ids.eraser} aria-pressed={tool === "eraser"} onClick={() => setTool("eraser")}>
            Eraser
          </button>
        </div>
        <div className="segments" aria-label="Brush size" role="group">
          {BRUSH_SIZES.map((diameter, index) => (
            <button
              key={diameter}
              data-testid={ids.size}
              aria-pressed={size === index}
              onClick={() => setSize(index)}
            >
              {["Small", "Medium", "Large"][index]}
            </button>
          ))}
        </div>
        <div className="swatches" aria-label="Brush color" role="group">
          {PALETTE.map((swatch) => (
            <button
              key={swatch.id}
              className="swatch"
              data-testid={ids.swatch}
              data-color={swatch.id}
              aria-label={swatch.name}
              aria-pressed={tool === "pen" && color === swatch.id}
              onClick={() => {
                setColor(swatch.id);
                setTool("pen");
              }}
            />
          ))}
        </div>
        <div className="segments">
          <button
            data-testid={ids.undo}
            disabled={!strokes.length}
            onClick={() => {
              capture.finish();
              outbox.push({ kind: "undo" });
            }}
          >
            Undo
          </button>
          <button data-testid={ids.clear} disabled={!strokes.length} onClick={() => open("clear")}>
            Clear
          </button>
        </div>
        <button
          className="primary"
          data-testid={ids.submit}
          disabled={!visible || !online || pending}
          onClick={() => open("submit")}
        >
          Submit drawing
        </button>
        <p className="blind-note panel" data-testid={ids.blindPanel}>
          You’ll see everyone else’s drawings after you submit.
        </p>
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
  useDrawingWakeLock(!locked && room.you.inRound && !room.you.submitted);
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
    <section className="round-screen stack" data-editing={screen === "drawing"} data-testid={ids.drawing}>
      <div className="stack" data-testid={stateId}>
        <header className="round-heading">
          <div>
            <p className="label">Draw this</p>
            <h1 data-testid={ids.chosen}>{view.word}</h1>
          </div>
          <RoundClock drawing time={locked ? end : time} end={end} duration={Math.max(1, end - startsAt)} />
        </header>
        <div className="turnout">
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
            <>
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
            </>
          )
        )}
      </div>
    </section>
  );
}
