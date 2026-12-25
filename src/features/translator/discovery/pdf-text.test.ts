import { describe, expect, it, vi } from "vitest";
import { extractPageText } from "./page-text";
import { readPdf } from "./pdf-text";

vi.mock("server-only", () => ({}));

/** A one-page PDF showing `lines`, built here so no real document is in the repo. */
function pdfOf(lines: readonly string[]): Uint8Array {
  const text = lines.map((line, index) => `BT /F1 12 Tf 72 ${700 - index * 20} Td (${line}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const at = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const start = body.length;
  body += `xref\n0 6\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return new TextEncoder().encode(body);
}

describe("readPdf", () => {
  it("gives a PDF's text as HTML the page checks read, escaped", async () => {
    const html = await readPdf(pdfOf(["Dana Ruiz, Owner: dana@acme.example", "Beans <b> & rice"]), () => false);
    expect(html).toContain("&lt;b&gt; &amp; rice");
    const { text, emails } = extractPageText(html ?? "", "https://acme.example/list.pdf");
    expect(text).toContain("Dana Ruiz, Owner");
    expect(emails.map((email) => email.value)).toEqual(["dana@acme.example"]);
  });
});
