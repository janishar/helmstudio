// Audio downloads (API 1.131, contracts/README.md "Audio downloads"): every download of an audio take asks MP3 or WAV.
import type { MenuItem } from "@/components/context-menu";
import { api, message, ok } from "@/lib/api";
import { safeUrl } from "@/lib/format";

export type AudioFormat = "mp3" | "wav";

const ended = (s: string) => s === "failed" || s === "cancelled";

/** The take's file in `format`: POST …/takes/{id}/file; a 202's conversion job is asked about once a second until it
 * ends, then the same POST answers the link. A failed or cancelled job throws its detail. */
export async function audioFile(
  takeId: string,
  format: AudioFormat,
  wait = (ms: number) => new Promise((res) => setTimeout(res, ms)),
): Promise<{ name: string; url: string }> {
  const ask = () =>
    ok(
      api.POST("/v1/studio/takes/{take_id}/file", {
        params: { path: { take_id: takeId } },
        body: { format },
      }),
    );
  let r = await ask();
  while (!r.url) {
    let job = r.job;
    if (!job || ended(job.status)) throw new Error(job?.failure?.detail ?? "Converting failed.");
    await wait(1000);
    job = await ok(
      api.GET("/v1/studio/media-jobs/{job_id}", { params: { path: { job_id: job.id } } }),
    );
    if (ended(job.status)) throw new Error(job.failure?.detail ?? `Converting ${job.status}.`);
    r = job.status === "succeeded" ? await ask() : { ...r, job };
  }
  return { name: r.name, url: safeUrl(r.url) ?? "" };
}

/** Saves the take as MP3 or WAV (an <a download> click). */
export async function downloadAudio(takeId: string, format: AudioFormat) {
  const { name, url } = await audioFile(takeId, format);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
}

/** A menu's Download / Export file row for an audio take: a submenu, MP3 and WAV (`base` keeps its id, label, icon). */
export function audioDownloadItem(
  base: MenuItem,
  takeId: string,
  onError: (s: string) => void,
): MenuItem {
  const pick = (f: AudioFormat): MenuItem => ({
    id: `${base.id}.${f}`,
    yours: true,
    label: f.toUpperCase(),
    onPick: () => void downloadAudio(takeId, f).catch((e) => onError(message(e))),
  });
  return { ...base, onPick: undefined, items: [pick("mp3"), pick("wav")] };
}
