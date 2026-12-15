import { motionEnabled } from "../theme/flags";
import { useState, useSyncExternalStore } from "react";
import { MIN_PLAYERS, WORD_OPTION_COUNT } from "@doodle/protocol";
import type { RoomSnapshot, RoundResult, Standing, StartPreview } from "@doodle/protocol";
import { galleryCanvas } from "../canvas/canvasStore";
import { Dialog } from "../components/Dialog";
import { GalleryDialog, GalleryTile, resultItem, saveGallery, useGallery } from "../components/Gallery";
import { updateRoom, useRoom } from "../room/roomStore";
import { errorText, leaveRoom, roomAction } from "../room/socket";
import { ids } from "../testids";
import { Settings } from "./Settings";
import { useServerTime } from "./RoundClock";

function rankText(rank: number, shared = false) {
  const suffix = rank === 1 ? "st" : rank === 2 ? "nd" : rank === 3 ? "rd" : "th";
  return `${shared ? "=" : ""}${rank}${suffix}`;
}

function Standings({
  rows,
  memberId,
  final = false,
  previous = [],
}: {
  rows: Standing[];
  memberId: string;
  final?: boolean;
  previous?: Standing[];
}) {
  const max = Math.max(1, ...rows.map((row) => row.total));
  return (
    <div className="panel score-table" data-testid={ids.standings}>
      <h2>{final ? "Final standings" : "Standings"}</h2>
      <div className="score-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Place</th>
              <th scope="col">Player</th>
              <th scope="col">1st picks</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const previousRank =
                previous.find((entry) => entry.memberId === row.memberId)?.rank ?? row.rank;
              const change = previousRank - row.rank;
              return (
                <tr key={row.memberId} data-testid={ids.standingsRow} data-you={row.memberId === memberId}>
                  <td>
                    {rankText(
                      row.rank,
                      rows.some((peer) => peer !== row && peer.rank === row.rank),
                    )}
                    {change !== 0 && (
                      <span className="rank-change">
                        <span className="visually-hidden">{change > 0 ? "Moved up" : "Moved down"}</span>
                        <span aria-hidden="true">{change > 0 ? " ▲" : " ▼"}</span>
                      </span>
                    )}
                  </td>
                  <th scope="row">
                    {row.nickname}
                    {row.memberId === memberId ? " (you)" : ""}
                  </th>
                  <td>{row.firstPicks} </td>
                  <td>
                    <PointScore points={row.total} max={max} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Points with a bar scaled to the leader, so the standings read at a glance. */
function PointScore({ points, max }: { points: number; max: number }) {
  return (
    <span className="point-score">
      <strong>{points} pts</strong>
      <progress aria-hidden="true" value={points} max={max} />
    </span>
  );
}

function RoundGallery({
  room,
  round,
  opened,
  setOpened,
  reveal = 4,
  compact = false,
}: {
  room: RoomSnapshot;
  round: RoundResult;
  opened?: string;
  setOpened: (value?: string) => void;
  reveal?: number;
  /** Game-over summary: every entry in one compact, equal-weight strip. */
  compact?: boolean;
}) {
  // Only a scored round has a winner to spotlight; unscored rounds are an equal-weight gallery.
  const scored = round.mode !== "unscored" && !round.unscoredReason;
  // With no ballots the server still orders by submission time. Show equal places instead.
  const entries = scored
    ? [...round.entries].sort((a, b) => a.rank - b.rank)
    : round.entries.map((entry) => ({ ...entry, rank: 1 }));
  const winners = scored ? entries.filter((entry) => entry.rank === 1).length : 0;
  const featured = entries.slice(0, Math.min(4, entries.length));
  const remaining = entries.slice(4);
  const cards = entries.map((entry) => resultItem(entry, entry.rank === 1 ? round.feedback : undefined));
  const index = cards.findIndex((item) => item.entryId === opened);
  const item = cards[index];
  const concealed = (index: number) => reveal < 4 && index < featured.length - reveal;
  const renderEntry = (entry: RoundResult["entries"][number], concealed = false) => (
    <article
      hidden={concealed}
      className="panel result-card"
      data-testid={ids.result}
      data-rank={entry.rank}
      data-feature={(scored && entry.rank === 1) || undefined}
      key={entry.entryId}
    >
      <GalleryTile
        item={resultItem(entry, entry.rank === 1 ? round.feedback : undefined)}
        onOpen={() => setOpened(entry.entryId)}
      />
      <div className="result-score">
        <strong className="result-rank">
          {rankText(
            entry.rank,
            entries.some((other) => other !== entry && other.rank === entry.rank),
          )}
        </strong>
        <strong className="result-points">{entry.points} pts</strong>
        <strong className="result-name">{entry.nickname}</strong>
      </div>
      <div className="result-details">
        {entry.blank && <span data-testid={ids.resultBlank}>Blank</span>}
        {entry.hidden && <span data-testid={ids.resultHidden}>Hidden</span>}
        {entry.kicked && <span>Removed</span>}
        {!entry.blank && !entry.hidden && !entry.kicked && round.mode === "players" && (
          <span className="result-picks">
            {entry.firstPicks} first · {entry.secondPicks} second
          </span>
        )}
      </div>
    </article>
  );
  return (
    <div className="stack round-gallery" data-testid={ids.roundGallery}>
      {compact ? (
        <div className="result-strip">{entries.map((entry) => renderEntry(entry))}</div>
      ) : scored ? (
        // Scored: the winner leads at full size, ranks 2–4 stack beside it as a compact list.
        <div className="result-lead" data-tied={winners > 1 || undefined}>
          {winners > 1 ? (
            // Tied winners share equal lead cards; lower ranks keep the compact list beneath.
            <>
              <div className="result-coleads">
                {featured.slice(0, winners).map((entry, index) => renderEntry(entry, concealed(index)))}
              </div>
              {featured.length > winners && (
                <div className="result-runners" data-row="">
                  {featured
                    .slice(winners)
                    .map((entry, index) => renderEntry(entry, concealed(index + winners)))}
                </div>
              )}
            </>
          ) : (
            <>
              {renderEntry(featured[0]!, concealed(0))}
              {featured.length > 1 && (
                <div className="result-runners">
                  {featured.slice(1).map((entry, index) => renderEntry(entry, concealed(index + 1)))}
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="result-grid" data-scored={scored}>
          {featured.map((entry, index) => renderEntry(entry, concealed(index)))}
        </div>
      )}
      {!compact && reveal === 4 && !!remaining.length && (
        <div className="gallery-grid">{remaining.map((entry) => renderEntry(entry))}</div>
      )}
      {item && (
        <GalleryDialog
          room={room}
          roundId={round.roundId}
          item={item}
          close={() => setOpened(undefined)}
          previous={index > 0 ? () => setOpened(cards[index - 1]!.entryId) : undefined}
          next={index < cards.length - 1 ? () => setOpened(cards[index + 1]!.entryId) : undefined}
        />
      )}
    </div>
  );
}

const unscored = {
  casual: "Casual round · Not scored",
  no_drawings: "Nobody drew",
  insufficient_drawings: "Not enough drawings to score",
  no_ballots: "No ballots were cast",
  judge_unavailable: "Not scored, judge unavailable",
};

function useRoomControls() {
  return useRoom((state) => state.connection !== "online" || !!state.pending);
}

function SwitchToDrawing({ room, disabled }: { room: RoomSnapshot; disabled: boolean }) {
  const seat = room.roster.find(({ memberId }) => memberId === room.you.memberId);
  if ((seat?.nextRole ?? room.you.role) !== "watcher") return null;
  return (
    <button
      data-testid={ids.switchToDrawing}
      disabled={disabled}
      onClick={async () => {
        const ack = await roomAction("room:role", { role: "player" });
        if (!ack.ok) updateRoom({ toast: errorText(ack.code) });
      }}
    >
      Switch to drawing
    </button>
  );
}

export function Results({ room }: { room: RoomSnapshot }) {
  const time = useServerTime();
  const [readyAt] = useState(time);
  const previous = useRoom((state) => state.previousStandings);
  const [skip, setSkip] = useState(false);
  const [opened, setOpened] = useState<string>();
  const disabled = useRoomControls();
  const gallery = useGallery(room.gameId, room.roundNumber);
  const { view, gameId } = room;
  if (view.phase !== "results" || !gameId) return null;
  const seconds = Math.max(0, Math.ceil(((room.deadlineAt ?? time) - time) / 1000));
  const reveal =
    skip || view.waiting || seconds < 4 || view.mode === "unscored" || !motionEnabled()
      ? 4
      : Math.min(4, 1 + Math.floor(Math.max(0, time - readyAt) / 320));
  return (
    <section className="round-screen stage results-stage" data-testid={ids.results}>
      <div className="stage-frame">
        <header className="stage-hud">
          <div className="hud-word">
            <p className="label">
              <span className="hud-round">Round {room.roundNumber} · </span>
              {view.word}
            </p>
            <h1>Results</h1>
          </div>
          <div className="hud-turnout">
            <p className="label">
              {view.mode === "ai" ? "Judged by AI" : view.mode === "players" ? "Decided by vote" : "Unscored"}
            </p>
          </div>
          {!view.waiting && (
            <p className="hud-next" data-testid={ids.nextRound}>
              {room.roundNumber === room.totalRounds ? "Final standings" : "Next round"} in{" "}
              <strong>{seconds}s</strong>
            </p>
          )}
        </header>
        <div className="results-body">
          <div className="results-main stack">
            {view.feedback && <blockquote className="judge-feedback">{view.feedback}</blockquote>}
            {gallery.error && (
              <p role="alert">
                {gallery.error}{" "}
                <button data-testid={ids.retry} onClick={gallery.retry}>
                  Retry gallery
                </button>
              </p>
            )}
            <RoundGallery room={room} round={view} opened={opened} setOpened={setOpened} reveal={reveal} />
            {reveal < 4 && (
              <button className="skip-reveal" data-testid={ids.skipReveal} onClick={() => setSkip(true)}>
                Skip reveal
              </button>
            )}
          </div>
          <aside className="results-side stack">
            {view.waiting && (
              <div className="panel status-panel stack" data-testid={ids.waiting}>
                <p role="status">Waiting for players · {seconds}s</p>
                <p>The next round starts when two players are ready to draw.</p>
                <div className="actions">
                  <SwitchToDrawing room={room} disabled={disabled} />
                  {room.you.isHost && (
                    <button
                      data-testid={ids.endGame}
                      disabled={disabled}
                      onClick={async () => {
                        const ack = await roomAction("game:end", { gameId });
                        if (!ack.ok) updateRoom({ toast: errorText(ack.code) });
                      }}
                    >
                      End game now
                    </button>
                  )}
                </div>
              </div>
            )}
            {view.unscoredReason && (
              <p className="panel status-panel" data-testid={ids.resultsUnscored}>
                {view.judgeUnavailable ? unscored.judge_unavailable : unscored[view.unscoredReason]}
              </p>
            )}
            {view.fallbackApplied === "players_vote" && view.mode === "players" && (
              <p className="panel status-panel" data-testid={ids.aiFallback}>
                Judge unavailable: players voted
              </p>
            )}
            <Standings rows={view.standings} memberId={room.you.memberId} previous={previous} />
            <div className="actions">
              {!view.waiting && <SwitchToDrawing room={room} disabled={disabled} />}
              <button data-testid={ids.leave} onClick={() => void leaveRoom()}>
                Leave room
              </button>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}

function SaveImage({ round, online }: { round: RoundResult; online: boolean }) {
  const stores = round.entries
    .filter((entry) => !resultItem(entry).unavailable)
    .map((entry) => galleryCanvas(entry.entryId));
  const ready = useSyncExternalStore(
    (listener) => {
      const unsub = stores.map((store) => store.subscribe(listener));
      return () => unsub.forEach((stop) => stop());
    },
    () => stores.every((store) => !store.pending || store.hidden || store.blurred || store.locallyHidden),
  );
  return (
    <button
      data-testid={ids.saveImage}
      disabled={!online || !ready || !round.entries.length}
      onClick={() => saveGallery(round)}
    >
      Save image
    </button>
  );
}

export function GameOver({ room }: { room: RoomSnapshot }) {
  const { view, gameId, startPreview } = room;
  const disabled = useRoomControls();
  const [selected, setSelected] = useState<number>();
  const [opened, setOpened] = useState<string>();
  const [confirmation, setConfirmation] = useState<StartPreview>();
  const [settings, setSettings] = useState(false);
  const round =
    view.phase === "gameOver"
      ? (view.roundsSummary.find((summary) => summary.roundNumber === selected) ?? view.roundsSummary.at(-1))
      : undefined;
  const gallery = useGallery(gameId, round?.roundNumber ?? 0);
  if (view.phase !== "gameOver" || !gameId) return null;
  const currentGame = gameId;
  const podium = view.standings.filter((row) => row.rank <= 3);
  const canStart =
    startPreview &&
    startPreview.connectedPlayers >= MIN_PLAYERS &&
    startPreview.wordCount >= room.settings.rounds + WORD_OPTION_COUNT - 1;
  async function rematch(preview: StartPreview, confirmUnscored: boolean) {
    const ack = await roomAction("game:rematch", {
      gameId: currentGame,
      revision: preview.revision,
      confirmUnscored,
    });
    setConfirmation(undefined);
    if (!ack.ok) updateRoom({ toast: errorText(ack.code === "STALE_ROUND" ? "CONFIRM_REQUIRED" : ack.code) });
  }

  const shared = (row: Standing) => view.standings.some((peer) => peer !== row && peer.rank === row.rank);
  const leader = Math.max(1, view.standings[0]?.total ?? 0);
  const renderPlace = (row: Standing) => (
    <article key={row.memberId} className="panel champion-place" data-rank={row.rank}>
      <span className="result-rank">{rankText(row.rank, shared(row))}</span>
      <h2>{row.nickname}</h2>
      <PointScore points={row.total} max={leader} />
    </article>
  );

  return (
    <section className="round-screen stage gameover-stage" data-testid={ids.gameOver}>
      <div className="stage-frame">
        <header className="stage-hud">
          <div className="hud-word">
            <p className="label">
              {view.roundsSummary.length} {view.roundsSummary.length === 1 ? "round" : "rounds"} played
            </p>
            <h1>Game over</h1>
          </div>
          {view.endedEarly && (
            <div className="hud-turnout">
              <p className="label" data-testid={ids.endedEarly}>
                Game ended early
              </p>
            </div>
          )}
        </header>
        <div className="final-score-grid">
          {view.noWinner ? (
            <p className="panel status-panel" data-testid={ids.noWinner}>
              No winner · This game was unscored.
            </p>
          ) : (
            // Champion block on top; the lower places share the row beneath it.
            <div className="champion-board" data-testid={ids.podium}>
              {podium.filter((row) => row.rank === 1).map(renderPlace)}
              {podium.some((row) => row.rank > 1) && (
                <div className="champion-runners">
                  {podium.filter((row) => row.rank > 1).map(renderPlace)}
                </div>
              )}
            </div>
          )}
          <Standings rows={view.standings} memberId={room.you.memberId} final />
        </div>
        <div className="panel status-panel stack gameover-actions">
          {room.you.isHost && !canStart && (
            <p>Rematch needs two connected players and enough words for the selected rounds.</p>
          )}
          {!room.you.isHost && (
            <p>
              Waiting for {room.roster.find((seat) => seat.memberId === room.hostId)?.nickname ?? "the host"}…
            </p>
          )}
          <div className="actions">
            {room.you.isHost && (
              <>
                <button
                  className="primary"
                  data-testid={ids.rematch}
                  disabled={disabled || !canStart}
                  onClick={() => {
                    if (!startPreview) return;
                    if (startPreview.mode === "unscored") setConfirmation(startPreview);
                    else void rematch(startPreview, false);
                  }}
                >
                  Rematch
                </button>
                <button
                  data-testid={ids.lobby}
                  disabled={disabled}
                  onClick={async () => {
                    const ack = await roomAction("game:lobby", { gameId });
                    if (!ack.ok) updateRoom({ toast: errorText(ack.code) });
                  }}
                >
                  Back to lobby
                </button>
                <button data-testid={ids.settings} onClick={() => setSettings(true)}>
                  Edit settings
                </button>
              </>
            )}
            <SwitchToDrawing room={room} disabled={disabled} />
            <button data-testid={ids.leave} onClick={() => void leaveRoom()}>
              Leave room
            </button>
          </div>
        </div>
        {round && (
          <section className="stack">
            <div className="phase-heading">
              <h2>Round gallery</h2>
              <div className="actions">
                <label>
                  Round{" "}
                  <select
                    data-testid={ids.roundSelect}
                    value={round.roundNumber}
                    onChange={(event) => {
                      setSelected(Number(event.target.value));
                      setOpened(undefined);
                    }}
                  >
                    {view.roundsSummary.map((summary) => (
                      <option key={summary.roundId} value={summary.roundNumber}>
                        {summary.roundNumber} · {summary.word}
                      </option>
                    ))}
                  </select>
                </label>
                <SaveImage key={round.roundId} round={round} online={!disabled} />
              </div>
            </div>
            {gallery.error && (
              <p role="alert">
                {gallery.error}{" "}
                <button data-testid={ids.retry} onClick={gallery.retry}>
                  Retry gallery
                </button>
              </p>
            )}
            <RoundGallery
              key={round.roundId}
              room={room}
              round={round}
              opened={opened}
              setOpened={setOpened}
              compact
            />
          </section>
        )}
        {!!view.bestOfEach.length && (
          <section className="stack" data-testid={ids.bestOf}>
            <h2>Best of each player</h2>
            <div className="gallery-grid">
              {view.bestOfEach.map((best) => {
                const entry = view.roundsSummary
                  .find((summary) => summary.roundNumber === best.roundNumber)
                  ?.entries.find((row) => row.entryId === best.entryId);
                if (!entry) return null;
                return (
                  <button
                    key={best.memberId}
                    className="panel best-card"
                    data-testid={ids.bestEntry}
                    onClick={() => {
                      setSelected(best.roundNumber);
                      setOpened(best.entryId);
                    }}
                  >
                    {entry.nickname} · Round {best.roundNumber} · {entry.points} pts
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
      {settings && room.you.isHost && (
        <Settings room={room} disabled={disabled} close={() => setSettings(false)} />
      )}
      {confirmation && room.you.isHost && (
        <Dialog
          id={ids.unscoredConfirm}
          title="Start an unscored casual game?"
          closeId={ids.cancel}
          onClose={() => setConfirmation(undefined)}
        >
          <p>The AI judge is unavailable and there aren’t enough players for a scored vote.</p>
          <button
            className="primary"
            data-testid={ids.confirm}
            disabled={disabled}
            onClick={() => void rematch(confirmation, true)}
          >
            Start unscored game
          </button>
        </Dialog>
      )}
    </section>
  );
}
