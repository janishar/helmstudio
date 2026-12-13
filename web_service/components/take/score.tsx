"use client";
// Plan 69 phase 5: the Score editor (docs/mock/RedesignTakeDialogs.dc.html G19): a YuE2 take's ABC with line numbers,
// Sections (click jumps), Tempo (the `Q:` line), Plan (Full · Melody), the check's reason, "≈ m:ss", Render (a new
// take, a version of this one). Opened by the take's Edit score… and the take panel's Score. Plan 81 (AceMusic AM1g):
// an ACE Music take's has no Plan; a Seed (Random: a new one), Download ▾ ABC · MIDI · MusicXML, Render a new take.
import { useEffect, useRef, useState } from "react";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { api, message, ok, type S } from "@/lib/api";
import { clock } from "@/lib/format";
import { isActive } from "@/lib/runs";
import { checkReason, sectionsOf, tempoOf, withTempo } from "@/lib/score";
import { useTakes } from "@/lib/take-cache";
import { isAceMusic } from "@/lib/source";
import { safeUrl } from "@/lib/format";
import { Modal } from "@/components/kit";
import { openMenu } from "@/components/context-menu";

type Plan = S<"ScorePlan">;
const LINE = 20; // px, the pane's line height

export function ScoreDialog({
  take,
  title,
  onClose,
}: {
  take: string;
  title: string;
  onClose: () => void;
}) {
  const t = useTakes([take])(take);
  const [abc, setAbc] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan>("full");
  const [error, setError] = useState("");
  const [tempoDraft, setTempoDraft] = useState<string | null>(null);
  const [run, setRun] = useState<S<"Run"> | null>(null);
  const [top, setTop] = useState(1);
  const [seedText, setSeedText] = useState("");
  const ta = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    ok(api.GET("/v1/studio/takes/{take_id}/score", { params: { path: { take_id: take } } }))
      .then((s) => alive.current && (setAbc(s.abc), setPlan(s.plan)))
      .catch((e) => alive.current && setError(message(e)));
    return () => void (alive.current = false);
  }, [take]);

  const text = abc ?? "";
  const lines = text.split("\n").length;
  const sections = sectionsOf(text);
  const tempo = tempoOf(text);
  const shown = sections.findLast((s) => s.line <= top);
  const rendering = !!run && isActive(run.status);
  const seed = t?.made_with?.seed;
  const secs = t?.audio?.duration_s;
  const ace = !!t && isAceMusic(t);
  // the files a Download ▾ offers (the ABC always; MIDI and MusicXML when the score converted)
  const files = (
    [
      ["ABC", t?.score?.url],
      ["MIDI", t?.score?.midi?.url],
      ["MusicXML", t?.score?.musicxml?.url],
    ] as const
  ).filter(([, u]) => !!u);

  const edit = (v: string) => (setAbc(v), setError(""));
  const jump = (line: number) => {
    const el = ta.current;
    if (!el) return;
    const at =
      text
        .split("\n")
        .slice(0, line - 1)
        .join("\n").length + (line > 1 ? 1 : 0);
    el.focus();
    el.setSelectionRange(at, at);
    el.scrollTop = (line - 1) * LINE;
  };

  async function render() {
    setError("");
    try {
      let r = (await ok(
        api.POST("/v1/studio/takes/{take_id}/score", {
          params: { path: { take_id: take } },
          body: ace
            ? { abc: text, seed: /^\d+$/.test(seedText) ? Number(seedText) : -1 }
            : { abc: text, plan },
        }),
      )) as S<"Run">;
      setRun(r);
      // ponytail: polls the run each second, as Upscale and Revoice do; the session stream could carry it
      while (isActive(r.status)) {
        await new Promise((ok) => setTimeout(ok, 1000));
        if (!alive.current) return;
        r = await ok(api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: r.id } } }));
        if (alive.current) setRun(r);
      }
      if (!alive.current) return;
      if (r.status === "succeeded") return onClose();
      setRun(null);
      setError(checkReason(r.error) || (r.status === "cancelled" ? "Stopped" : "Failed"));
    } catch (e) {
      if (!alive.current) return;
      setRun(null);
      setError(message(e));
    }
  }

  const pct = run?.progress ? Math.round((100 * run.progress.step) / run.progress.of) : 0;
  return (
    <Modal
      open
      onClose={onClose}
      title="Score"
      heading={
        <span className="flex min-w-0 items-baseline gap-2">
          <span>Score</span>
          <span className="mono truncate text-meta font-normal text-t2">
            {[title, seed != null && `seed ${seed}`].filter(Boolean).join(" · ")}
          </span>
        </span>
      }
      end={
        ace &&
        files.length > 0 && (
          <button
            type="button"
            className="chip bevel rounded-field"
            onClick={(e) =>
              openMenu(e, {
                title: "Download",
                items: files.map(([label, u]) => ({
                  id: `score.download_${label.toLowerCase()}`,
                  label,
                  yours: true,
                  onPick: () => {
                    const a = document.createElement("a");
                    a.href = safeUrl(u) ?? "";
                    a.download = "";
                    a.click();
                  },
                })),
              })
            }
          >
            Download
            <ChevronDown size={14} aria-hidden />
          </button>
        )
      }
      width="w-[min(96vw,1040px)]"
      foot={{
        status: error ? (
          <span className="why" role="alert">
            <TriangleAlert size={16} aria-hidden />
            {error}
          </span>
        ) : rendering ? (
          `Rendering · ${pct}%`
        ) : (
          secs != null && `≈ ${clock(ace ? 0.5 * secs + 15 : 2 * secs)}`
        ),
        actions: (
          <button
            type="button"
            className="key"
            disabled={abc === null || rendering || !!error}
            title={error || undefined}
            onClick={() => void render()}
          >
            {ace ? (
              <span className="flex flex-col items-center leading-tight">
                Render
                <small className="text-[11px] font-medium">new take</small>
              </span>
            ) : (
              "Render"
            )}
          </button>
        ),
      }}
    >
      <div className="flex h-[min(68vh,600px)] min-h-0 gap-4">
        <div className="flex min-w-0 flex-1 overflow-hidden rounded-xl bg-inset">
          <div
            ref={gutter}
            aria-hidden
            className="mono w-10 shrink-0 overflow-hidden py-2.5 pr-3 text-right text-[13px] text-t2 opacity-60 select-none"
            style={{ lineHeight: `${LINE}px` }}
          >
            {Array.from({ length: lines }, (_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>
          <textarea
            ref={ta}
            aria-label="Score (ABC)"
            spellCheck={false}
            wrap="off"
            value={text}
            disabled={abc === null}
            onChange={(e) => edit(e.target.value)}
            onScroll={(e) => {
              const y = e.currentTarget.scrollTop;
              if (gutter.current) gutter.current.scrollTop = y;
              setTop(Math.floor(y / LINE) + 1);
            }}
            className="mono min-w-0 flex-1 resize-none overflow-auto bg-transparent py-2.5 pr-3 text-[13px] whitespace-pre text-t1 outline-none"
            style={{ lineHeight: `${LINE}px` }}
          />
        </div>
        <div className="flex w-[220px] shrink-0 flex-col gap-2.5">
          <span className="heading">Sections</span>
          <div className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
            {sections.map((s) => (
              <button
                key={s.line}
                type="button"
                aria-current={s === shown || undefined}
                onClick={() => (jump(s.line), setTop(s.line))}
                className={`flex h-[30px] shrink-0 items-center rounded-[9px] px-2.5 text-left text-[13px] hover:bg-s3 ${s === shown ? "bg-s4" : ""}`}
              >
                {s.name}
                <span className="grow" />
                <span className="mono text-meta text-t2">{s.line}</span>
              </button>
            ))}
          </div>
          <span className="heading">Tempo</span>
          <label className="in flex items-center gap-2 focus-within:ring-[1.5px] focus-within:ring-a1">
            <input
              aria-label="Tempo"
              inputMode="numeric"
              value={tempoDraft ?? (tempo != null ? String(tempo) : "")}
              disabled={abc === null}
              onChange={(e) => {
                const v = e.target.value;
                setTempoDraft(v);
                const n = Number(v);
                if (/^\d+$/.test(v) && n >= 20 && n <= 400) edit(withTempo(text, n));
              }}
              onBlur={() => setTempoDraft(null)}
              className="min-w-0 flex-1 bg-transparent outline-none"
            />
            <span className="mono text-meta text-t2">BPM</span>
          </label>
          {ace ? (
            <>
              <span className="heading">Seed</span>
              <label className="in flex items-center gap-2 focus-within:ring-[1.5px] focus-within:ring-a1">
                <input
                  aria-label="Seed"
                  inputMode="numeric"
                  placeholder="Random"
                  value={seedText}
                  onChange={(e) => (setSeedText(e.target.value.replace(/\D/g, "")), setError(""))}
                  className="mono min-w-0 flex-1 bg-transparent outline-none placeholder:text-t2"
                />
              </label>
            </>
          ) : (
            <>
              <span className="heading">Plan</span>
              <div className="seg self-start" role="group" aria-label="Plan">
                {(
                  [
                    ["full", "Full"],
                    ["melody", "Melody"],
                  ] as const
                ).map(([v, l]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={plan === v}
                    onClick={() => (setPlan(v), setError(""))}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
