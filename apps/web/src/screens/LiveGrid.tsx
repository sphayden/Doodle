import { TIMERS } from "@doodle/protocol";
import type { RoomSnapshot } from "@doodle/protocol";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { liveCanvas } from "../canvas/canvasStore";
import { Surface } from "../canvas/Surface";
import { HideActions } from "../components/RoomMenus";
import { GalleryNavigation } from "../components/Gallery";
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
  onOpen,
}: {
  room: RoomSnapshot;
  member: RoomSnapshot["roster"][number];
  hidden: boolean;
  away: boolean;
  onOpen: () => void;
}) {
  const store = liveCanvas(member.memberId);
  useSyncExternalStore(store.subscribe, store.getSnapshot);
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
        onClick={onOpen}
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
      {!concealed && room.roundId && (
        <div className="live-moderation">
          <HideActions
            room={room}
            roundId={room.roundId}
            target={member.memberId}
            local={store.locallyHidden}
            onLocal={() => store.toggleLocalHide()}
          />
        </div>
      )}
    </article>
  );
}

function LiveDialog({
  room,
  member,
  close,
  adjacent,
}: {
  room: RoomSnapshot;
  member: RoomSnapshot["roster"][number];
  close: () => void;
  adjacent: () => { previous?: () => void; next?: () => void };
}) {
  const store = liveCanvas(member.memberId);
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { previous, next } = adjacent();
  return (
    <Dialog
      id={ids.liveDialog}
      title={member.nickname}
      closeId={ids.cancel}
      onClose={close}
      previous={previous}
      next={next}
    >
      {store.hidden || store.locallyHidden ? (
        <p>{store.hidden ? "Hidden by host" : "Hidden on your screen"}</p>
      ) : (
        <Surface store={store} aria-label={`${member.nickname}’s drawing`} />
      )}
      <GalleryNavigation previous={previous} next={next} />
      {room.roundId && !store.hidden && (
        <HideActions
          room={room}
          roundId={room.roundId}
          target={member.memberId}
          local={store.locallyHidden}
          onLocal={() => {
            store.toggleLocalHide();
            close();
          }}
        />
      )}
    </Dialog>
  );
}

export function LiveGrid({ room, time }: { room: RoomSnapshot; time: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<string>();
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
  const selected = members.find(({ memberId }) => memberId === opened);
  const columns =
    room.you.role === "watcher"
      ? 6
      : members.length <= 3
        ? Math.max(1, members.length)
        : members.length <= 8
          ? 4
          : 5;
  const adjacent = () => {
    const step = (direction: number) => {
      for (
        let i = members.findIndex(({ memberId }) => memberId === opened) + direction;
        i >= 0 && i < members.length;
        i += direction
      ) {
        const id = members[i]!.memberId;
        const store = liveCanvas(id);
        if (!view.hidden.includes(id) && !store.pending && !store.hidden && !store.locallyHidden)
          return () => setOpened(id);
      }
    };
    return { previous: step(-1), next: step(1) };
  };
  return (
    <div className="live-grid" ref={ref} data-testid={ids.liveGrid} data-columns={columns}>
      {members.map((member) => (
        <Tile
          key={member.memberId}
          room={room}
          member={member}
          hidden={view.hidden.includes(member.memberId)}
          onOpen={() => setOpened(member.memberId)}
          away={!member.connected && time - (member.awaySince ?? time) >= TIMERS.silentReconnectMs}
        />
      ))}
      {selected && !view.hidden.includes(selected.memberId) && (
        <LiveDialog room={room} member={selected} close={() => setOpened(undefined)} adjacent={adjacent} />
      )}
      {!members.length && <p data-testid={ids.liveEmpty}>No other drawings yet.</p>}
    </div>
  );
}
