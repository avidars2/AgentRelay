import { expect, test } from "vitest";
import { canCompare, textChanges } from "./text-changes";

test("only the lines that differ are listed, in the order of the text", () => {
  expect(textChanges("one\n\ntwo\nthree", "one\nTWO\nthree\nfour")).toEqual({ same: 2, changes: [
    { kind: "removed", text: "two" }, { kind: "added", text: "TWO" }, { kind: "added", text: "four" }] });
});

test("a change of empty lines and outer spaces alone lists nothing", () => {
  expect(textChanges("one\ntwo", " one\n\n\ntwo ")).toEqual({ same: 2, changes: [] });
});

test("a line that is there twice is counted twice", () => {
  expect(textChanges("one\none", "one").changes).toEqual([{ kind: "removed", text: "one" }]);
  expect(textChanges("", "one").changes).toEqual([{ kind: "added", text: "one" }]);
});

test("texts over the longest role prompt, or of more than 1,000 lines, are not compared", () => {
  const lines = (count: number) => Array.from({ length: count }, () => "x").join("\n");
  expect([canCompare("x".repeat(10_000), lines(1_000)), canCompare("x".repeat(10_001), "x"), canCompare("x", "x".repeat(10_001)),
    canCompare(lines(1_001), "x"), canCompare("x", lines(1_001))]).toEqual([true, false, false, false, false]);
});
