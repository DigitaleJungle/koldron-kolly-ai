import { expect, it } from "vitest";
import { addVersion, showVersion, versionsOf } from "./versions.js";

const turn = (q, a) => [{ from: "dm", text: q }, { from: "kolly", text: a }];
const texts = (history) => history.map((m) => m.text).join(" ");

it("keeps each version's answer and what followed it, versions further down too", () => {
  const first = [...turn("q1", "a1"), ...turn("q2", "a2")];
  expect(versionsOf(first, 2)).toEqual({ at: 0, count: 1 });
  let h = addVersion(first, 2, turn("q2b", "a2b"));
  expect([texts(h), versionsOf(h, 2)]).toEqual(["q1 a1 q2b a2b", { at: 1, count: 2 }]);
  h = addVersion(h, 0, turn("q1b", "a1b"));
  h = [...h, ...turn("q3", "a3")];
  expect(texts(h)).toBe("q1b a1b q3 a3");
  h = JSON.parse(JSON.stringify(h)); // as kept on disk
  h = showVersion(h, 0, 0);
  expect([texts(h), versionsOf(h, 0), versionsOf(h, 2)]).toEqual(["q1 a1 q2b a2b", { at: 0, count: 2 }, { at: 1, count: 2 }]);
  expect(texts(showVersion(h, 2, 0))).toBe("q1 a1 q2 a2");
  expect(texts(showVersion(h, 0, 1))).toBe("q1b a1b q3 a3");
  expect(texts(showVersion(h, 0, 0))).toBe(texts(h)); // the one shown already
  expect(first).toEqual([...turn("q1", "a1"), ...turn("q2", "a2")]);
});
