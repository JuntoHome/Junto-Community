import { describe, expect, it } from "vitest";
import { FIT_GAP, FIT_MIN_HEIGHT, fitHeight } from "./use-fit-to-viewport";

describe("fitHeight", () => {
  it("runs from where the card starts to just above the bottom of the window", () => {
    // A 960-pixel window, the card starting 265 pixels down: it ends FIT_GAP above the bottom.
    expect(fitHeight(960, 265)).toBe(960 - 265 - FIT_GAP);
    expect(fitHeight(900, 209.6)).toBe(Math.floor(900 - 209.6 - FIT_GAP));
  });

  it("never goes below the minimum, so the chat stays usable on a short screen", () => {
    expect(fitHeight(600, 300)).toBe(FIT_MIN_HEIGHT);
    expect(fitHeight(600, 300, { min: 200 })).toBe(280);
  });

  it("takes another gap", () => {
    expect(fitHeight(1000, 200, { gap: 0 })).toBe(800);
  });
});
