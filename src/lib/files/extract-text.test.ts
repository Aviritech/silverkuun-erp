import { describe, expect, it } from "vitest";
import { extractText } from "./extract-text";
import { reportToPdf } from "./pdf";
import { reportToXlsx } from "./xlsx";
import { createZip } from "./zip";

const bytes = (b: Buffer | string) => new Uint8Array(typeof b === "string" ? Buffer.from(b) : b);

describe("extractText", () => {
  it("reads the text inside a PDF", async () => {
    const pdf = reportToPdf(
      { columns: [{ key: "name", label: "Plan" }], rows: [{ name: "Kuun Exploit monthly rates" }] },
      { title: "Board paper", scope: "Abuja region", generated: "2026-12-04" },
    );
    const text = await extractText({ type: "application/pdf", bytes: bytes(pdf) });
    expect(text).toContain("Kuun Exploit monthly rates");
    expect(text).toContain("Board paper");
  });

  it("reads Word and Excel files", async () => {
    const docx = createZip([
      {
        name: "word/document.xml",
        data: '<w:document><w:body><w:p><w:r><w:t>Supplier contract</w:t></w:r></w:p><w:p><w:r><w:t>Tom &amp; Co</w:t></w:r></w:p></w:body></w:document>',
      },
    ]);
    expect(
      await extractText({ type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes: bytes(docx) }),
    ).toBe("Supplier contract Tom & Co");

    const xlsx = reportToXlsx(
      { columns: [{ key: "branch", label: "Branch" }], rows: [{ branch: "Ikeja" }] },
      { title: "Branch list", scope: "All" },
    );
    const text = await extractText({ type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: bytes(xlsx) });
    expect(text).toContain("Ikeja");
  });

  it("reads text and CSV, and gives nothing for images or broken files", async () => {
    expect(await extractText({ type: "text/csv", bytes: bytes("name,branch\nAda,  Ikeja\n") })).toBe("name,branch Ada, Ikeja");
    expect(await extractText({ type: "image/png", bytes: bytes("not read") })).toBe("");
    expect(await extractText({ type: "application/pdf", bytes: bytes("not a pdf") })).toBe("");
  });
});
