import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import type { PDFPageProxy } from "pdfjs-dist";
import { describe, expect, it } from "vitest";
import {
  attachKind,
  blank,
  clock,
  FILE_CHARS,
  fileSub,
  fitPages,
  overCap,
  pdfText,
  readAttached,
} from "@/lib/attach";

/** A PDF of one page per text ("" draws nothing). */
function pdf(pages: string[]): Uint8Array {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  pages.forEach((t, i) => {
    const s = t ? `BT /F1 12 Tf 72 720 Td (${t}) Tj ET` : "";
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`,
      `<< /Length ${s.length} >>\nstream\n${s}\nendstream`,
    );
  });
  return build(objs);
}

/** A PDF of these objects (1 the catalog), bytes as latin1, its xref offsets right. */
function build(objs: string[]): Uint8Array {
  let out = "%PDF-1.4\n";
  const at: number[] = [];
  objs.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

/** One page, a 64 x 64 CCITT G4 scan (a black square on white; libtiff's tiffcp -c g4), as office scanners write. */
function ccitt(): Uint8Array {
  const g4 = atob("JqB4b/////yC43////////////////////+P////8AEAEA==");
  const s = "q 612 0 0 612 0 90 cm /Im0 Do Q";
  return build([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>",
    `<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 64 /Rows 64 >> /Length ${g4.length} >>\nstream\n${g4}\nendstream`,
    `<< /Length ${s.length} >>\nstream\n${s}\nendstream`,
  ]);
}

/** draw as the browser does, on @napi-rs/canvas: the page's pixels, null when blank. */
async function drawNode(page: PDFPageProxy) {
  const viewport = page.getViewport({ scale: 0.25 });
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
  await page.render({ canvas: canvas as never, viewport }).promise;
  const px = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  return blank(px) ? null : new Blob(["page"]);
}

const WASM = fileURLToPath(new URL("../node_modules/pdfjs-dist/wasm/", import.meta.url));

describe("attach", () => {
  it("sorts files by kind", () => {
    expect(attachKind({ type: "image/webp", name: "a.webp" })).toBe("image");
    expect(attachKind({ type: "audio/x-m4a", name: "rain.m4a" })).toBe("audio");
    expect(attachKind({ type: "", name: "take.wav" })).toBe("audio");
    expect(attachKind({ type: "video/mp4", name: "clip.mp4" })).toBe("video");
    expect(attachKind({ type: "", name: "street.mov" })).toBe("video"); // API 1.152: attached as a take
    expect(attachKind({ type: "application/pdf", name: "brief" })).toBe("pdf");
    expect(attachKind({ type: "", name: "script.fountain" })).toBe("text");
    expect(attachKind({ type: "text/csv", name: "shots" })).toBe("text");
    expect(attachKind({ type: "application/json", name: "x" })).toBe("text");
    expect(attachKind({ type: "application/zip", name: "a.zip" })).toBeNull();
    expect(attachKind({ type: "image/gif", name: "a.gif" })).toBeNull();
  });

  it("flags the files past 60k characters, in order", () => {
    expect(overCap([30000, 30000, 1, 5])).toEqual([false, false, true, true]);
    expect(overCap([70000])).toEqual([true]);
  });

  it("labels sizes and lengths", () => {
    expect(fileSub(12345)).toBe("12 KB");
    expect(fileSub(20)).toBe("1 KB");
    expect(fileSub(900, 3)).toBe("3 pages");
    expect(fileSub(900, 1)).toBe("1 page");
    expect(clock(12)).toBe("0:12");
    expect(clock(125)).toBe("2:05");
    expect(clock(59.6)).toBe("1:00");
  });

  it("reads a PDF's text page by page", async () => {
    expect(await pdfText(pdf(["Hello brief", "Page two"]))).toEqual({
      text: "Hello brief\n\nPage two",
      pages: 2,
    });
  });

  it("draws a scanned PDF's first pages as pictures (alpha.13 row 53)", async () => {
    const pic = new Blob(["jpg"]);
    const drawn: number[] = [];
    const draw = async (p: { pageNumber: number }) => (drawn.push(p.pageNumber), pic);
    const got = await pdfText(pdf(["", "", "", "", "", ""]), draw as never);
    expect(drawn).toEqual([1, 2, 3, 4]);
    expect(got).toEqual({
      text: "[Scanned PDF, no text: pages 1-4 of 6 are the attached pictures]",
      pages: 6,
      read: 4,
      pics: [pic, pic, pic, pic],
    });
    expect((await pdfText(pdf([""]), draw as never)).read).toBeUndefined();
    expect(fileSub(70, 6, 4)).toBe("4 of 6 pages");
    // a blank page is left out; none drawn is unreadable
    let n = 0;
    const some = async () => (n++ % 2 ? pic : null);
    expect((await pdfText(pdf(["", "", "", ""]), some as never)).text).toBe(
      "[Scanned PDF, no text: pages 2, 4 of 4 are the attached pictures]",
    );
    await expect(pdfText(pdf([""]), (async () => null) as never)).rejects.toThrow();
    // 20 empty pages from the first: a scan, the text pass stops there
    const late = await pdfText(pdf([...Array(20).fill(""), "late text"]), draw as never);
    expect(late.pics).toHaveLength(4);
  });

  it("draws a CCITT G4 scan through pdfjs's wasm decoder", async () => {
    // no decoder: a white page, so unreadable (first: pdfjs keeps a decoder once loaded)
    await expect(pdfText(ccitt(), drawNode, "/nowhere/")).rejects.toThrow();
    const got = await pdfText(ccitt(), drawNode, WASM);
    expect(got.pics).toHaveLength(1); // not blank: the square decoded
  });

  it("tells a blank page", () => {
    expect(blank(new Uint8ClampedArray([255, 255, 255, 255, 251, 252, 253, 0]))).toBe(true);
    expect(blank(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]))).toBe(false);
  });

  it("cuts a long PDF at a page with a note", () => {
    const page = "x".repeat(25000);
    const got = fitPages([page, page, page], 9);
    expect(got.read).toBe(2);
    expect(got.text.endsWith("\n\n[Cut: only pages 1-2 of 9 fit]")).toBe(true);
    expect(got.text.length).toBeLessThanOrEqual(FILE_CHARS);
    const one = fitPages(["y".repeat(90000)], 1); // one huge page: its start
    expect(one).toMatchObject({ read: 1, pages: 1 });
    expect(one.text.length).toBe(FILE_CHARS);
    expect(fitPages(["a", "b"], 2)).toEqual({ text: "a\n\nb", pages: 2 });
  });

  it("refuses an empty text file", async () => {
    const empty = new File([" \n"], "a.txt", { type: "text/plain" });
    expect((await readAttached(empty, "text")).error).toBe("No text in this file");
    const bad = new File(["not a pdf"], "x.pdf", { type: "application/pdf" });
    await expect(readAttached(bad, "pdf")).rejects.toThrow();
    const nul = new File(["a\0b"], "a.txt", { type: "text/plain" });
    expect(await readAttached(nul, "text")).toEqual({ text: "ab" });
  });
});
