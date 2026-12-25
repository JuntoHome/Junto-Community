import { describe, expect, it } from "vitest";
import { contactText, isLongContact } from "./contact-text";

describe("contactText", () => {
  it("shows the file's name and title as they are", () => {
    expect(contactText("Dana Ruiz", "Owner")).toEqual({ name: "Dana Ruiz", detail: "Owner" });
    expect(contactText("Dana Ruiz, Jr.", "Owner")).toEqual({ name: "Dana Ruiz, Jr.", detail: "Owner" });
  });

  it("with no title, puts a role in the name cell under the name, losing no words", () => {
    expect(contactText("Dana Ruiz, President", null)).toEqual({ name: "Dana Ruiz", detail: "President" });
    expect(contactText("Dana Ruiz (owner), since 2020", null)).toEqual({ name: "Dana Ruiz", detail: "(owner), since 2020" });
  });

  it("keeps a bracket inside the name in it", () => {
    expect(contactText("Dana (Day) Ruiz, President", null)).toEqual({ name: "Dana (Day) Ruiz", detail: "President" });
    expect(contactText("Dana (Ortiz) Ruiz", null)).toEqual({ name: "Dana (Ortiz) Ruiz", detail: null });
  });

  it("keeps missing values missing", () => {
    expect(contactText("Dana Ruiz", null)).toEqual({ name: "Dana Ruiz", detail: null });
    expect(contactText(null, "Owner")).toEqual({ name: null, detail: "Owner" });
    expect(contactText(null, null)).toEqual({ name: null, detail: null });
  });

  it("only long text is cut", () => {
    expect(isLongContact({ name: "Dana Ruiz", detail: "President" })).toBe(false);
    expect(isLongContact({ name: "Dana Ruiz", detail: "President and head of operations since 2020" })).toBe(true);
  });
});
