import { describe, expect, it } from "vitest";
import { DISCOVERY_LIMITS } from "./limits";
import { decodeCloudflareEmail, extractContactChannels, extractPageText, pageDate, type PageEmail, unscrambled } from "./page-text";

const { sizes } = DISCOVERY_LIMITS;
const PAGE = "https://acme.example/contact";

/** The page's emails as `value foundAs` pairs, in order. */
const emailsOf = (html: string) => extractPageText(html, PAGE).emails.map((email) => [email.value, email.foundAs]);
const textOf = (html: string) => extractPageText(html, PAGE).text;

/**
 * Cloudflare's encoding of `jane.doe@acme.example` with the key 0x4b: the first byte is the key,
 * each byte after it is a byte of the address XOR the key. Made with Cloudflare's own scheme.
 */
const CF_JANE = "4b212a252e652f242e0b2a28262e652e332a263b272e";
/** `info@acme.example` with the key 0x12. */
const CF_INFO = "127b7c747d5273717f773c776a737f627e77";

describe("visible emails", () => {
  it("finds an email written in the page's text, with the text around it", () => {
    const { text, emails } = extractPageText("<main><h2>Jane Doe</h2><p>Owner. Write to jane@acme.example any time.</p></main>", PAGE);
    expect(text).toBe("Jane Doe Owner. Write to jane@acme.example any time.");
    expect(emails).toEqual<PageEmail[]>([{ value: "jane@acme.example", foundAs: "text", context: "Jane Doe Owner. Write to jane@acme.example any time." }]);
  });

  it("reads a ROT13 address as the page's script shows it", () => {
    const scrambled = `<p>Email <a href="javascript:obfuscateEmail('Vasb@rknzcyr.pbz')">Vasb@rknzcyr.pbz</a> or <a href="mailto:fnyrf@rknzcyr.arg">us</a></p>`;
    expect(emailsOf(scrambled)).toEqual([["Info@example.com", "text"], ["sales@example.net", "mailto"]]);
    expect(textOf(scrambled)).toBe("Email Info@example.com or us");
  });

  it("keeps a link or button apart from the words right beside it", () => {
    const html = `<a href="mailto:hr@acme.example">hr@acme.example</a><a href="/values">Our values</a>`;
    expect(textOf(html)).toBe("hr@acme.example Our values");
    expect(emailsOf(html)).toEqual([["hr@acme.example", "text"], ["hr@acme.example", "mailto"]]);
    expect(textOf(`<button>Email</button><a>jane@acme.example</a>, or (<a>call</a>)`)).toBe("Email jane@acme.example, or (call)");
    expect(extractContactChannels(`<a href="tel:6025550142">602-555-0142</a><a>24 hours</a>`, PAGE).phones.map((phone) => phone.value)).toEqual(["602-555-0142"]);
  });

  it("changes no real address, and no other word", () => {
    for (const text of ["jane@acme.example", "info@example.com", "bets@lucky.bet", "Vasb rknzcyr.pbz"]) expect(unscrambled(text)).toBe(text);
  });

  it("keeps the email as written, and the end of a sentence out of it", () => {
    expect(emailsOf("<p>Email Jane.Doe@Acme.example.</p>")).toEqual([["Jane.Doe@Acme.example", "text"]]);
  });

  it("finds an email split by inline tags and invisible characters", () => {
    expect(emailsOf("<p>jane<span>@</span><b>acme</b>.exa​mple</p>")).toEqual([["jane@acme.example", "text"]]);
  });

  it("separates blocks, so text in two paragraphs never joins into one email", () => {
    expect(textOf("<p>Call jane</p><p>@acme.example</p>")).toBe("Call jane @acme.example");
    expect(emailsOf("<div>jane</div><div>@acme.example</div>")).toEqual([]);
  });

  it("finds several emails, in page order", () => {
    expect(emailsOf("<p>sales@acme.example</p><p>Owner: jane@acme.example</p>")).toEqual([
      ["sales@acme.example", "text"],
      ["jane@acme.example", "text"],
    ]);
  });

  it("ignores things that only look like emails", () => {
    expect(emailsOf("<p>@acme.example, jane@, jane@acme, jane@@acme.example, a@b.c</p>")).toEqual([]);
  });
});

