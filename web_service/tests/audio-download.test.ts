// Audio downloads (API 1.131): the take's file as MP3 or WAV, a conversion job asked until it ends.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { audioFile } from "@/lib/audio-download";

const res = (data: unknown, status = 200) => ({ data, response: { ok: true, status } as Response });
const job = (status: string, failure?: { detail: string }) => ({ id: "j1", status, failure });
const now = async () => {};

afterEach(() => vi.restoreAllMocks());

describe("audioFile", () => {
  it("answers the link at once (a WAV take as WAV)", async () => {
    const post = vi
      .spyOn(api, "POST")
      .mockResolvedValue(res({ format: "wav", name: "a.wav", url: "/files/a.wav" }) as never);
    expect(await audioFile("t1", "wav", now)).toEqual({ name: "a.wav", url: "/files/a.wav" });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("asks the job until it succeeded, then the link", async () => {
    vi.spyOn(api, "POST")
      .mockResolvedValueOnce(
        res({ format: "mp3", name: "a.mp3", job: job("queued") }, 202) as never,
      )
      .mockResolvedValueOnce(res({ format: "mp3", name: "a.mp3", url: "/files/a.mp3" }) as never);
    const get = vi
      .spyOn(api, "GET")
      .mockResolvedValueOnce(res(job("running")) as never)
      .mockResolvedValueOnce(res(job("succeeded")) as never);
    expect(await audioFile("t1", "mp3", now)).toEqual({ name: "a.mp3", url: "/files/a.mp3" });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("stops with the job's failure", async () => {
    vi.spyOn(api, "POST").mockResolvedValue(
      res({ format: "mp3", name: "a.mp3", job: job("queued") }, 202) as never,
    );
    vi.spyOn(api, "GET").mockResolvedValue(
      res(job("failed", { detail: "this ffmpeg cannot write MP3" })) as never,
    );
    await expect(audioFile("t1", "mp3", now)).rejects.toThrow("this ffmpeg cannot write MP3");
  });
});
