import { motionEnabled } from "../theme/flags";
import { RELAXED_SCALE, TIMERS } from "@doodle/protocol";
import type { RoomSnapshot, WordResult } from "@doodle/protocol";
import { useState } from "react";
import { errorText, send } from "../room/socket";
import { useRoom } from "../room/roomStore";
import { ids } from "../testids";
import { RoundClock, useServerTime } from "./RoundClock";

export function Turnout({ dots, eligible }: { dots: boolean[]; eligible: number }) {
  const count = dots.filter(Boolean).length;
  return (
    <div className="turnout" data-testid={ids.turnout}>
      <span className="label">
        {count} of {eligible} voted
      </span>
      <span className="dots" aria-hidden="true">
        {Array.from({ length: eligible }, (_, index) => (
          <i key={index} data-filled={index < count} />
        ))}
      </span>
    </div>
  );
}

export function WordVote({ room }: { room: RoomSnapshot }) {
  const time = useServerTime();
  const connection = useRoom((state) => state.connection);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { view, roundId, deadlineAt } = room;
  if (view.phase !== "wordVote" || !roundId || deadlineAt === null) return null;
  async function vote(optionIndex: number, currentRound: string) {
    setPending(true);
    setError("");
    const ack = await send("vote:word", { roundId: currentRound, optionIndex });
    if (!ack.ok) setError(errorText(ack.code));
    setPending(false);
  }
  return (
    <section className="round-screen stage word-stage" data-testid={ids.wordVote}>
      <div className="stage-frame">
        <header className="stage-hud">
          <div className="hud-word">
            <p className="label">
              <span className="hud-round">
                Round {room.roundNumber} of {room.totalRounds} ·{" "}
              </span>
              Everyone votes
            </p>
            <h1>Pick a word.</h1>
          </div>
          <div className="hud-turnout">
            <Turnout dots={view.votedDots} eligible={view.eligibleCount} />
          </div>
          <RoundClock
            time={time}
            end={deadlineAt}
            duration={TIMERS.wordVoteMs * (room.settings.relaxedTimers ? RELAXED_SCALE : 1)}
          />
        </header>
        <p className="word-hint">
          {room.you.inRound ? "Choose what everyone will draw." : "The players are choosing what to draw."}
        </p>
        <div className="word-cards">
          {view.options.map((word, index) => (
            <button
              key={index}
              type="button"
              className="word-card"
              data-testid={ids.word}
              aria-pressed={room.you.optionIndex === index}
              disabled={!room.you.inRound || pending || connection !== "online" || time >= deadlineAt}
              onClick={() => void vote(index, roundId)}
            >
              {word}
              {room.you.optionIndex === index && (
                <span className="word-stamp label" data-testid={ids.wordVoted}>
                  Your pick
                </span>
              )}
            </button>
          ))}
        </div>
        {pending && (
          <p role="status" data-testid={ids.wordPending}>
            Sending vote…
          </p>
        )}
        {error && (
          <p role="alert" className="error" data-testid={ids.error}>
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

export function WordReveal({ result, remaining }: { result: WordResult; remaining: number }) {
  const tie = result.tied.length > 1 && remaining > TIMERS.revealMs;
  const motion = motionEnabled();
  const step = Math.floor(Math.max(0, TIMERS.revealMs * 2 - remaining) / 160);
  const landed = remaining < TIMERS.revealMs + 300;
  const circled = tie && motion && !landed ? result.tied[step % result.tied.length] : result.chosen;
  return (
    <section className="round-screen stage reveal-screen" data-testid={ids.reveal}>
      <div className="panel reveal-panel stack" data-testid={tie ? ids.tie : undefined}>
        <p className="label">
          {tie ? "Tiebreak" : result.random && !result.tied.length ? "Random word" : "Draw this"}
        </p>
        <h1>{tie ? "It’s a tie." : <span data-testid={ids.chosen}>{result.chosen}</span>}</h1>
        <div className="word-cards">
          {result.options.map(
            (word, index) =>
              (!tie || result.tied.includes(word)) && (
                <div className="word-card" key={word} data-circled={word === circled}>
                  <span data-testid={tie && word === result.chosen ? ids.chosen : undefined}>{word}</span>
                  <span className="label" data-testid={ids.tally}>
                    {result.tallies[index]} votes
                  </span>
                </div>
              ),
          )}
        </div>
        <p role="status">
          {tie
            ? !motion
              ? `${result.chosen} was picked at random from the tie.`
              : landed
                ? `${result.chosen} wins the tiebreak`
                : "Picking from the tied words…"
            : "Get ready to draw"}
        </p>
      </div>
    </section>
  );
}
