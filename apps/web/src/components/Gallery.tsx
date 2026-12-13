import { useEffect, useState, useSyncExternalStore } from "react";
import { CANVAS, PALETTE } from "@doodle/protocol";
import type { RoomSnapshot, RoundResult } from "@doodle/protocol";
import { galleryCanvas } from "../canvas/canvasStore";
import { paintStroke } from "../canvas/render";
import { Surface } from "../canvas/Surface";
import { updateRoom, useRoom } from "../room/roomStore";
import { errorText, send } from "../room/socket";
import { ids } from "../testids";
import { Dialog } from "./Dialog";
import { HideActions } from "./RoomMenus";

export type GalleryItem = {
  entryId: string;
  label: string;
  alt?: string;
  unavailable?: string;
};

export function useGallery(gameId: string | null, roundNumber: number) {
  const online = useRoom((state) => state.connection === "online");
  const [attempt, retry] = useState(0);
  const [failure, setFailure] = useState<{
    gameId: string;
    roundNumber: number;
    attempt: number;
    text: string;
  }>();
  useEffect(() => {
    if (!online || !gameId || !roundNumber) return;
    let active = true;
    void send("gallery:get", { gameId, roundNumber }).then((ack) => {
      if (active && !ack.ok) setFailure({ gameId, roundNumber, attempt, text: errorText(ack.code) });
    });
    return () => {
      active = false;
    };
  }, [online, gameId, roundNumber, attempt]);
  return {
    error:
      failure?.gameId === gameId && failure.roundNumber === roundNumber && failure.attempt === attempt
        ? failure.text
        : null,
    retry: () => retry((value) => value + 1),
  };
}

export function GalleryImage({ item }: { item: GalleryItem }) {
  const store = galleryCanvas(item.entryId);
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const status =
    item.unavailable ??
    (store.hidden || store.blurred
      ? "Hidden by host"
      : store.locallyHidden
        ? "Hidden on your screen"
        : store.pending
          ? "Loading drawing…"
          : null);
  return status ? (
    <div
      className="gallery-placeholder"
      data-testid={ids.galleryImage}
      style={{ aspectRatio: `${CANVAS.width} / ${CANVAS.height}` }}
    >
      {status}
    </div>
  ) : (
    <Surface store={store} data-testid={ids.galleryImage} role="img" aria-label={item.alt ?? item.label} />
  );
}

export function GalleryTile({ item, onOpen }: { item: GalleryItem; onOpen: () => void }) {
  return (
    <button
      className="gallery-tile panel"
      data-testid={ids.gallery}
      data-entry-id={item.entryId}
      onClick={onOpen}
    >
      <GalleryImage item={item} />
      <span>{item.label}</span>
    </button>
  );
}

export function GalleryDialog({
  room,
  roundId,
  item,
  close,
  previous,
  next,
  children,
}: {
  room: RoomSnapshot;
  roundId: string;
  item: GalleryItem;
  close: () => void;
  previous?: () => void;
  next?: () => void;
  children?: React.ReactNode;
}) {
  const store = galleryCanvas(item.entryId);
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  return (
    <Dialog id={ids.galleryDialog} title={item.label} closeId={ids.galleryClose} onClose={close}>
      <div
        className="stack gallery-view"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") previous?.();
          if (event.key === "ArrowRight") next?.();
        }}
        onTouchStart={(event) => {
          event.currentTarget.dataset.touchX = String(event.touches[0]?.clientX ?? 0);
        }}
        onTouchEnd={(event) => {
          const offset = (event.changedTouches[0]?.clientX ?? 0) - Number(event.currentTarget.dataset.touchX);
          if (offset > 55) previous?.();
          if (offset < -55) next?.();
        }}
      >
        <GalleryImage key={item.entryId} item={item} />
        {(previous || next) && (
          <div className="actions">
            <button data-testid={ids.galleryPrevious} disabled={!previous} onClick={previous}>
              Previous
            </button>
            <button data-testid={ids.galleryNext} disabled={!next} onClick={next}>
              Next
            </button>
          </div>
        )}
        {children}
        {!item.unavailable && !store.hidden && !store.blurred && (
          <HideActions
            room={room}
            roundId={roundId}
            target={item.entryId}
            local={store.locallyHidden}
            onLocal={() => store.toggleLocalHide()}
          />
        )}
      </div>
    </Dialog>
  );
}

export function resultItem(entry: RoundResult["entries"][number], feedback?: string): GalleryItem {
  return {
    entryId: entry.entryId,
    label: entry.nickname,
    alt: feedback ? `${entry.nickname}’s drawing. ${feedback}` : `${entry.nickname}’s drawing`,
    unavailable: entry.hidden
      ? "Hidden by host"
      : entry.kicked
        ? "Removed"
        : entry.blank
          ? "Blank"
          : undefined,
  };
}

export function saveGallery(round: RoundResult) {
  const columns = Math.min(4, round.entries.length);
  if (!columns) return;
  const width = CANVAS.width / 3;
  const height = CANVAS.height / 3;
  const caption = 36;
  const pad = 12;
  const sheet = document.createElement("canvas");
  sheet.width = columns * (width + pad) + pad;
  sheet.height = Math.ceil(round.entries.length / columns) * (height + caption + pad) + pad;
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  const ctx = sheet.getContext("2d")!;
  const drawing = layer.getContext("2d")!;
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  const colors = new Map(PALETTE.map(({ id }) => [id, token(`--swatch-${id}`)]));
  ctx.fillStyle = token("--paper");
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.font = token("--export-caption-font");
  round.entries.forEach((entry, index) => {
    const x = pad + (index % columns) * (width + pad);
    const y = pad + Math.floor(index / columns) * (height + caption + pad);
    const store = galleryCanvas(entry.entryId);
    const unavailable =
      resultItem(entry).unavailable ??
      (store.hidden || store.blurred
        ? "Hidden by host"
        : store.locallyHidden
          ? "Hidden on your screen"
          : null);
    ctx.fillStyle = token(unavailable ? "--surface-alt" : "--canvas-surface");
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = token("--ink");
    if (unavailable) ctx.fillText(unavailable, x + pad, y + height / 2);
    else {
      drawing.resetTransform();
      drawing.clearRect(0, 0, width, height);
      drawing.scale(width / CANVAS.width, height / CANVAS.height);
      for (const stroke of store.strokes) paintStroke(drawing, stroke, colors);
      ctx.drawImage(layer, x, y);
    }
    ctx.fillText(`${entry.nickname} · ${entry.points} pts`, x + pad, y + height + 24, width - 2 * pad);
  });
  sheet.toBlob((blob) => {
    if (!blob) {
      updateRoom({ toast: "Couldn’t save the gallery image." });
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `doodle-round-${round.roundNumber}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}
