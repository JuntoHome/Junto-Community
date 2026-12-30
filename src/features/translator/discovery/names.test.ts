import { describe, expect, it } from "vitest";
import { companyNames, domainFitsCompany, domainStartsLikeCompany, firstPerson, personNames, searchName, splitContact, titleParts } from "./names";

/** Names as rows really hold them (2026-12-25). Every name is invented. */

describe("splitContact", () => {
  it("takes a job title off the name column", () => {
    expect(splitContact("Dana Ruiz, Managing Partner (founder)", null)).toEqual({ name: "Dana Ruiz", title: "Managing Partner" });
    expect(splitContact("Dana Ruiz - Owner", null)).toEqual({ name: "Dana Ruiz", title: "Owner" });
    expect(splitContact("Dana Ruiz (President)", null)).toEqual({ name: "Dana Ruiz", title: "President" });
  });

  it("reads past a nickname or family name in brackets", () => {
    expect(splitContact("Dana (Day) Ruiz, President", null)).toEqual({ name: "Dana Ruiz", title: "President" });
    expect(splitContact("Dana (Ortiz) Ruiz", null)).toEqual({ name: "Dana Ruiz", title: null });
    expect(splitContact("Ruiz (Owner) Dana", null)).toEqual({ name: "Ruiz (Owner) Dana", title: null });
  });

  it("keeps the title column when it has a value", () => {
    expect(splitContact("Dana Ruiz, Owner", "CEO")).toEqual({ name: "Dana Ruiz", title: "CEO" });
  });

  it("leaves a name alone when what follows isn't a job, or what comes before isn't a name", () => {
    for (const name of ["Ruiz, Dana", "Dana Ruiz, Jr.", "Dana Ruiz", "Owner, Dana Ruiz", "Ruiz (Owner)"]) {
      expect(splitContact(name, null), name).toEqual({ name, title: null });
    }
    expect(splitContact(null, "Owner")).toEqual({ name: null, title: "Owner" });
  });
});

describe("a person's names", () => {
  it("also without a middle initial or suffix, and with the usual short form", () => {
    expect(personNames("Michael A. Ortiz")).toEqual(["Michael A. Ortiz", "Michael Ortiz", "Mike Ortiz"]);
    expect(personNames("Dana Ruiz")).toEqual(["Dana Ruiz"]);
    expect(searchName("Dr. Michael A. Ortiz, Jr.")).toBe("Michael Ortiz");
  });

  it("splits a title into its parts", () => {
    expect(titleParts("CEO / President")).toEqual(["CEO / President", "CEO", "President"]);
  });
});

describe("a company's names", () => {
  it("each side of a slash, without its legal ending", () => {
    expect(companyNames("Agave Bakery Company, Inc.")).toEqual(["Agave Bakery Company"]);
    expect(companyNames("Desert Family Olive Oil / Omar Ruiz & Sons, LLC")).toEqual(["Desert Family Olive Oil", "Omar Ruiz & Sons"]);
    expect(companyNames("Acme / Ruiz")).toEqual(["Acme / Ruiz"]);
  });

  it("a domain fits only when it spells the name from its start", () => {
    for (const domain of ["desertgrainfoods.example", "desertgrain.example", "desert-grain-foods.example", "desertgrainandfoods.example"]) {
      expect(domainFitsCompany(domain, "Desert Grain & Foods, LLC"), domain).toBe(true);
    }
    for (const domain of ["desert.example", "grainfoods.example", "desertgrower.example"]) {
      expect(domainFitsCompany(domain, "Desert Grain & Foods, LLC"), domain).toBe(false);
    }
  });

  it("a domain that only starts like the name is worth a look, no more", () => {
    expect(domainStartsLikeCompany("acmemfg.example", "Acme Manufacturing")).toBe(true);
    expect(domainFitsCompany("acmemfg.example", "Acme Manufacturing")).toBe(false);
    expect(domainStartsLikeCompany("mixers.example", "Acme Manufacturing")).toBe(false);
  });
});

describe("names with notes after them (2026-12-30)", () => {
  it("a title ends where its sentence does", () => {
    expect(splitContact("Dana Ruiz, Owner (since May). Omar Webb, President, runs the plant", null)).toEqual({ name: "Dana Ruiz", title: "Owner" });
    expect(splitContact("Dana Ruiz, Owner; also on the board", null)).toEqual({ name: "Dana Ruiz", title: "Owner" });
    expect(splitContact("Dana Ruiz, Sr. Manager", null)).toEqual({ name: "Dana Ruiz", title: "Sr. Manager" });
  });

  it("the first of two whole names", () => {
    expect(firstPerson("Dana Ruiz and Omar Webb")).toBe("Dana Ruiz");
    expect(firstPerson("Dana Ruiz / Omar Webb")).toBe("Dana Ruiz");
    for (const name of ["Dana Ruiz", "Dana and Omar Ruiz", "Dana Anderson"]) expect(firstPerson(name)).toBe(name);
  });
});
