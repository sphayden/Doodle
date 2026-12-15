import { useState } from "react";
import {
  DRAW_TIME_CHOICES,
  ROUND_CHOICES,
  RELAXED_SCALE,
  WORD_CATEGORIES,
  WORD_OPTION_COUNT,
  SettingsPatchSchema,
} from "@doodle/protocol";
import type { RoomSnapshot, SettingsPatch } from "@doodle/protocol";
import { Dialog } from "../components/Dialog";
import { errorText, roomAction } from "../room/socket";
import { ids } from "../testids";

function Choices<T extends string | number>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset data-testid={id}>
      <legend>{label}</legend>
      <div className="segments">
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            data-testid={`${id}-${option.value}`}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function Settings({
  room,
  disabled,
  close,
}: {
  room: RoomSnapshot;
  disabled: boolean;
  close: () => void;
}) {
  const settings = room.settings;
  const [error, setError] = useState("");
  const [custom, setCustom] = useState(() => settings.customWords.join("\n"));
  async function save(patch: SettingsPatch) {
    const parsed = SettingsPatchSchema.safeParse(patch);
    if (!parsed.success) {
      setError("Check the number of custom words and the length of each word.");
      return;
    }
    setError("");
    const ack = await roomAction("room:settings", parsed.data);
    if (!ack.ok) setError(errorText(ack.code));
  }
  const words = custom
    .split(/[\n,]/)
    .map((word) => word.trim())
    .filter(Boolean);
  const poolError =
    room.startPreview && room.startPreview.wordCount < settings.rounds + WORD_OPTION_COUNT - 1;
  return (
    <Dialog id={ids.settingsSheet} title="Room settings" closeId={ids.settingsClose} onClose={close} sheet>
      <fieldset className="stack settings-fields" disabled={disabled} aria-label="Room settings">
        <Choices
          id={ids.rounds}
          label="Rounds"
          value={settings.rounds}
          options={ROUND_CHOICES.map((value) => ({ value, label: String(value) }))}
          onChange={(rounds) => void save({ rounds })}
        />
        <Choices
          id={ids.judgeMode}
          label="Judge"
          value={settings.judgeMode}
          options={[
            { value: "ai", label: "AI judge" },
            { value: "players", label: "Players vote" },
          ]}
          onChange={(judgeMode) => void save({ judgeMode })}
        />
        <Choices
          id={ids.fallback}
          label="If the AI fails"
          value={settings.aiFallback}
          options={[
            { value: "players_vote", label: "Players vote" },
            { value: "unscored", label: "Unscored" },
          ]}
          onChange={(aiFallback) => void save({ aiFallback })}
        />
        <Choices
          id={ids.drawTime}
          label="Drawing time"
          value={settings.drawTimeSec}
          options={DRAW_TIME_CHOICES.map((value) => ({ value, label: `${value}s` }))}
          onChange={(drawTimeSec) => void save({ drawTimeSec })}
        />
        <label className="check-row">
          <input
            data-testid={ids.relaxed}
            type="checkbox"
            checked={settings.relaxedTimers}
            onChange={(event) => void save({ relaxedTimers: event.target.checked })}
          />
          Relaxed timers ×{RELAXED_SCALE}
        </label>
        <label className="check-row">
          <input
            data-testid={ids.lock}
            type="checkbox"
            checked={settings.locked}
            onChange={(event) => void save({ locked: event.target.checked })}
          />
          Lock room
        </label>
        <fieldset data-testid={ids.categories}>
          <legend>Word categories</legend>
          <div className="categories">
            {WORD_CATEGORIES.map(({ id, name }) => (
              <label key={id} className="check-row">
                <input
                  type="checkbox"
                  data-testid={`${ids.category}-${id}`}
                  checked={settings.categories.includes(id)}
                  onChange={(event) =>
                    void save({
                      categories: event.target.checked
                        ? [...settings.categories, id]
                        : settings.categories.filter((value) => value !== id),
                    })
                  }
                />
                {name}
              </label>
            ))}
          </div>
        </fieldset>
        <label htmlFor="custom-words">Custom words</label>
        <textarea
          id="custom-words"
          data-testid={ids.customWords}
          rows={4}
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
          placeholder="One word or phrase per line"
        />
        <button type="button" data-testid={ids.saveWords} onClick={() => void save({ customWords: words })}>
          Save custom words
        </button>
      </fieldset>
      {(error || poolError) && (
        <p className="error" role="alert" data-testid={ids.settingsError}>
          {error || errorText("WORD_POOL_TOO_SMALL")}
        </p>
      )}
    </Dialog>
  );
}
