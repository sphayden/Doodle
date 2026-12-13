import type { JudgeHealth } from "@doodle/protocol";
import { seeded, shuffled } from "../core/rng";
import type { Scheduler, TimerHandle } from "../core/scheduler";
import type { JudgeInput, JudgeOutput, JudgeProvider } from "./provider";

export class MockJudge implements JudgeProvider {
  constructor(
    private readonly clock: Scheduler,
    private readonly options: { delay: number; seed: string; fail: string; health: JudgeHealth },
  ) {}

  health() {
    return this.options.health;
  }

  judge(input: JudgeInput, signal: AbortSignal): Promise<JudgeOutput> {
    const { delay, seed, fail, health } = this.options;
    return new Promise((resolve) => {
      let timer: TimerHandle | undefined;
      const abort = () => {
        this.clock.clearTimeout(timer);
        resolve({ status: "unavailable", reason: "aborted" });
      };
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener("abort", abort, { once: true });
      if (fail === "hang") return;
      const decide = () => {
        signal.removeEventListener("abort", abort);
        if (
          health === "down" ||
          fail === "always" ||
          (fail === "first-attempt" && input.attempt === 1) ||
          (fail.startsWith("rounds:") && fail.slice(7).split(",").includes(String(input.roundNumber)))
        ) {
          resolve({ status: "unavailable", reason: "mock_failure" });
        } else if (fail === "invalid") {
          resolve({ status: "ok", first: "invalid-entry" });
        } else {
          const rng = seeded(seed + input.roundId);
          const entries = shuffled(input.entries, rng);
          const lines = [
            "The silhouette read clearly.",
            "The details made the idea easy to spot.",
            "The composition made the subject stand out.",
          ];
          resolve({
            status: "ok",
            first: entries[0]!.entryId,
            second: entries[1]?.entryId,
            feedback: lines[Math.floor(rng() * lines.length)],
          });
        }
      };
      if (delay) timer = this.clock.setTimeout(decide, delay);
      else decide();
    });
  }
}
