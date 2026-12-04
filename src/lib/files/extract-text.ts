import { readXlsxRows } from "./xlsx";
import { readZip } from "./zip";

/** At most this much text is kept per file for the search index. */
export const MAX_INDEXED_CHARS = 100_000;

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_INDEXED_CHARS);
}

function decodeXmlText(xml: string): string {
  return xml
    .replace(/<w:tab\/>|<w:br\/>|<\/w:p>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  try {
    const { text } = await extractText(pdf, { mergePages: true });
    return text;
  } finally {
    // Frees the parsed document (the loading task owns it).
    await pdf.loadingTask?.destroy?.();
  }
}

function docxText(bytes: Buffer): string {
  const files = readZip(bytes);
  const parts = [...files.keys()].filter((name) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(name)).sort();
  return parts.map((name) => decodeXmlText(files.get(name)!.toString("utf8"))).join(" ");
}

/**
 * The words inside an uploaded file, for the document search index: PDF, Word (.docx), Excel (.xlsx), CSV and plain
 * text. Scanned PDFs and images have no text layer and give "", as do older .doc/.xls files. Never throws: a file
 * that can't be read is simply indexed by its title, tags and description.
 */
export async function extractText(file: { type: string; bytes: Uint8Array }): Promise<string> {
  try {
    const buffer = Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
    switch (file.type) {
      case "application/pdf":
        return tidy(await withTimeout(pdfText(new Uint8Array(file.bytes)), 15_000));
      case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        return tidy(docxText(buffer));
      case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
        return tidy(readXlsxRows(buffer).map((row) => row.join(" ")).join(" "));
      case "text/plain":
      case "text/csv":
        return tidy(new TextDecoder("utf-8", { fatal: false }).decode(file.bytes));
      default:
        return "";
    }
  } catch {
    return "";
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
