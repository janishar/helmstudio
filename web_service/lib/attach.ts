/** The Assistant's attachments (API 1.146, board Assistant frames 12g and 12h): images, audio and (1.151) video upload
 * as takes, text files and PDFs go in as text (`AssistantPost.files`). */
import { isAudio, typeOf, UPLOAD_TYPES } from "@/lib/takes";

export const MAX_MEDIA = 8; // images, audio and (API 1.151) video (AssistantPost.takes)
export const MAX_FILES = 4; // text files and PDFs (AssistantPost.files)
export const FILE_CHARS = 60000; // the files' text in all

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

/** A chip's size: "3 pages" for a PDF, else "12 KB" (characters, about bytes for text). */
export const fileSub = (chars: number, pages?: number) =>
  pages
    ? `${pages} ${pages === 1 ? "page" : "pages"}`
    : `${Math.max(1, Math.round(chars / 1000))} KB`;

/** An audio length as m:ss. */
export const clock = (s: number) => {
  const r = Math.round(s);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
};

/** A text file's or PDF's text (NUL characters dropped: Postgres refuses them), or `error` "No text in this PDF" or
 * "No text in this file"; throws when it can't be read. pdfjs-dist loads only here, its worker on the main thread (no
 * worker URL to serve). */
export async function readAttached(
  f: File,
  kind: "text" | "pdf",
): Promise<{ text: string; pages?: number; error?: string }> {
  const got =
    kind === "text"
      ? { text: (await f.text()).replace(/\0/g, "") }
      : await pdfText(new Uint8Array(await f.arrayBuffer()));
  if (got.text.trim()) return got;
  return { ...got, error: kind === "pdf" ? "No text in this PDF" : "No text in this file" };
}

/** Every page's text, pages apart by a blank line. */
export async function pdfText(data: Uint8Array): Promise<{ text: string; pages: number }> {
  // @ts-expect-error the worker build has no types; importing it sets globalThis.pdfjsWorker (pdf.js's main-thread mode)
  await import("pdfjs-dist/build/pdf.worker.min.mjs");
  const { getDocument } = await import("pdfjs-dist");
  const task = getDocument({ data });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      pages.push(
        items
          .map((x) => ("str" in x ? x.str + (x.hasEOL ? "\n" : "") : ""))
          .join("")
          .replace(/\0/g, "")
          .trim(),
      );
      if (pages.join("").length > FILE_CHARS) break; // past the cap already: refused either way
    }
    return { text: pages.join("\n\n").trim(), pages: doc.numPages };
  } finally {
    void task.destroy();
  }
}