describe("hidden text is never read", () => {
  it.each([
    ["an HTML comment", "<!-- jane@acme.example -->"],
    ["a hidden div", "<div hidden>jane@acme.example</div>"],
    ["a hidden attribute with a value", '<div hidden="until-found">jane@acme.example</div>'],
    ["an aria-hidden element", '<span aria-hidden="true">jane@acme.example</span>'],
    ["aria-hidden in another case", '<span aria-hidden=" TRUE ">jane@acme.example</span>'],
    ["display:none", '<div style="display:none">jane@acme.example</div>'],
    ["display: none with spaces and !important", '<div style="color: red; DISPLAY : none !important">jane@acme.example</div>'],
    ["visibility:hidden", '<p style="visibility: hidden">jane@acme.example</p>'],
    ["visibility:collapse", '<p style="visibility:collapse">jane@acme.example</p>'],
    ["a hidden input", '<input type="hidden" value="jane@acme.example">'],
    ["a script", '<script>var email = "jane@acme.example";</script>'],
    ["JSON-LD", '<script type="application/ld+json">{"email":"jane@acme.example"}</script>'],
    ["a style", "<style>/* jane@acme.example */ p { color: red }</style>"],
    ["noscript", "<noscript>jane@acme.example</noscript>"],
    ["a template", "<template><p>jane@acme.example</p></template>"],
    ["an svg", "<svg><text>jane@acme.example</text></svg>"],
    ["the head", "<head><title>jane@acme.example</title><meta content='jane@acme.example'></head>"],
    ["an iframe's fallback", "<iframe>jane@acme.example</iframe>"],
    ["a mailto link inside a hidden element", '<div style="display:none"><a href="mailto:jane@acme.example">Email</a></div>'],
    ["a Cloudflare code inside a hidden element", `<div hidden><a class="__cf_email__" data-cfemail="${CF_JANE}">[email&#160;protected]</a></div>`],
    ["a written-out email inside an aria-hidden element", '<p aria-hidden="true">jane [at] acme [dot] example</p>'],
    ["an attribute value", '<img alt="jane@acme.example" title="jane@acme.example" src="x.png">'],
  ])("not in %s", (_name, hidden) => {
    const { text, emails } = extractPageText(`<body><p>Contact us.</p>${hidden}<p>Thanks.</p></body>`, PAGE);
    expect(emails).toEqual([]);
    expect(text).not.toContain("jane");
    expect(text).toBe("Contact us. Thanks.");
  });

  it("drops everything inside a hidden element, however deep", () => {
    expect(textOf("<div hidden><div><div><p>secret</p></div></div></div><p>shown</p>")).toBe("shown");
  });

  it("still reads elements that are only styled, not hidden", () => {
    expect(emailsOf('<p style="display: block; color: gray">jane@acme.example</p>')).toEqual([["jane@acme.example", "text"]]);
    expect(emailsOf('<p aria-hidden="false">jane@acme.example</p>')).toEqual([["jane@acme.example", "text"]]);
  });

  it("ignores a script's text, and keeps the visible text around it", () => {
    const { text } = extractPageText("<p>Before</p><script>document.write('jane@acme.example')</script><p>After</p>", PAGE);
    expect(text).toBe("Before After");
  });
});

describe("Cloudflare email protection", () => {
  it("decodes a data-cfemail code", () => {
    expect(decodeCloudflareEmail(CF_JANE)).toBe("jane.doe@acme.example");
    expect(decodeCloudflareEmail(CF_INFO)).toBe("info@acme.example");
  });

  it("returns null for anything that isn't a code for an email", () => {
    for (const code of ["", "4b", "4b2", "zz2a", "4b212a252e", "ff".repeat(400)]) expect(decodeCloudflareEmail(code)).toBeNull();
  });

  it("finds the decoded email in place of [email protected], with its context", () => {
    const html = `<p>Jane Doe, Owner: <a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="${CF_JANE}">[email&#160;protected]</a></p>`;
    const { text, emails } = extractPageText(html, PAGE);
    expect(text).toBe("Jane Doe, Owner: jane.doe@acme.example");
    expect(emails).toEqual([{ value: "jane.doe@acme.example", foundAs: "cloudflare", context: "Jane Doe, Owner: jane.doe@acme.example" }]);
  });

  it("decodes a protected link (/cdn-cgi/l/email-protection#code), once even with a code inside it", () => {
    const html = `<p>Write to <a href="/cdn-cgi/l/email-protection#${CF_INFO}"><span class="__cf_email__" data-cfemail="${CF_INFO}">[email&#160;protected]</span></a> today.</p>`;
    expect(emailsOf(html)).toEqual([["info@acme.example", "cloudflare"]]);
    expect(textOf(html)).toBe("Write to info@acme.example today.");
  });

  it("reads a protected link as an address on the page's own site", () => {
    expect(emailsOf(`<a href="https://acme.example/cdn-cgi/l/email-protection#${CF_INFO}">Email</a>`)).toEqual([["info@acme.example", "cloudflare"]]);
    expect(emailsOf(`<a href="/other/path#${CF_INFO}">Email</a>`)).toEqual([]);
  });

  it("never counts a decoded address as plain text on the page", () => {
    const html = `<p>Mail<span data-cfemail="${CF_INFO}">[email&#160;protected]</span></p>`;
    expect(emailsOf(html)).toEqual([["info@acme.example", "cloudflare"]]);
  });

  it("leaves a broken code alone", () => {
    expect(textOf('<p>Email: <span data-cfemail="nothex">[email&#160;protected]</span></p>')).toBe("Email: [email protected]");
    expect(emailsOf('<span data-cfemail="nothex">[email&#160;protected]</span>')).toEqual([]);
  });
});

