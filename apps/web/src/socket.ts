import type { ClientToServerEvents, ServerToClientEvents } from "@virazh/protocol";
import { io, type Socket } from "socket.io-client";

export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
  autoConnect: false,
  withCredentials: true,
});
