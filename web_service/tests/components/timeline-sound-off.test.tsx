// @vitest-environment jsdom
// A video's own sound and Turn off on the Timeline (API 1.115, docs/mock/SoundAndDisable.dc.html frames 4 and 5): an
// off V1 clip draws the off look and "off · black 5.0 s", the next clip's dissolve reads as a cut, a detached sound
// greys the A1 strip "muted · detached", and a right-click on A1 is its own target.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Lanes, menuTarget } from "@/components/timeline/lanes";
import { factsOf, type Norm } from "@/lib/timeline";
import type { S } from "@/lib/api";

afterEach(cleanup);

const A = "00000000-0000-4000-8000-0000000000a1";
const take = (id: string, title: string): S<"TimelineTake"> => ({
  id,
  kind: "video",
  source: "create",
  title,
  url: "/files/x",
  thumb_url: "/files/x",
  width: 256,
  height: 128,
  video: { duration_s: 6, fps: 24, frames: 144, has_audio: true, poster_url: "/files/x" },
  seed: 42,
  workflow_id: null,
  workflow_title: "LTX Text to video",
});
const takes = { [A]: take(A, "umbrella") };
const doc: Norm = {
  target: { width: 256, height: 128, fps: 24, sample_rate: 48000 },
  tracks: [
    {
      name: "V1",
      kind: "video",
      clips: [
        { id: "a", take_id: A, in: 0, out: 5, at: 0, number: 1, off: true },
        {
          id: "b",
          take_id: A,
          in: 0,
          out: 5,
          at: 5,
          number: 2,
          mute: true,
          transition_in: { type: "dissolve", frames: 12 },
        },
      ],
    },
    {
      name: "A2",
      kind: "audio",
      clips: [{ id: "s", take_id: A, in: 0, out: 5, at: 5, link: "b", gain_db: -6 }],
    },
  ],
  duration_s: 10,
  frames: 240,
};

it("draws an off clip, a cut after it and a detached sound's grey strip", () => {
  const noop = vi.fn();
  const { container } = render(
    <Lanes
      doc={doc}
      takes={takes}
      facts={factsOf(takes)}
      pps={100}
      frame={0}
      sel={[]}
      track={null}
      progress={{}}
      onSelect={noop}
      onTrack={noop}
      onSeek={noop}
      onPreview={noop}
      onCommit={noop}
      onZoom={noop}
    />,
  );
  expect(screen.getByText("off · black 5.0 s")).toBeTruthy();
  expect(screen.getByText("Off")).toBeTruthy();
  expect(screen.getByText(/dissolve in: a cut · sound detached$/)).toBeTruthy();
  expect(screen.getByText("muted · detached")).toBeTruthy();
  expect(screen.getByText("off")).toBeTruthy(); // the off clip's A1 strip
  const offClip = container.querySelector('[data-clip="a"].is-off');
  expect(offClip).toBeTruthy();
  const strip = container.querySelector('[data-a1="b"]')!;
  expect(menuTarget(strip, 0)).toEqual({ kind: "a1", id: "b" });
});
