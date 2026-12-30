import { describe, expect, it } from "vitest";
import { readStates, stateCode, stateName } from "./us-states";

describe("stateCode", () => {
  it("reads a code or a name, and nothing else", () => {
    expect(["NV", "nv", " Nevada ", "west virginia"].map(stateCode)).toEqual(["NV", "NV", "NV", "WV"]);
    expect(["Ontario", "", "XX", "constructor"].map(stateCode)).toEqual([null, null, null, null]);
    expect(stateName("NV")).toBe("Nevada");
  });
});

describe("readStates", () => {
  it("tells an address with a ZIP code from a state only named", () => {
    expect(readStates("100 Example Way, Decatur, IL 62526-1234. We also serve Nevada and Reno, NV.")).toEqual({ addresses: ["IL"], named: ["IL", "NV"] });
    expect(readStates("Example City, Illinois 62526").addresses).toEqual(["IL"]);
    expect(readStates("Charleston, West Virginia 25301")).toEqual({ addresses: ["WV"], named: ["WV"] });
  });

  it("reads no state from ordinary words, codes or a drop-down of states", () => {
    expect(readStates("OK 12345678, call us OR write IN English. Model CA-12345")).toEqual({ addresses: [], named: [] });
    expect(readStates("Alabama Alaska Arizona Arkansas California Colorado Connecticut Delaware Florida Nevada").named).toEqual([]);
  });
});
