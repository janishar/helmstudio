/** The Assistant's attachments (API 1.146, board Assistant frames 12g, 12h and 12i): images, audio and (1.152) video
 * upload as takes, text files and PDFs go in as text (`AssistantPost.files`); a scanned PDF's first pages upload as
 * pictures (alpha.13 row 50). */
import type { PDFPageProxy } from "pdfjs-dist";
import { isAudio, typeOf, UPLOAD_TYPES } from "@/lib/takes";

export const MAX_MEDIA = 8; // images, audio and (API 1.152) video (AssistantPost.takes)
export const MAX_FILES = 4; // text files and PDFs (AssistantPost.files)
export const FILE_CHARS = 60000; // the files' text in all
export const PDF_PICS = 4; // a scanned PDF's first pages, sent as pictures (alpha.13 row 50)
const PIC_SIDE = 1600; // a page picture's long side, px

export type AttachKind = "image" | "audio" | "text" | "pdf" | "video";

const TEXT_EXT = new Set(
  "txt md markdown csv tsv json jsonl srt vtt fountain fdx yaml yml xml html htm log rtf ini toml".split(
    " ",
  ),
);

/** What a picked, pasted or dropped file is; null when it can't be attached. */
export function attachKind(f: { type: string; name?: string }): AttachKind | null {
  const t = typeOf(f);
  const ext = f.name?.includes(".") ? f.name.split(".").pop()!.toLowerCase() : "";
  if ((UPLOAD_TYPES as readonly string[]).includes(t)) return "image";
  if (isAudio(t)) return "audio";
  if (t.startsWith("video/")) return "video";
  if (t === "application/pdf" || ext === "pdf") return "pdf";
  if (t.startsWith("text/") || t === "application/json" || TEXT_EXT.has(ext)) return "text";
  return null;
}

/** For each file in order: true once the text so far passes FILE_CHARS (that file and every one after it). */
export const overCap = (chars: number[]) => {
  let sum = 0;
  return chars.map((n) => (sum += n) > FILE_CHARS);
};

/** A chip's size: "3 pages" for a PDF ("40 of 120 pages" when cut), else "12 KB" (characters, about bytes for text). */
export const fileSub = (chars: number, pages?: number, read?: number) =>
  pages
    ? `${read ? `${read} of ` : ""}${pages} ${pages === 1 ? "page" : "pages"}`
    : `${Math.max(1, Math.round(chars / 1000))} KB`;

/** An audio length as m:ss. */
export const clock = (s: number) => {
  const r = Math.round(s);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
};

/** A PDF as read: its text (cut to fit), its page count, `read` the pages kept when fewer, a scan's page `pics`. */
export type PdfRead = { text: string; pages: number; read?: number; pics?: Blob[] };

/** A text file's or PDF's text (NUL characters dropped: Postgres refuses them), or `error` "No text in this file";
 * throws when it can't be read. pdfjs-dist loads only here, its worker on the main thread (no worker URL to serve). */
export async function readAttached(
  f: File,
  kind: "text" | "pdf",
): Promise<{ text: string; error?: string } & Partial<PdfRead>> {
  if (kind === "pdf") return pdfText(new Uint8Array(await f.arrayBuffer()));
  const text = (await f.text()).replace(/\0/g, "");
  return text.trim() ? { text } : { text, error: "No text in this file" };
}

/** Every page's text, pages apart by a blank line, cut at FILE_CHARS with a note (alpha.13 row 50); a PDF with no text
 * (a scan) has its first PDF_PICS pages drawn by `draw` as `pics` and a note naming them instead. */
export async function pdfText(
  data: Uint8Array,
  draw: (page: PDFPageProxy) => Promise<Blob> = drawPage,
): Promise<PdfRead> {
  // @ts-expect-error the worker build has no types; importing it sets globalThis.pdfjsWorker (pdf.js's main-thread mode)
  await import("pdfjs-dist/build/pdf.worker.min.mjs");
  const { getDocument } = await import("pdfjs-dist");
  const task = getDocument({ data });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    let size = 0;
    for (let n = 1; n <= doc.numPages && size <= FILE_CHARS; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      const t = items
        .map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : "") : ""))
        .join("")
        .replace(/\0/g, "")
        .trim();
      pages.push(t);
      size += t.length + 2;
    }
    if (pages.some(Boolean)) return fitPages(pages, doc.numPages);
    // ponytail: only a PDF with no text at all is drawn; a mixed one's picture-only pages go unseen
    const pics: Blob[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, PDF_PICS); n++)
      pics.push(await draw(await doc.getPage(n)));
    const read = pics.length;
    return {
      text: `[Scanned PDF, no text: pages 1-${read} of ${doc.numPages} are the attached pictures]`,
      pages: doc.numPages,
      ...(read < doc.numPages && { read }),
      pics,
    };
  } finally {
    void task.destroy();
  }
}

/** The pages' text joined; past FILE_CHARS the pages that fit (at least part of the first) and a note saying so. */
export function fitPages(pages: string[], total: number): PdfRead {
  const join = (k: number) => pages.slice(0, k).join("\n\n").trim();
  if (pages.length === total && join(total).length <= FILE_CHARS)
    return { text: join(total), pages: total };
  const note = (k: number) => `\n\n[Cut: only pages 1-${k} of ${total} fit]`;
  let read = pages.length;
  while (read > 1 && join(read).length + note(read).length > FILE_CHARS) read--;
  return {
    text: join(read).slice(0, FILE_CHARS - note(read).length) + note(read),
    pages: total,
    read,
  };
}

/** A page as a JPEG, its long side PIC_SIDE px. */
async function drawPage(page: PDFPageProxy): Promise<Blob> {
  const one = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: PIC_SIDE / Math.max(one.width, one.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return new Promise((ok, no) =>
    canvas.toBlob((b) => (b ? ok(b) : no(new Error("Can't draw this page"))), "image/jpeg", 0.85),
  );
}
