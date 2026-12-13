import { TIMERS } from "@doodle/protocol";
import type { RoomSnapshot } from "@doodle/protocol";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { liveCanvas } from "../canvas/canvasStore";
import { Surface } from "../canvas/Surface";
import { HideActions } from "../components/RoomMenus";
import { Dialog } from "../components/Dialog";
import { getRoom, useRoom } from "../room/roomStore";
import { send } from "../room/socket";
import { ids } from "../testids";
import { layoutMedia } from "../theme/layout";

function Tile({
  room,
  member,
  hidden,
  away,
}: {
  room: RoomSnapshot;
  member: RoomSnapshot["roster"][number];
  hidden: boolean;
  away: boolean;
}) {
  const store = liveCanvas(member.memberId);
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [open, setOpen] = useState(false);
  const concealed = hidden || store.hidden;
  const status = concealed
    ? ["Hidden by host", ids.liveHidden]
    : store.pending
      ? ["Loading drawing…", ids.liveWaiting]
      : member.submitted && !store.strokes.length
        ? ["No drawing", ids.liveEmpty]
        : away
          ? ["Away", ids.liveAway]
          : member.submitted
            ? ["Done", ids.liveDone]
            : ["Drawing", undefined];
  return (
    <article className="live-tile panel" data-testid={ids.live} data-canvas-id={member.memberId}>
      <button
        className="live-open"
        aria-label={`Enlarge ${member.nickname}’s drawing`}
        data-testid={ids.liveEnlarge}
        disabled={concealed || store.locallyHidden || store.pending}
        onClick={() => setOpen(true)}
      >
        {concealed ? (
          <span>Hidden by host</span>
        ) : store.locallyHidden ? (
          <span>Hidden on your screen</span>
        ) : (
          <Surface store={store} aria-label={`${member.nickname}’s drawing`} />
        )}
      </button>
      <div className="live-caption">
        <strong>{member.nickname}</strong>
        <span className="label" data-testid={status[1]}>
          {status[0]}
        </span>
      </div>
      {!open && !concealed && room.roundId && (
        <div className="live-moderation">
          <HideActions
            room={room}
            roundId={room.roundId}
            target={member.memberId}
            local={store.locallyHidden}
            onLocal={() => {
              store.toggleLocalHide();
              setOpen(false);
            }}
          />
        </div>
      )}
      {open && !concealed && !store.locallyHidden && (
        <Dialog
          id={ids.liveDialog}
          title={member.nickname}
          closeId={ids.cancel}
          onClose={() => setOpen(false)}
        >
          <Surface store={store} aria-label={`${member.nickname}’s drawing`} />
          {room.roundId && (
            <div className="live-moderation">
              <HideActions
                room={room}
                roundId={room.roundId}
                target={member.memberId}
                local={false}
                onLocal={() => {
                  store.toggleLocalHide();
                  setOpen(false);
                }}
              />
            </div>
          )}
        </Dialog>
      )}
    </article>
  );
}

export function LiveGrid({ room, time }: { room: RoomSnapshot; time: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const connection = useRoom((state) => state.connection);
  const { roundId, view } = room;
  const members = room.roster.filter((member) => member.inRound && member.memberId !== room.you.memberId);
  const memberKey = JSON.stringify(members.map((member) => member.memberId));
  useEffect(() => {
    if (!roundId || connection !== "online") return;
    const nodes = Array.from(ref.current!.querySelectorAll<HTMLElement>("[data-canvas-id]"));
    const media = layoutMedia();
    const visible = new Set<HTMLElement>();
    let previous = new Set<string>();
    let timer: ReturnType<typeof setTimeout>;
    function publish() {
      const { snapshot, connection } = getRoom();
      if (
        connection !== "online" ||
        snapshot?.phase !== "drawing" ||
        snapshot.roundId !== roundId ||
        !snapshot.you.canSeeLive
      )
        return;
      const canvasIds = nodes
        .filter((node) => !media.matches || visible.has(node))
        .map((node) => node.dataset.canvasId!);
      if (canvasIds.length === previous.size && canvasIds.every((id) => previous.has(id))) return;
      const next = new Set(canvasIds);
      for (const id of previous) if (!next.has(id)) liveCanvas(id).invalidate();
      previous = next;
      void send("canvas:view", { roundId: roundId!, canvasIds });
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(publish, 60);
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const node = entry.target as HTMLElement;
        if (entry.isIntersecting) visible.add(node);
        else visible.delete(node);
      }
      schedule();
    });
    nodes.forEach((node) => observer.observe(node));
    media.addEventListener("change", schedule);
    publish();
    return () => {
      observer.disconnect();
      media.removeEventListener("change", schedule);
      clearTimeout(timer);
    };
  }, [connection, roundId, memberKey]);

  if (view.phase !== "drawing") return null;
  return (
    <div className="live-grid" ref={ref} data-testid={ids.liveGrid}>
      {members.map((member) => (
        <Tile
          key={member.memberId}
          room={room}
          member={member}
          hidden={view.hidden.includes(member.memberId)}
          away={!member.connected && time - (member.awaySince ?? time) >= TIMERS.silentReconnectMs}
        />
      ))}
      {!members.length && <p data-testid={ids.liveEmpty}>No other drawings yet.</p>}
    </div>
  );
}
