import type { Socket } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "@doodle/protocol";

import type { trackSendBudget } from "./sendBudget";

export interface Binding {
  roomCode: string;
  memberId: string;
  connGen: number;
}

export type GameSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<never, never>,
  { binding?: Binding; sendBudget: ReturnType<typeof trackSendBudget> }
>;
