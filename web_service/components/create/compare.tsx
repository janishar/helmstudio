"use client";
// The stage's Compare (an A/B wipe of two takes, a seed grid) and the Explain run drawer (plan 05-ui.md 8.2; the
// owner's Q23; the buttons are docs/mock/Main.dc.html's and TextToVideo.dc.html's).
import { useEffect, useRef, useState } from "react";
import { Check, Copy, FileText, Pause, Play, X } from "lucide-react";
import { openTakeDialog } from "@/components/take/dialogs";
import { openMenu } from "@/components/context-menu";
import { EmptyState } from "@/components/kit";
import { Thumb } from "@/components/media";
import { usePlannedPeak } from "@/components/create/memory-chip";
import { useLibrary, useLooks } from "@/lib/library";
import { explain, seedGroup, type Origin } from "@/lib/explain";
import { safeUrl } from "@/lib/format";
import type { S } from "@/lib/api";
import { Range } from "@/components/range";

type Take = S<"Take">;

/** 0:01.20 */
const clock2 = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;

/** A take's name in Compare: its seed, else its title; `short` keeps a 16-digit random seed's ends (the strip's). */
function nameOf(t: Take, short = false) {
  const seed = t.made_with?.seed;
  if (seed == null) return t.title;
  const d = String(seed);
  return `seed ${short && d.length > 8 ? `${d.slice(0, 4)}…${d.slice(-3)}` : d}`;
}

/** A take's picture filling its box: an image, or its video playing muted in a loop (two play side by side);
 * `still`: waits for the Wipe's one play button. */
function Picture({
  take,
  style,
  still,
  ref,
  onTimeUpdate,
  heard,
}: {
  take: Take;
  style?: React.CSSProperties;
  still?: boolean;
  ref?: React.Ref<HTMLVideoElement>;
  onTimeUpdate?: () => void;
  /** its sound plays (Hear A / Hear B) */
  heard?: boolean;
}) {
  const cls = "absolute inset-0 size-full object-cover";
  return take.kind === "video" ? (
    <video
      ref={ref}
      onTimeUpdate={onTimeUpdate}
      src={safeUrl(take.url)}
      poster={safeUrl(take.video?.poster_url)}
      aria-label={nameOf(take)}
      autoPlay={!still}
      muted={!heard}
      loop
      playsInline
      className={cls}
      style={style}
    />
  ) : (
    <img src={safeUrl(take.url)} alt={nameOf(take)} className={cls} style={style} />
  );
}

/** Compare one for all (TakeDialogs G13; Compare with original, Upscale's and Revoice's results): Wipe or Side by
 * side, each side labelled; two videos play together with their time; `hear`: Hear A / Hear B picks whose sound
 * plays. */
export function CompareView({
  a,
  b,
  aLabel,
  bLabel,
  hear,
}: {
  a: Take;
  b: Take;
  aLabel: string;
  bLabel: string;
  hear?: boolean;
}) {
  const [side, setSide] = useState(false);
  const [ear, setEar] = useState<"a" | "b">("b");
  return (
    <div className="flex min-h-0 w-full grow flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="seg" role="group" aria-label="Compare">
          <button type="button" aria-pressed={!side} onClick={() => setSide(false)}>
            Wipe
          </button>
          <button type="button" aria-pressed={side} onClick={() => setSide(true)}>
            Side by side
          </button>
        </div>
        <span className="grow" />
        {hear && (
          <div className="seg" role="group" aria-label="Hear">
            <button type="button" aria-pressed={ear === "a"} onClick={() => setEar("a")}>
              Hear A
            </button>
            <button type="button" aria-pressed={ear === "b"} onClick={() => setEar("b")}>
              Hear B
            </button>
          </div>
        )}
      </div>
      <Wipe
        a={a}
        b={b}
        aLabel={aLabel}
        bLabel={bLabel}
        synced
        side={side}
        ear={hear ? ear : undefined}
      />
    </div>
  );
}

/** The A/B wipe: A under, B over it right of the slider, each side labelled. `synced` (plan 56, Compare with
 * original): two videos wait, then play and pause together, B following A, with their time. `side`: the two side by
 * side; `ear`: whose sound plays. */
