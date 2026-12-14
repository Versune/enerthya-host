import { expect, it } from "vitest";
import { listNames } from "../src/list-names";

it("puts names in a sentence", () => {
  expect(listNames([])).toBe("");
  expect(listNames(["a"])).toBe("a");
  expect(listNames(["a", "b"])).toBe("a and b");
  expect(listNames(["a", "b", "c", "d"])).toBe("a, b, c and d");
  expect(listNames(["a", "b", "c", "d", "e"])).toBe("a, b, c and 2 more");
});
