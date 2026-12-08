import { describe, expect, it } from "vitest";
import { attachKind, clock, fileSub, overCap, pdfText, readAttached } from "@/lib/attach";

/** A PDF of one page per text ("" draws nothing), its xref offsets right. */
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
  return new TextEncoder().encode(out);
}

describe("attach", () => {
  it("sorts files by kind", () => {
    expect(attachKind({ type: "image/webp", name: "a.webp" })).toBe("image");
    expect(attachKind({ type: "audio/x-m4a", name: "rain.m4a" })).toBe("audio");
    expect(attachKind({ type: "", name: "take.wav" })).toBe("audio");
    expect(attachKind({ type: "video/mp4", name: "clip.mp4" })).toBe("video");
    expect(attachKind({ type: "", name: "street.mov" })).toBe("video"); // API 1.151: attached as a take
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

  it("refuses a PDF with no text and an empty text file", async () => {
    const scan = new File([pdf([""]) as BlobPart], "scan.pdf", { type: "application/pdf" });
    expect(await readAttached(scan, "pdf")).toEqual({
      text: "",
      pages: 1,
      error: "No text in this PDF",
    });
    const empty = new File([" \n"], "a.txt", { type: "text/plain" });
    expect((await readAttached(empty, "text")).error).toBe("No text in this file");
    const bad = new File(["not a pdf"], "x.pdf", { type: "application/pdf" });
    await expect(readAttached(bad, "pdf")).rejects.toThrow();
    const nul = new File(["a\0b"], "a.txt", { type: "text/plain" });
    expect(await readAttached(nul, "text")).toEqual({ text: "ab" });
  });
});