describe("mailto: links", () => {
  it("finds the address of a mailto link, with the link's text as context", () => {
    const { emails } = extractPageText('<p>Jane Doe, Owner. <a href="mailto:jane@acme.example">Email Jane</a></p>', PAGE);
    expect(emails).toEqual([{ value: "jane@acme.example", foundAs: "mailto", context: "Jane Doe, Owner. Email Jane" }]);
  });

  it("drops the subject and other parameters, decodes percent-encoding and reads several addresses", () => {
    expect(emailsOf('<a href="MAILTO:jane%40acme.example,sales@acme.example?subject=Hi&cc=boss@acme.example">Write</a>')).toEqual([
      ["jane@acme.example", "mailto"],
      ["sales@acme.example", "mailto"],
    ]);
  });

  it("gives both forms when the link's text is the email too", () => {
    expect(emailsOf('<a href="mailto:jane@acme.example">jane@acme.example</a>')).toEqual([
      ["jane@acme.example", "text"],
      ["jane@acme.example", "mailto"],
    ]);
  });

  it("ignores a mailto with no valid address, and links that aren't mailto", () => {
    expect(emailsOf('<a href="mailto:">Email</a><a href="mailto:%E0%A4%A">x</a><a href="https://acme.example/jane@acme">y</a>')).toEqual([]);
  });

  it("finds a mailto link with no text, using the text around it", () => {
    expect(extractPageText('<p>Jane Doe <a href="mailto:jane@acme.example"><img src="mail.png"></a> Owner</p>', PAGE).emails).toEqual([
      { value: "jane@acme.example", foundAs: "mailto", context: "Jane Doe Owner" },
    ]);
  });
});

describe("written-out emails", () => {
  it.each([
    ["jane [at] acme [dot] example", "jane@acme.example"],
    ["jane[at]acme[dot]example", "jane@acme.example"],
    ["jane (at) acme (dot) example", "jane@acme.example"],
    ["jane (at) acme.example", "jane@acme.example"],
    ["jane {at} acme {dot} example", "jane@acme.example"],
    ["jane [AT] mail [DOT] acme [DOT] example", "jane@mail.acme.example"],
    ["jane.doe [at] acme.example", "jane.doe@acme.example"],
    ["jane at acme dot example", "jane@acme.example"],
    ["jane at mail dot acme dot example", "jane@mail.acme.example"],
  ])("%s", (written, value) => {
    expect(emailsOf(`<p>Contact: ${written}.</p>`)).toEqual([[value, "at_pattern"]]);
  });

  it("keeps the text around a written-out email", () => {
    expect(extractPageText("<p>Jane Doe, Owner: jane [at] acme [dot] example</p>", PAGE).emails[0].context).toBe(
      "Jane Doe, Owner: jane [at] acme [dot] example",
    );
  });

  it.each([
    "We are at home all day.",
    "Meet us at acme for lunch.",
    "Look at acme.example for more.",
    "Prices at acme dot 5.",
    "jane at acme dot",
  ])("only counts what clearly forms an address: not %j", (sentence) => {
    expect(emailsOf(`<p>${sentence}</p>`)).toEqual([]);
  });
});

