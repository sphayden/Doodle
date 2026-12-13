export const flags = { sound: false, motion: true, paperGrain: true } as const;

export function applyFlags() {
  document.documentElement.dataset.motion = flags.motion ? "on" : "off";
  document.documentElement.dataset.grain = flags.paperGrain ? "on" : "off";
}
