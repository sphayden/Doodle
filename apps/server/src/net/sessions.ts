import type { Socket } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "@doodle/protocol";

export interface Binding {
  roomCode: string;
  memberId: string;
  connGen: number;
}

export type GameSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<never, never>,
  { binding?: Binding }
>;
