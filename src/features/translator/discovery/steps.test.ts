import { describe, expect, it } from "vitest";
import { DISCOVERY_LIMITS } from "./limits";
import { RESEARCH_STAGES } from "./schema";
import { businessDomain, EMPTY_QUERY_CONTEXT, nextBestQueries, RESEARCH_STEPS, stepFor, type QueryContext } from "./steps";
import type { DiscoveryInput } from "./types";

/** The research steps and their exact queries (TR-62). */

const SAGUARO: DiscoveryInput = {
  company: "Saguaro Metal Works",
  city: "Phoenix",
  state: "AZ",
  website: "https://saguaro-metal.example",
  contactName: "Dana Ruiz",
  contactTitle: "Owner",
};

const queries = (stage: (typeof RESEARCH_STAGES)[number], input: DiscoveryInput = SAGUARO, context: QueryContext = EMPTY_QUERY_CONTEXT) =>
  stepFor(stage).buildQueries(input, context);

const allQueries = (input: DiscoveryInput, context: QueryContext = EMPTY_QUERY_CONTEXT) =>
  RESEARCH_STEPS.flatMap((step) => step.buildQueries(input, context));

describe("RESEARCH_STEPS", () => {
  it("holds the six steps in the roadmap's order", () => {
    expect(RESEARCH_STEPS.map((step) => step.stage)).toEqual([
      "website",
      "email_trail",
      "business_profiles",
      "professional_ecosystem",
      "public_records",
      "historical",
    ]);
    expect(RESEARCH_STEPS.map((step) => step.stage)).toEqual([...RESEARCH_STAGES]);
  });

  it("labels each step for the progress line", () => {
    expect(RESEARCH_STEPS.map((step) => step.label)).toEqual([
      "Company website",
      "Email trail",
      "Business profiles",
      "Professional ecosystem",
      "Public records",
      "Historical sources",
    ]);
  });

  it("is frozen, and stepFor gives the same step", () => {
    expect(Object.isFrozen(RESEARCH_STEPS)).toBe(true);
    for (const step of RESEARCH_STEPS) {
      expect(Object.isFrozen(step)).toBe(true);
      expect(stepFor(step.stage)).toEqual(step);
    }
  });

  it("writes the exact queries for each step", () => {
    expect(queries("website")).toEqual([
      "site:saguaro-metal.example contact",
      "site:saguaro-metal.example team",
      'site:saguaro-metal.example "Dana Ruiz"',
    ]);
    expect(queries("email_trail")).toEqual([
      '"@saguaro-metal.example" email',
      '"Saguaro Metal Works" email',
      '"Dana Ruiz" "saguaro-metal.example"',
    ]);
    expect(queries("business_profiles")).toEqual(['"Saguaro Metal Works" Phoenix AZ contact']);
    expect(queries("professional_ecosystem")).toEqual(['"Saguaro Metal Works" chamber OR directory OR member']);
    expect(queries("public_records")).toEqual(['"Saguaro Metal Works" AZ business']);
    expect(queries("historical")).toEqual(['"Dana Ruiz" "Saguaro Metal Works"']);
  });
});

describe("the domain query (T03)", () => {
  it('is exactly "@saguaro-metal.example" email, with the quotes and the @ intact', () => {
    expect(queries("email_trail")[0]).toBe('"@saguaro-metal.example" email');
  });

  it("is never filtered by the person's name", () => {
    const domainQueries = allQueries(SAGUARO).filter((query) => query.includes('"@'));
    expect(domainQueries).toEqual(['"@saguaro-metal.example" email']);
    for (const query of domainQueries) {
      expect(query).not.toContain("Dana");
      expect(query).not.toContain("Ruiz");
    }
  });

  it("uses the registrable domain, so www. is dropped", () => {
    const www = { ...SAGUARO, website: "https://www.saguaro-metal.example" };
    expect(businessDomain(www)).toBe("saguaro-metal.example");
    expect(queries("email_trail", www)[0]).toBe('"@saguaro-metal.example" email');
    expect(queries("website", www)[0]).toBe("site:saguaro-metal.example contact");
  });

  it("keeps the company's own domain on step 1 as an allowed domain, an extra only", () => {
    expect(stepFor("website").allowedDomains(SAGUARO)).toEqual(["saguaro-metal.example"]);
    for (const stage of RESEARCH_STAGES.filter((stage) => stage !== "website")) {
      expect(stepFor(stage).allowedDomains(SAGUARO)).toBeUndefined();
    }
  });
});

