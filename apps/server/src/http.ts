import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import sirv from "sirv";
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "@doodle/protocol";

export function httpHandler(webDist: string, roomCount: () => number) {
  const roomRoute = new RegExp(`^/r/[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}/?$`, "i");
  const files = existsSync(webDist)
    ? sirv(webDist, {
        etag: true,
        setHeaders(response, path) {
          response.setHeader(
            "Cache-Control",
            /\/assets\/[^/]+-[\w-]{8,}\.[^/]+$/.test(path)
              ? "public, max-age=31536000, immutable"
              : "no-cache",
          );
        },
      })
    : undefined;
  return (request: IncomingMessage, response: ServerResponse) => {
    const pathname = request.url?.split("?")[0] ?? "";
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (pathname === "/healthz") {
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(
        request.method === "HEAD"
          ? undefined
          : JSON.stringify({ ok: true, rooms: roomCount(), uptime: process.uptime() }),
      );
      return;
    }
    if (pathname === "/" || roomRoute.test(pathname)) request.url = "/index.html";
    try {
      if (!files) {
        response.writeHead(404).end("Not found");
        return;
      }
      files(request, response, () => {
        response.writeHead(404).end("Not found");
      });
    } catch {
      response.writeHead(400).end("Bad request");
    }
  };
}
