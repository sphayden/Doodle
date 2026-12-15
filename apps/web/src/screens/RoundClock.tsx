import { useEffect, useState } from "react";
import { now } from "../clock";
import { ids } from "../testids";

export function useServerTime() {
  const [time, setTime] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), 100);
    return () => clearInterval(timer);
  }, []);
  return time;
}

export function RoundClock({
  time,
  end,
  duration,
  drawing = false,
}: {
  time: number;
  end: number;
  duration: number;
  drawing?: boolean;
}) {
  const seconds = Math.max(0, Math.ceil((end - time) / 1000));
  const fraction = Math.min(1, Math.max(0, (end - time) / duration));
  const formatted = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="round-clock">
      <time role="timer" data-testid={ids.timer} dateTime={`PT${seconds}S`}>
        {formatted}
      </time>
      <progress data-testid={ids.timerBar} aria-label="Time remaining" value={fraction} max={1} />
      <span className="visually-hidden" data-testid={ids.timerNotice} aria-live="polite">
        {seconds === 0
          ? "Time’s up"
          : seconds <= 10
            ? "Ten seconds or less remaining"
            : drawing && seconds <= 30
              ? "Thirty seconds or less remaining"
              : ""}
      </span>
    </div>
  );
}
