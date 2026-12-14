import { useEffect, useState } from "react";
import { playerVoteDurationMs, RELAXED_SCALE } from "@doodle/protocol";
import type { RoomSnapshot } from "@doodle/protocol";
import type { GalleryItem } from "../components/Gallery";
import { GalleryDialog, GalleryImage, GalleryTile, useGallery } from "../components/Gallery";
import { useRoom } from "../room/roomStore";
import { errorText, roomAction } from "../room/socket";
import { ids } from "../testids";
import { Turnout } from "./WordVote";
import { RoundClock, useServerTime } from "./RoundClock";

export function Judging({ room }: { room: RoomSnapshot }) {
  const time = useServerTime();
  const { view, roundId } = room;
  const gallery = useGallery(room.gameId, room.roundNumber);
  const { connection, pending } = useRoom((state) => state);
  const disabled = connection !== "online" || !!pending;
  const [opened, setOpenedState] = useState<string>();
  const [spot, setSpot] = useState<string>();
  const setOpened = (id?: string) => {
    setOpenedState(id);
    if (id) setSpot(id);
  };
  useEffect(() => {
    // Keep the spotlit drawing's thumbnail visible in the (scrollable) filmstrip,
    // including when the dialog's Previous/Next moves the spotlight.
    if (!spot) return;
    document
      .querySelector(`.filmstrip [data-entry-id="${CSS.escape(spot)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [spot]);
  const [picks, setPicks] = useState<{ first?: string; second?: string }>({});
  const [error, setError] = useState("");
  if (view.phase !== "judging" || !roundId) return null;
  const players = view.effectiveMode === "players";
  const status = view.yourBallot.status;
  const canVote = players && (status === "none" || status === "reopened");
  const beforeDeadline = time < (room.deadlineAt ?? Infinity);
  const legal = (id?: string) => !!id && id !== view.ownEntryId && view.entryIds.includes(id);
  const first = status === "cast" ? view.yourBallot.first : legal(picks.first) ? picks.first : undefined;
  const second =
    status === "cast"
      ? view.yourBallot.second
      : view.runnerUp && legal(picks.second) && picks.second !== first
        ? picks.second
        : undefined;
  const cards = view.entryIds.map<GalleryItem>((entryId, index) => ({
    entryId,
    label: `Drawing ${index + 1}${entryId === view.ownEntryId ? " · Yours" : ""}`,
    pick: players
      ? entryId === view.ownEntryId
        ? "own"
        : entryId === first
          ? "first"
          : entryId === second
            ? "second"
            : undefined
      : undefined,
  }));
  const label = (id?: string) => cards.find((item) => item.entryId === id)?.label;
  const index = cards.findIndex((item) => item.entryId === opened);
  const item = cards[index];
  const spotlit =
    cards.find((card) => card.entryId === spot) ?? cards.find((card) => card.entryId === first) ?? cards[0];
  const canPick = canVote && beforeDeadline && !disabled && legal(opened);
  const cast = async () => {
    if (!first || !canVote || !beforeDeadline) return;
    setError("");
    const ack = await roomAction("judge:vote", { roundId, first, ...(second ? { second } : {}) });
    if (!ack.ok) setError(errorText(ack.code));
  };
  return (
    <section className="round-screen stage spotlight voting-stage" data-testid={ids.judging}>
      <div className="stage-frame">
        <div className="voting-brief">
          <header className="stage-hud">
            <div className="hud-word">
              <p className="label">
                <span className="voting-round hud-round">
                  Round {room.roundNumber} of {room.totalRounds} ·{" "}
                </span>
                {players ? "Player vote" : "AI judge"}
              </p>
              <h1>{view.word}</h1>
            </div>
            {players && (
              <div className="hud-turnout" data-testid={ids.playerJudging}>
                <p className="spotlight-hint voting-instructions">
                  {canVote
                    ? `Open a drawing to pick your favourite${view.runnerUp ? " and a runner-up" : ""}.`
                    : "Browse the drawings while voting closes."}
                </p>
                <Turnout dots={view.votedDots} eligible={view.eligibleCount} />
              </div>
            )}
            {players && room.deadlineAt !== null && (
              <RoundClock
                time={time}
                end={room.deadlineAt}
                duration={
                  playerVoteDurationMs(cards.length) * (room.settings.relaxedTimers ? RELAXED_SCALE : 1)
                }
              />
            )}
          </header>
          {(view.fallbackApplied || view.aiStatus === "fallback") && (
            <p className="panel status-panel" role="status" data-testid={ids.aiFallback}>
              {view.fallbackApplied === "players_vote"
                ? "The AI judge is unavailable. Players vote instead."
                : "The AI judge is unavailable. This round won’t be scored."}
            </p>
          )}
          {!players && (
            <p className="panel status-panel" role="status" data-testid={ids.aiJudging}>
              {view.aiStatus === "retrying" ? (
                <span data-testid={ids.aiRetrying}>Retrying the AI judge…</span>
              ) : view.aiStatus === "fallback" ? (
                "Applying the outage rule…"
              ) : (
                "The AI judge is reviewing the drawings…"
              )}
            </p>
          )}
        </div>
        <div className="voting-gallery">
          {gallery.error && (
            <p role="alert">
              {gallery.error}{" "}
              <button data-testid={ids.retry} onClick={gallery.retry}>
                Retry gallery
              </button>
            </p>
          )}
          <div className="spotlight-body">
            {spotlit && (
              <figure className="spotlight-stage">
                <button
                  className="spotlight-open"
                  aria-label={`Open ${spotlit.label}`}
                  onClick={() => setOpened(spotlit.entryId)}
                >
                  <GalleryImage key={spotlit.entryId} item={spotlit} bare />
                </button>
                <figcaption>
                  <span className="spotlight-title">{spotlit.label}</span>
                  {spotlit.pick === "first" && <span className="tag pick-tag">★ 1st</span>}
                  {spotlit.pick === "second" && <span className="tag pick-tag">☆ 2nd</span>}
                  {!players && <span className="spotlight-hint">Open a drawing to see it up close.</span>}
                </figcaption>
              </figure>
            )}
            <div className="gallery-grid filmstrip">
              {cards.map((card) => (
                <GalleryTile
                  key={card.entryId}
                  item={card}
                  current={card.entryId === spotlit?.entryId}
                  onOpen={() => setOpened(card.entryId)}
                />
              ))}
            </div>
          </div>
        </div>
        {players && (
          <div className="panel ballot-bar">
            {status === "ineligible" && <p data-testid={ids.ballotIneligible}>You’re viewing this ballot.</p>}
            {status === "reopened" && (
              <p data-testid={ids.ballotReopened}>Your first pick was removed. Choose another drawing.</p>
            )}
            {(canVote || status === "cast") && (
              <div className="ballot-slots">
                <span className="ballot-slot" data-testid={ids.ballotFirstSlot} data-filled={!!first}>
                  <b>1st</b> {label(first) ?? "Choose a drawing"}
                </span>
                {view.runnerUp && (
                  <span className="ballot-slot" data-testid={ids.ballotSecondSlot} data-filled={!!second}>
                    <b>2nd</b> {label(second) ?? "Optional"}
                  </span>
                )}
              </div>
            )}
            {status === "cast" && (
              <p data-testid={ids.ballotCast} role="status">
                Ballot cast.
              </p>
            )}
            {canVote && pending === "judge:vote" && (
              <span data-testid={ids.ballotPending}>Casting ballot…</span>
            )}
            {error && (
              <p role="alert" data-testid={ids.error}>
                {error}
              </p>
            )}
            {canVote && (
              <button
                className="primary"
                data-testid={ids.ballot}
                disabled={!first || disabled || !beforeDeadline}
                onClick={() => void cast()}
              >
                Cast ballot
              </button>
            )}
          </div>
        )}
      </div>
      {item && (
        <GalleryDialog
          room={room}
          roundId={roundId}
          item={item}
          close={() => setOpened(undefined)}
          previous={index > 0 ? () => setOpened(cards[index - 1]!.entryId) : undefined}
          next={index < cards.length - 1 ? () => setOpened(cards[index + 1]!.entryId) : undefined}
        >
          {canVote && (
            <div className="actions">
              <button
                className="primary"
                data-testid={ids.first}
                disabled={!canPick}
                onClick={() => {
                  setPicks({ first: item.entryId, second: second === item.entryId ? undefined : second });
                  setOpened(undefined);
                }}
              >
                Pick 1st
              </button>
              {view.runnerUp && (
                <button
                  data-testid={ids.second}
                  disabled={!canPick || !first || first === item.entryId}
                  onClick={() => {
                    setPicks({ first, second: second === item.entryId ? undefined : item.entryId });
                    setOpened(undefined);
                  }}
                >
                  {second === item.entryId ? "Clear 2nd pick" : "Pick 2nd"}
                </button>
              )}
            </div>
          )}
        </GalleryDialog>
      )}
    </section>
  );
}
