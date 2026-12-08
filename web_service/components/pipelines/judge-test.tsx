"use client";
// The Judge panel's "Test on takes" (docs/mock/PipelineGraph.dc.html; owner's Q7, API 1.28): pick 1 to 8 takes, the
// saved judge checks them once (POST /pipelines/{id}/judge-tests, a run outside any batch), and each take's verdict
// and reason show under the buttons. The editor saves first, so the test is of the judge as it is on screen. Plan 62
// PD4: inline as "Test · 4 takes · 1 kept" with Test again and Clear, a line per take (Kept 1 · its reason).
import { useEffect, useRef, useState } from "react";
import { GalleryPicker } from "@/components/gallery/picker";
import { api, message, ok, type S } from "@/lib/api";

type Take = S<"Take">;
type Test = S<"JudgeTest">;

const POLL_MS = 1500;
const OPEN = new Set(["queued", "running"]);

/** The one-line summary of a finished test ("pass · keeps take 3", "fail · 1 of 4 passed · first failed: …"). */
export function testSummary(t: Test): string {
  if (t.status === "queued") return "queued…";
  if (t.status === "running") return "judging…";
  if (t.status !== "succeeded") return t.error ?? t.status;
  const kept = t.takes.flatMap((x, i) => (x.picked ? [`take ${i + 1}`] : []));
  const passed = t.takes.filter((x) => x.passes).length;
  return t.verdict === "pass"
    ? `pass · keeps ${kept.join(", ")}`
    : `fail · ${passed} of ${t.takes.length} passed${t.first_failed ? ` · first failed: ${t.first_failed}` : ""}`;
}

export function JudgeTest({
  pipelineId,
  node,
  save,
  children,
}: {
  pipelineId: string;
  node: string;
  /** saves the editor's document first (the test reads the saved judge) */
  save: () => Promise<void>;
  /** the buttons before "Test on takes" (Open memory) */
  children?: React.ReactNode;
}) {
  const [picking, setPicking] = useState(false);
  const [takes, setTakes] = useState<Take[]>([]);
  const [test, setTest] = useState<Test | null>(null);
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const follow = (id: string) => {
    timer.current = setTimeout(async () => {
      try {
        const t = await ok(
          api.GET("/v1/studio/judge-tests/{test_id}", { params: { path: { test_id: id } } }),
        );
        setTest(t);
        if (OPEN.has(t.status)) follow(id);
      } catch (e) {
        setError(message(e));
      }
    }, POLL_MS);
  };

  const start = async (picked: Take[]) => {
    setPicking(false);
    if (!picked.length) return;
    clearTimeout(timer.current);
    setTakes(picked);
    setTest(null);
    setError("");
    try {
      await save();
      const t = await ok(
        api.POST("/v1/studio/pipelines/{pipeline_id}/judge-tests", {
          params: { path: { pipeline_id: pipelineId } },
          body: { node, take_ids: picked.map((x) => x.id) },
        }),
      );
      setTest(t);
      if (OPEN.has(t.status)) follow(t.id);
    } catch (e) {
      setError(message(e));
    }
  };

  const byId = new Map(takes.map((t) => [t.id, t]));
  const kept = test?.takes.filter((v) => v.picked).length ?? 0;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {children}
        {!test && (
          <button type="button" className="chip" onClick={() => setPicking(true)}>
            Test on takes
          </button>
        )}
      </div>
      {error && <p className="m-0 text-meta text-bad">{error}</p>}
      {test && (
        <section aria-label="Test on takes" className="flex flex-col gap-1.5" aria-live="polite">
          <div className="flex items-center gap-2">
            <span
              className={`min-w-0 flex-1 truncate text-meta ${test.status === "failed" ? "text-bad" : "text-t2"}`}
              title={testSummary(test)}
            >
              {test.status === "succeeded"
                ? `Test · ${test.takes.length} takes · ${kept} kept`
                : testSummary(test)}
            </span>
            <button
              type="button"
              className="chip h-chip-sm"
              disabled={OPEN.has(test.status)}
              onClick={() => void start(takes)}
            >
              Test again
            </button>
            <button
              type="button"
              className="ghost h-chip-sm"
              onClick={() => {
                clearTimeout(timer.current);
                setTest(null);
              }}
            >
              Clear
            </button>
          </div>
          {test.takes.map((v, i) => {
            const t = byId.get(v.take_id);
            const thumb = t?.video?.poster_url ?? t?.thumb_url;
            const failed = v.checks
              .filter((c) => !c.pass && c.level === "must")
              .map((c) => c.criterion);
            return (
              <div
                key={v.take_id}
                className="grid grid-cols-[40px_44px_16px_minmax(0,1fr)] items-center gap-2 text-meta"
              >
                <span className="block size-10 overflow-hidden rounded-md bg-s4">
                  {thumb && (
                    <img
                      loading="lazy"
                      decoding="async"
                      src={thumb}
                      alt=""
                      className="size-full object-cover"
                    />
                  )}
                </span>
                <b className={v.picked ? "text-a1" : v.passes ? "text-t1" : "text-bad"}>
                  {v.picked ? "Kept" : v.passes ? "Pass" : "Fail"}
                </b>
                <span className="mono text-t2">{i + 1}</span>
                <span className="min-w-0 truncate" title={v.reason}>
                  {failed.length > 0 && <span className="text-bad">{failed.join(", ")} · </span>}
                  <span className="text-t2">{v.reason}</span>
                </span>
              </div>
            );
          })}
        </section>
      )}
      <GalleryPicker
        open={picking}
        onClose={() => setPicking(false)}
        max={8}
        kind={null}
        title="Test on takes"
        onPick={(picked) => void start(picked)}
      />
    </>
  );
}
