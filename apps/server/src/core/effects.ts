import type { FrameItem, Notice, ServerEventPayload } from "@doodle/protocol";

export type Effect =
  | { kind: "notice"; notice: Notice }
  | { kind: "remove"; memberId: string; kicked: boolean }
  | { kind: "mutation"; item: FrameItem }
  | { kind: "hidden"; event: ServerEventPayload<"canvas:hidden"> }
  | { kind: "view" | "sync"; memberId: string; ids?: string[] }
  | { kind: "gallery"; memberId: string; roundNumber: number };