describe("entities", () => {
  it("decodes named and numeric entities, in text and in links", () => {
    const { text, emails } = extractPageText('<p>Smith &amp; Sons: jane&#64;acme&period;example &mdash; <a href="mailto:sales&#x40;acme.example">x</a></p>', PAGE);
    expect(text).toBe("Smith & Sons: jane@acme.example — x");
    expect(emails.map((email) => [email.value, email.foundAs])).toEqual([
      ["jane@acme.example", "text"],
      ["sales@acme.example", "mailto"],
    ]);
  });

  it("turns non-breaking spaces into spaces", () => {
    expect(textOf("<p>Jane&nbsp;&nbsp;Doe</p>")).toBe("Jane Doe");
  });
});

describe("context", () => {
  it("holds the person's name near the email", () => {
    const filler = "Our team has served the valley since 1990. ".repeat(30);
    const html = `<p>${filler}</p><div class="card"><h3>Maria Lopez</h3><p>Operations Manager</p><p>maria.lopez@acme.example</p></div><p>${filler}</p>`;
    const [email] = extractPageText(html, PAGE).emails;
    expect(email.value).toBe("maria.lopez@acme.example");
    expect(email.context).toContain("Maria Lopez Operations Manager maria.lopez@acme.example");
    expect(email.context.length).toBeLessThanOrEqual(sizes.contextChars);
  });

  it("is capped, centred on the email, and never starts or ends with half a word", () => {
    const words = Array.from({ length: 400 }, (_, index) => `word${index}`).join(" ");
    const [email] = extractPageText(`<p>${words} jane@acme.example ${words}</p>`, PAGE).emails;
    expect(email.context.length).toBeLessThanOrEqual(sizes.contextChars);
    expect(email.context).toContain("jane@acme.example");
    const parts = email.context.split(" ");
    expect(parts[0]).toMatch(/^word\d+$/);
    expect(parts.at(-1)).toMatch(/^word\d+$/);
    // Roughly as much text before the email as after it.
    const [before, after] = email.context.split("jane@acme.example");
    expect(Math.abs(before.length - after.length)).toBeLessThan(20);
  });

  it("uses the room on one side when the email is near the start", () => {
    const words = Array.from({ length: 400 }, (_, index) => `word${index}`).join(" ");
    const [email] = extractPageText(`<p>Hi jane@acme.example ${words}</p>`, PAGE).emails;
    expect(email.context.startsWith("Hi jane@acme.example word0")).toBe(true);
    expect(email.context.length).toBeGreaterThan(sizes.contextChars - 20);
  });

  it("gives one entry per email, form and context: the same email far apart is listed twice, with the same context once", () => {
    const filler = "More about our work. ".repeat(40);
    expect(emailsOf(`<p>jane@acme.example</p><p>${filler}</p><footer>Contact jane@acme.example</footer>`)).toEqual([
      ["jane@acme.example", "text"],
      ["jane@acme.example", "text"],
    ]);
    expect(emailsOf("<p>jane@acme.example</p><footer>Contact jane@acme.example</footer>")).toEqual([["jane@acme.example", "text"]]);
    expect(emailsOf('<a href="mailto:jane@acme.example,jane@acme.example">x</a>')).toEqual([["jane@acme.example", "mailto"]]);
  });
});