describe("missing values", () => {
  it("skips every domain query when there is no website", () => {
    const noSite = { ...SAGUARO, website: null };
    expect(businessDomain(noSite)).toBeNull();
    // One query to find the site; it is never guessed.
    expect(queries("website", noSite)).toEqual(['"Saguaro Metal Works" Phoenix AZ official website']);
    expect(stepFor("website").allowedDomains(noSite)).toBeUndefined();
    expect(queries("email_trail", noSite)).toEqual(['"Saguaro Metal Works" email']);
  });

  it("skips the person's queries when there is no contact name (T03)", () => {
    const noName = { ...SAGUARO, contactName: null, contactTitle: null };
    expect(queries("website", noName)).toEqual(["site:saguaro-metal.example contact", "site:saguaro-metal.example team"]);
    expect(queries("email_trail", noName)).toEqual(['"@saguaro-metal.example" email', '"Saguaro Metal Works" email']);
    expect(queries("historical", noName)).toEqual([]);
  });

  it("leaves out a missing city or state", () => {
    expect(queries("business_profiles", { ...SAGUARO, city: null })).toEqual(['"Saguaro Metal Works" AZ contact']);
    expect(queries("business_profiles", { ...SAGUARO, state: null })).toEqual(['"Saguaro Metal Works" Phoenix contact']);
    expect(queries("public_records", { ...SAGUARO, state: null })).toEqual(['"Saguaro Metal Works" business']);
    expect(queries("professional_ecosystem", { ...SAGUARO, city: null, state: null })).toEqual([
      '"Saguaro Metal Works" chamber OR directory OR member',
    ]);
  });

  it("treats a value that is only quote marks as missing", () => {
    expect(queries("historical", { ...SAGUARO, contactName: '" "' })).toEqual([]);
  });

  it("never uses the contact title", () => {
    const title = "Unique Title Words";
    expect(allQueries({ ...SAGUARO, contactTitle: title }).some((query) => query.includes(title))).toBe(false);
  });
});

