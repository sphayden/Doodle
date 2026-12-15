import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ExitScreen } from "../src/screens/Entry";
import { ids } from "../src/testids";

vi.mock("../src/room/roomStore", () => ({
  useRoom: () => ({ code: "ABCD", peek: null }),
}));

it("offers join and create actions when the previous game ended", () => {
  const html = renderToStaticMarkup(createElement(ExitScreen, { exit: "ended" }));
  expect(html).toContain("That game ended");
  expect(html).toContain(`data-testid="${ids.joinGame}">Join a game</button>`);
  expect(html).toContain(`data-testid="${ids.createGame}">Create a game</button>`);
});