describe("caps and odd input", () => {
  it(`caps the text at ${sizes.pageTextChars} characters, but still finds emails past the cap`, () => {
    const long = "a ".repeat(sizes.pageTextChars);
    const { text, emails } = extractPageText(`<p>${long}</p><p>late@acme.example</p>`, PAGE);
    expect(text.length).toBeLessThanOrEqual(sizes.pageTextChars);
    expect(emails.map((email) => email.value)).toEqual(["late@acme.example"]);
  });

  it(`gives at most ${sizes.emailsPerPage} emails`, () => {
    const html = Array.from({ length: sizes.emailsPerPage + 10 }, (_, index) => `<p>person${index}@acme.example</p>`).join("");
    const { emails } = extractPageText(html, PAGE);
    expect(emails).toHaveLength(sizes.emailsPerPage);
    expect(emails[0].value).toBe("person0@acme.example");
  });

  it("collapses whitespace", () => {
    expect(textOf("<p>  Jane \n\n\t Doe  </p>\n\n<p>Owner</p>")).toBe("Jane Doe Owner");
  });

  it("reads broken HTML as a browser does", () => {
    expect(textOf("<p>Jane <b>Doe<p>Owner</i> jane@acme.example")).toBe("Jane Doe Owner jane@acme.example");
    expect(textOf("<p>Unclosed comment <!-- jane@acme.example")).toBe("Unclosed comment");
  });

  it("reads a plain text page", () => {
    expect(extractPageText("Email: jane@acme.example", PAGE)).toMatchObject({ text: "Email: jane@acme.example", emails: [{ value: "jane@acme.example", foundAs: "text" }] });
  });

  it("never throws: empty, odd and huge input, and a bad page address", () => {
    expect(extractPageText("", PAGE)).toEqual({ text: "", emails: [] });
    expect(extractPageText(undefined as unknown as string, "not a url")).toEqual({ text: "", emails: [] });
    expect(extractPageText(`<a href="/cdn-cgi/l/email-protection#${CF_INFO}">x</a>`, "not a url").emails).toEqual([]);
    const deep = "<div>".repeat(20_000) + "jane@acme.example" + "</div>".repeat(20_000);
    expect(extractPageText(deep, PAGE).emails.map((email) => email.value)).toEqual(["jane@acme.example"]);
  });

  it("stays fast on text built to slow down the email search", () => {
    const hostile = `${"a".repeat(200_000)} ${"a.".repeat(50_000)} ${"x [at] ".repeat(20_000)} ${"a at a dot ".repeat(20_000)}`;
    const started = performance.now();
    extractPageText(`<p>${hostile}</p>`, PAGE);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("extractContactChannels (TR-64)", () => {
  const channels = (html: string) => extractContactChannels(html, PAGE);

  it("finds a contact form with a text box, and its text as the context", () => {
    const { form } = channels('<main><h1>Contact</h1><form action="/send"><label>Your message</label><textarea name="m"></textarea><button>Send</button></form></main>');
    expect(form).not.toBeNull();
    expect(form?.context).toContain("Your message");
  });

  it.each([
    ["a site search (its action)", '<form action="/en-IN/Search" method="get"><input type="text" name="q"><button>Go</button></form>'],
    ["a site search (role)", '<form role="search"><textarea name="q"></textarea></form>'],
    ["a search action, even with a message box", '<form action="/site-search?x=1"><textarea></textarea></form>'],
    ["a newsletter signup (an email box only)", '<form action="/subscribe"><label>Your email</label><input type="email"><button>Sign up</button></form>'],
    ["a page-wide wrapper form with text inputs only (ASP.NET)", '<form method="post" action="./c937" id="form1"><input type="text" name="search"><p>Our offices</p></form>'],
  ])("ignores %s: a contact form needs a message box (TR-68 real-web check)", (_name, html) => {
    expect(channels(html).form).toBeNull();
  });

  it("finds a contact form inside a page-wide wrapper form when it has a message box", () => {
    const { form } = channels('<form id="form1" action="./x"><h2>Contact us</h2><label>Message<textarea></textarea></label></form>');
    expect(form?.context).toContain("Contact us");
  });

  it("ignores a form with no box to type in (a search button), and a hidden form", () => {
    expect(channels('<form><input type="hidden" name="x"><button>Go</button></form>').form).toBeNull();
    expect(channels('<form style="display:none"><textarea></textarea></form>').form).toBeNull();
    expect(channels('<form hidden><input type="email"></form>').form).toBeNull();
  });

  it("finds phones in tel: links (as the page writes them) and in the text, each once", () => {
    const { phones } = channels('<p>Call <a href="tel:+16025550142">(602) 555-0142</a> or 480.555.0199.</p><footer>Office: 602-555-0142</footer>');
    expect(phones.map((phone) => phone.value)).toEqual(["(602) 555-0142", "480.555.0199"]);
    expect(phones[0].context).toContain("Call");
  });

  it.each([
    ["a fax on its own line", '<p>Phone: <a href="tel:6025550142">(602) 555-0142</a><br>Fax: (602) 555-0199</p>', ["(602) 555-0142"]],
    ["a fax on the same line", "<p>Phone: (602)555-0142 \u2022 Fax: (602)555-0199 Mailing address</p>", ["(602)555-0142"]],
    ["a linked fax", '<p>Fax <a href="tel:6025550199">602-555-0199</a></p>', []],
    ["short labels", "<p>P: 602-555-0142 F: 602-555-0199</p>", ["602-555-0142"]],
    ["Fax No.", "<p>Fax No. 602-555-0199</p>", []],
    ["the label after the number", "<p>602-555-0142 (office), 602-555-0199 (fax)</p>", ["602-555-0142"]],
    ["a phone before a fax", "<p>602-555-0142 Fax 602-555-0199</p>", ["602-555-0142"]],
    ["bars between label and number", "<p>Phone | (602) 555-0142 Fax | (602) 555-0199 CONTACT US</p>", ["(602) 555-0142"]],
    ["the fax first, each with its label after", "<p>602-555-0199 (fax) 602-555-0142 (office)</p>", ["602-555-0142"]],
    ["the fax first, a comma between", "<p>602-555-0199 fax, 602-555-0142 office</p>", ["602-555-0142"]],
    ["one number for both", "<p>Phone/Fax: 602-555-0142</p><p>Tel & Fax: 602-555-0143</p>", ["602-555-0142", "602-555-0143"]],
    ["a fax listed first, then as the phone", "<p>Fax: 602-555-0142</p><p>Phone: 602-555-0142</p>", ["602-555-0142"]],
    ["a word that ends in fax", "<p>Halifax: 602-555-0142</p>", ["602-555-0142"]],
  ])("never offers a fax as a phone: %s", (_, html, expected) => {
    expect(channels(html).phones.map((phone) => phone.value)).toEqual(expected);
  });

  it("doesn't take a long number or a date for a phone", () => {
    expect(channels("<p>Order 1234567890123 on 2026-12-17.</p>").phones).toEqual([]);
  });

  it("ignores phones in hidden elements and scripts", () => {
    expect(channels('<div style="display:none">602-555-0142</div><script>var t="602-555-0143"</script>').phones).toEqual([]);
  });

  it("keeps up to sizes.phonesPerPage phones", () => {
    const many = Array.from({ length: sizes.phonesPerPage + 3 }, (_, index) => `<p>602-555-${String(1000 + index)}</p>`).join("");
    expect(channels(many).phones).toHaveLength(sizes.phonesPerPage);
  });

  it("finds contact-page links by their words, resolved and without the #part, each once", () => {
    const { links } = channels(
      '<nav><a href="/about">About us</a><a href="/staff#top">Our people</a><a href="/staff">Staff</a><a href="/pricing">Pricing</a><a href="mailto:a@acme.example">Contact</a><a href="https://acme.example/locations/mesa">Mesa</a></nav>',
    );
    expect(links).toEqual(["https://acme.example/about", "https://acme.example/staff", "https://acme.example/locations/mesa"]);
  });

  it("keeps up to sizes.contactLinksPerPage links", () => {
    const many = Array.from({ length: sizes.contactLinksPerPage + 3 }, (_, index) => `<a href="/office-${index}">Office</a>`).join("");
    expect(channels(many).links).toHaveLength(sizes.contactLinksPerPage);
  });

  it("never throws on broken HTML", () => {
    expect(() => channels("<form><textarea><a href='tel:")).not.toThrow();
    expect(channels("")).toEqual({ form: null, phones: [], links: [] });
  });
});

describe("pageDate", () => {
  const NOW = "2026-12-25T12:00:00Z";
  const notice = '<meta property="article:modified_time" content="Thu, 02/08/2018"><time datetime="2017-01-22T11:39:00Z">January 22, 2017</time><time datetime="2018-02-08T10:22:00Z">February 8, 2018</time>';

  it.each(["2017-01-22", "2018-02-08"])("keeps the reported date the page writes (%s)", (date) => {
    expect(pageDate(notice, date, NOW)).toBe(date);
  });

  it.each(["<p>Jan. 5, 2020</p>", "<p>5 January 2020</p>", "<p>1/5/2020</p>", "<p>01/05/20</p>", "<p>2020-01-05</p>", "<p>January 5th, 2020</p>"])("knows a date in %s", (html) => {
    expect(pageDate(`${html}<time datetime="2024-01-01">New Year</time>`, "2020-01-05", NOW)).toBe("2020-01-05");
  });

  it("takes the page's newest date, never a future one, over a reported date it doesn't write", () => {
    expect(pageDate(notice, "2018-03-15", NOW)).toBe("2018-02-08");
    expect(pageDate(`${notice}<time datetime="2027-05-01">An event</time>`, "2018-03-15", NOW)).toBe("2018-02-08");
    expect(pageDate('<script type="application/ld+json">{"datePublished": "2021-06-01"}</script>', "2018-03-15", NOW)).toBe("2021-06-01");
  });

  it("keeps the reported date when the page gives none, and never dates an undated report", () => {
    expect(pageDate("<p>Hello</p>", "2018-03-15", NOW)).toBe("2018-03-15");
    expect(pageDate(notice, "unknown", NOW)).toBe("unknown");
  });
});