export function Wipe({
  a,
  b,
  aLabel,
  bLabel,
  synced,
  side,
  ear,
}: {
  a: Take;
  b: Take;
  aLabel: string;
  bLabel: string;
  synced?: boolean;
  side?: boolean;
  ear?: "a" | "b";
}) {
  const [at, setAt] = useState(50);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const va = useRef<HTMLVideoElement>(null);
  const vb = useRef<HTMLVideoElement>(null);
  const size = a.width && a.height ? { w: a.width, h: a.height } : { w: 16, h: 9 };
  const sync = !!synced && a.kind === "video" && b.kind === "video";
  const follow = () => {
    const [x, y] = [va.current, vb.current];
    if (x) setNow(x.currentTime);
    if (x && y && y.readyState >= 2 && Math.abs(x.currentTime - y.currentTime) > 0.15)
      y.currentTime = x.currentTime;
  };
  const toggle = () => {
    for (const v of [va.current, vb.current])
      if (playing) v?.pause();
      else void v?.play()?.catch(() => undefined);
    follow();
    setPlaying(!playing);
  };
  return (
    <div
      className="flex min-h-0 w-full grow flex-col items-center gap-2"
      style={{ containerType: "size" }}
    >
      {side ? (
        <div className="flex w-full gap-2">
          {(
            [
              [a, va, aLabel, "a"],
              [b, vb, bLabel, "b"],
            ] as const
          ).map(([k, r, label, x]) => (
            <div
              key={x}
              className="relative flex-1 overflow-hidden rounded-field bg-black"
              style={{ aspectRatio: `${size.w} / ${size.h}` }}
            >
              <Picture
                take={k}
                still={sync}
                ref={r}
                heard={ear === x}
                onTimeUpdate={sync && x === "a" ? follow : undefined}
              />
              <span className="mono absolute top-2 left-2 rounded-lg bg-s2/90 px-2 py-1 text-meta">
                {label}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div
          className="relative overflow-hidden rounded-field bg-black"
          style={{
            width: `min(100cqw, (100cqh - 40px) * ${size.w / size.h})`,
            aspectRatio: `${size.w} / ${size.h}`,
          }}
        >
          <Picture
            take={a}
            still={sync}
            ref={va}
            heard={ear === "a"}
            onTimeUpdate={sync ? follow : undefined}
          />
          <Picture
            take={b}
            still={sync}
            ref={vb}
            heard={ear === "b"}
            style={{ clipPath: `inset(0 0 0 ${at}%)` }}
          />
          <span
            aria-hidden
            className="absolute inset-y-0 w-0.5 bg-white/80"
            style={{ left: `calc(${at}% - 1px)` }}
          />
          {/* the handle on the line (G13) */}
          <span
            aria-hidden
            className="absolute top-1/2 grid size-7 -translate-1/2 place-items-center rounded-full bg-white text-meta text-black"
            style={{ left: `${at}%` }}
          >
            ⇔
          </span>
          <span className="mono absolute top-2 left-2 rounded-lg bg-s2/90 px-2 py-1 text-meta">
            {aLabel}
          </span>
          <span className="mono absolute top-2 right-2 rounded-lg bg-s2/90 px-2 py-1 text-meta">
            {bLabel}
          </span>
        </div>
      )}
      <div className="flex w-full max-w-[480px] items-center gap-2">
        {sync && (
          <button
            type="button"
            aria-label={playing ? "Pause" : "Play"}
            onClick={toggle}
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-s3 text-t1"
          >
            {playing ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
          </button>
        )}
        {!side && (
          <Range
            aria-label="Wipe"
            min={0}
            max={100}
            value={at}
            onChange={(e) => setAt(Number(e.target.value))}
            className="w-full accent-[var(--a1)]"
          />
        )}
        {sync && a.video && (
          <span className="mono shrink-0 text-meta text-t2" aria-label="Time">
            {clock2(now)} / {clock2(a.video.duration_s)}
          </span>
        )}
      </div>
    </div>
  );
}

/** Compare on the stage (RedesignCreateDeep CD16): Wipe (A and B, each picked from a chip's menu; A starts as the
 * shown take) or Grid (the seeds of A's prompt; a pick becomes the shown take). `takes`: the session's image and
 * video takes, newest first. */
export function Compare({
  a: shownA,
  takes,
  onPick,
}: {
  a: Take;
  takes: Take[];
  onPick: (id: string) => void;
}) {
  const [mode, setMode] = useState<"ab" | "grid">("ab");
  const [aId, setA] = useState("");
  const [bId, setB] = useState("");
  const a = takes.find((t) => t.id === aId) ?? shownA;
  const others = takes.filter((t) => t.id !== a.id && t.kind === a.kind);
  const group = seedGroup(takes, a);
  // B: the one chosen, else the take made before A, else the newest other
  const b =
    others.find((t) => t.id === bId) ??
    others.find((t) => t.created_at <= a.created_at) ??
    others[0];
  const num = (t: Take) => takes.length - takes.indexOf(t);
  const label = (t: Take) => `take ${num(t)}`;
  const pick = (side: "A" | "B", now: Take, set: (id: string) => void) => (e: React.MouseEvent) =>
    openMenu(e, {
      title: side,
      items: takes
        .filter((t) => t.kind === now.kind && (side === "A" || t.id !== a.id))
        .map((t) => ({
          label: label(t),
          meta: nameOf(t, true),
          checked: t.id === now.id,
          onPick: () => set(t.id),
        })),
    });
  return (
    <div className="flex size-full flex-col items-center gap-3">
      <div className="flex flex-wrap items-center gap-2 self-start">
        <div role="group" aria-label="Compare" className="seg">
          {(
            [
              ["ab", "Wipe"],
              ["grid", "Grid"],
            ] as const
          ).map(([m, text]) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {text}
            </button>
          ))}
        </div>
        {mode === "ab" && b && (
          <>
            <button
              type="button"
              className="chip"
              aria-haspopup="menu"
              onClick={pick("A", a, setA)}
            >
              A · {label(a)} ▾
            </button>
            <button
              type="button"
              className="chip"
              aria-haspopup="menu"
              onClick={pick("B", b, setB)}
            >
              B · {label(b)} ▾
            </button>
          </>
        )}
      </div>
      {mode === "ab" ? (
        b ? (
          <Wipe a={a} b={b} aLabel={`A · ${nameOf(a, true)}`} bLabel={`B · ${nameOf(b, true)}`} />
        ) : (
          <EmptyState>One take only</EmptyState>
        )
      ) : group.length < 2 ? (
        <EmptyState>One take only</EmptyState>
      ) : (
        <div
          role="group"
          aria-label="Seed grid"
          className="grid w-full grow auto-rows-min gap-2.5 overflow-y-auto"
          style={{ gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))" }}
        >
          {group.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-label={`Show ${nameOf(t)}`}
              aria-current={t.id === a.id || undefined}
              onClick={() => onPick(t.id)}
              className="flex flex-col gap-1.5 rounded-field border border-s3 bg-s1 p-1.5 text-left aria-[current]:border-a1"
            >
              <Thumb
                take={t}
                className="block w-full overflow-hidden rounded-lg"
                imgClassName="aspect-square w-full object-cover"
              />
              <span className="mono px-1 text-meta text-t2">{nameOf(t)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const ORIGIN: Record<Origin, string> = {
  default: "default",
  you: "you set it",
  preset: "preset",
  random: "random",
  model: "chosen by the model",
};

/** The Explain run drawer: the resolved run (settings after defaults and where each came from, the preset, the
 * prompt as typed and as read, what each element, look and LoRA added, the model, the planned peak) and "copy as
 * `helm run`". */
export function ExplainDrawer({
  workflow,
  take,
  run,
  onClose,
}: {
  workflow: S<"Workflow">;
  take?: Take;
  run?: S<"Run">;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const library = useLibrary();
  const looks = useLooks();
  const x = explain(workflow, take, run, library, looks);
  const peak = usePlannedPeak(
    run
      ? {
          workflow_id: run.workflow_id,
          inputs: run.inputs,
          ...(run.looks?.length && { looks: run.looks }),
        }
      : null,
  );
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  // a code shot is made by POST …/code/shots, not helm run (its line would not make it again)
  const code = !!(take?.code ?? run?.code);
  const facts: [string, string][] = [
    ["Model", x.model],
    ["Seed", x.seed == null ? "" : String(x.seed)],
    ["Preset", x.preset],
    ["Planned peak", peak != null ? `≈ ${Math.round(peak * 10) / 10} GB` : ""],
  ];
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label="Explain run"
      className="pop fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-[min(92vw,440px)] overflow-y-auto rounded-none rounded-l-2xl p-5 text-[13px] text-t1 backdrop:bg-black/40"
    >
      {/* CD16: the title, What went in and × on one line; then Workflow, Prompt, the params, helm run */}
      <div className="flex items-center gap-2">
        <h2 className="m-0 grow text-title">Explain run</h2>
        {take?.made_with && (
          // plan 56: the shared What went in dialog
          <button
            type="button"
            className="ghost h-8"
            onClick={() => openTakeDialog({ went: take.id, title: take.title })}
          >
            <FileText size={14} aria-hidden />
            What went in
          </button>
        )}
        <button
          type="button"
          aria-label="Close"
          onClick={() => ref.current?.close()}
          className="ghost size-8 p-0"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      <Section title="Workflow">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 grow truncate">
            {take?.made_with?.workflow_title ?? workflow.title}
          </span>
          {x.host && <span className="mono text-meta text-t2">{x.host}</span>}
        </div>
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="flex items-baseline gap-2">
              <span className="text-t2">{k}</span>
              <span className="grow" />
              <span className="mono break-words">{v}</span>
            </div>
          ))}
      </Section>

      {x.prompt && (
        <Section title="Prompt">
          <p className="m-0 whitespace-pre-wrap">{x.prompt.typed || "(empty)"}</p>
          {x.prompt.sent !== x.prompt.typed && (
            <>
              <p className="m-0 mt-2 text-t2">
                What the model read, with elements and looks added:
              </p>
              <p className="m-0 whitespace-pre-wrap text-[var(--t1b)]">{x.prompt.sent}</p>
            </>
          )}
        </Section>
      )}

      {!!x.elements.length && (
        <Section title="Elements">
          {x.elements.map((e) => (
            <Line
              key={e.handle}
              name={`@${e.handle} · ${e.name}`}
              tag={`version ${e.version}${e.changed ? ", edited since" : ""}`}
              note={e.text && `adds “${e.text}”`}
            />
          ))}
        </Section>
      )}

      {!!x.looks.length && (
        <Section title="Looks">
          {x.looks.map((l) => (
            <Line
              key={l.name}
              name={l.name}
              tag={`version ${l.version}${l.changed ? ", edited since" : ""}`}
              note={[l.text && `adds “${l.text}”`, l.loras.length && `LoRA ${l.loras.join(", ")}`]
                .filter(Boolean)
                .join(" · ")}
            />
          ))}
        </Section>
      )}

      {!!x.loras.length && (
        <Section title="LoRAs">
          {x.loras.map((l, i) => (
            <Line
              key={i}
              name={l.name}
              tag={`${l.strength.toFixed(2)} · ${l.mode}`}
              note={l.from ? `from the look ${l.from}` : "from the LoRA stack"}
            />
          ))}
        </Section>
      )}

      {x.nodes.map((n) => (
        <Section key={n.title} title={n.title}>
          {n.settings.map((s) => (
            <Line
              key={s.key}
              name={s.label}
              value={s.value}
              tag={s.origin === "preset" ? `preset ${x.preset}` : ORIGIN[s.origin]}
              note={s.help}
            />
          ))}
        </Section>
      ))}

      {!code && (
        <Section
          title="helm run"
          action={
            <button
              type="button"
              className="ghost size-7 p-0"
              aria-label={copied ? "Copied" : "Copy helm run"}
              title={copied ? "Copied" : "Copy"}
              onClick={() =>
                void navigator.clipboard?.writeText(x.command).then(
                  () => setCopied(true),
                  () => undefined,
                )
              }
            >
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            </button>
          }
        >
          <pre className="mono m-0 rounded-lg bg-s1 p-2.5 text-meta break-all whitespace-pre-wrap">
            {x.command}
          </pre>
        </Section>
      )}
    </dialog>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  /** at the heading's right (helm run's copy) */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title} className="mt-5">
      <h3 className="heading m-0 mb-2 flex items-center justify-between">
        {title}
        {action}
      </h3>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}

function Line({
  name,
  value,
  tag,
  note,
}: {
  name: string;
  value?: string;
  tag: string;
  note?: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate">{name}</span>
        {value != null && <span className="mono">{value}</span>}
        <span className="grow" />
        <span className="mono shrink-0 text-micro text-t2">{tag}</span>
      </div>
      {note && <p className="m-0 text-meta text-t2">{note}</p>}
    </div>
  );
}