describe("values are made safe", () => {
  it("removes double quotes and backslashes from values", () => {
    const tricky = { ...SAGUARO, company: 'Saguaro "Best" Metal\\Works', contactName: "Dana “DJ” Ruiz" };
    expect(queries("email_trail", tricky)).toEqual([
      '"@saguaro-metal.example" email',
      '"Saguaro Best Metal Works" email',
      '"Dana DJ Ruiz" "saguaro-metal.example"',
    ]);
    for (const query of allQueries(tricky)) {
      expect(query).not.toContain("\\");
      expect(query.match(/"/g)?.length ?? 0).toSatisfy((count: number) => count % 2 === 0);
    }
  });

  it("collapses spaces and trims", () => {
    expect(queries("historical", { ...SAGUARO, contactName: "  Dana \t Ruiz " })).toEqual(['"Dana Ruiz" "Saguaro Metal Works"']);
  });

  it("skips a query longer than the cap rather than cutting it", () => {
    const max = DISCOVERY_LIMITS.sizes.queryChars;
    // The schema caps each field at 120, so no real query reaches the cap: this checks the guard itself.
    const long = { ...SAGUARO, company: "C".repeat(max) };
    for (const query of allQueries(long)) expect(query.length).toBeLessThanOrEqual(max);
    expect(queries("historical", long)).toEqual([]);
    expect(queries("email_trail", long)).toEqual(['"@saguaro-metal.example" email', '"Dana Ruiz" "saguaro-metal.example"']);
    const fits = { ...SAGUARO, company: "C".repeat(max - '"" email'.length) };
    expect(queries("email_trail", fits)[1]).toHaveLength(max);
  });

  it("keeps every query within the cap for the longest values the schema allows", () => {
    const { fieldChars, queryChars } = DISCOVERY_LIMITS.sizes;
    const longest = {
      company: "C".repeat(fieldChars),
      city: "Y".repeat(fieldChars),
      state: "S".repeat(fieldChars),
      website: `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(53)}.example`,
      contactName: "N".repeat(fieldChars),
      contactTitle: "T".repeat(fieldChars),
    };
    for (const step of RESEARCH_STEPS) {
      const list = step.buildQueries(longest, EMPTY_QUERY_CONTEXT);
      expect(list.length, step.stage).toBeGreaterThan(0);
      for (const query of list) expect(query.length).toBeLessThanOrEqual(queryChars);
    }
  });

  it("gives each query once", () => {
    for (const step of RESEARCH_STEPS) {
      const list = step.buildQueries(SAGUARO, { observedMailDomains: ["ocotillo-mail.example", "ocotillo-mail.example"] });
      expect(new Set(list).size).toBe(list.length);
    }
  });
});

describe("the context from earlier steps (T04)", () => {
  const OCOTILLO: DiscoveryInput = {
    company: "Ocotillo Agricultural Supply",
    city: "Casa Grande",
    state: "AZ",
    website: "https://ocotillo-ag.example",
    contactName: "Priya Shah",
    contactTitle: "Office Manager",
  };

  it("adds a domain query for an observed mail domain, after the step's own queries", () => {
    expect(queries("email_trail", OCOTILLO, { observedMailDomains: ["Ocotillo-Mail.example"] })).toEqual([
      '"@ocotillo-ag.example" email',
      '"Ocotillo Agricultural Supply" email',
      '"Priya Shah" "ocotillo-ag.example"',
      '"@ocotillo-mail.example" email',
    ]);
  });

  it("never puts a guessed or observed address in a query: anything that isn't a domain is dropped", () => {
    const context = {
      observedMailDomains: [
        "priya.shah@ocotillo-mail.example",
        "@ocotillo-mail.example",
        "ocotillo-mail.example/contact",
        'ocotillo-mail.example" OR "x',
        "localhost",
        "",
      ],
    };
    const all = allQueries(OCOTILLO, context);
    expect(all).toEqual(allQueries(OCOTILLO));
    expect(all.some((query) => /[a-z0-9._%+-]+@[a-z0-9.-]+/i.test(query))).toBe(false);
  });

  it("never adds the business's own domain twice", () => {
    expect(queries("email_trail", OCOTILLO, { observedMailDomains: ["ocotillo-ag.example"] })).toEqual(queries("email_trail", OCOTILLO));
  });

  it("uses only the email trail step for observed domains", () => {
    const context = { observedMailDomains: ["ocotillo-mail.example"] };
    for (const stage of RESEARCH_STAGES.filter((stage) => stage !== "email_trail")) {
      expect(queries(stage, OCOTILLO, context)).toEqual(queries(stage, OCOTILLO));
    }
  });
});

describe("nextBestQueries (TR-64)", () => {
  it("asks for other ways into the business, in a fixed order, each with its stage", () => {
    expect(nextBestQueries(SAGUARO)).toEqual([
      { stage: "website", query: 'site:saguaro-metal.example "contact us"' },
      { stage: "website", query: "site:saguaro-metal.example staff OR team OR leadership OR about" },
      { stage: "email_trail", query: '"@saguaro-metal.example" contact OR info OR office OR sales' },
      { stage: "business_profiles", query: '"Saguaro Metal Works" Phoenix AZ phone' },
      { stage: "business_profiles", query: '"Saguaro Metal Works" Phoenix AZ email' },
    ]);
  });

  it("never names the person", () => {
    for (const { query } of nextBestQueries(SAGUARO)) expect(query).not.toContain("Dana");
  });

  it("skips the site queries without a website, and keeps the rest", () => {
    expect(nextBestQueries({ ...SAGUARO, website: null }).map((entry) => entry.query)).toEqual([
      '"Saguaro Metal Works" Phoenix AZ phone',
      '"Saguaro Metal Works" Phoenix AZ email',
    ]);
  });

  it("leaves out a missing city, as the steps do", () => {
    expect(nextBestQueries({ ...SAGUARO, city: null }).map((entry) => entry.stage)).toEqual(["website", "website", "email_trail", "business_profiles", "business_profiles"]);
    expect(nextBestQueries({ ...SAGUARO, website: null, city: null }).map((entry) => entry.query)).toEqual(['"Saguaro Metal Works" AZ phone', '"Saguaro Metal Works" AZ email']);
  });

  it("is the same for the same input", () => {
    expect(nextBestQueries(SAGUARO)).toEqual(nextBestQueries({ ...SAGUARO }));
  });
});
