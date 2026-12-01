"use client";
// Plan 54, What went in (docs/mock/Gallery2.dc.html frame 8; design system TakeCard and MediaViewer): Made with's
// Inputs row, every input take in the order sent with its tag (`<Picture 1>`, First, Last), a sheet cell cut and
// named; a click opens it full screen, a cut one as its whole sheet with the cell boxed.
import { useEffect, useRef, useState } from "react";
import { AudioLines, X } from "lucide-react";
import type { S } from "@/lib/api";
import { useTakes } from "@/lib/take-cache";
import { clock, safeUrl } from "@/lib/format";
import { FullScreen } from "@/components/media";

type Sent = Pick<S<"MadeWithSent">, "take_id" | "tag" | "crop" | "cell">;
type Crop = S<"ImageCrop">;

/** A cell's thumb: the sheet scaled so the cell covers the 84 × 52 thumb, centred across, top kept (the head shows);
 * W × H is the sheet's own size. */
export function cutStyle(c: Crop, W: number, H: number): React.CSSProperties {
  const cw = c.w * W;
  const ch = c.h * H;
  const s = Math.max(84 / cw, 52 / ch);
  const px = (n: number) => `${+n.toFixed(2)}px`;
  return {
    backgroundSize: `${px(W * s)} ${px(H * s)}`,
    backgroundPosition: `${px(-c.x * W * s + (84 - cw * s) / 2)} ${px(-c.y * H * s)}`,
  };
}

/** The Inputs row (nothing without inputs). */
export function Inputs({ sent }: { sent: Sent[] | undefined }) {
  const get = useTakes((sent ?? []).map((s) => s.take_id));
  const [open, setOpen] = useState<Sent | null>(null);
  if (!sent?.length) return null;
  const opened = open && get(open.take_id);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[12px] text-t1">Inputs</span>
      <div className="flex flex-wrap gap-x-1.5 gap-y-2" role="list" aria-label="Inputs">
        {sent.map((s, i) => {
          const t = get(s.take_id);
          const len = t?.video?.duration_s ?? t?.audio?.duration_s;
          const pic = t && t.kind !== "audio" ? safeUrl(t.thumb_url) : undefined;
          return (
            <button
              key={i}
              type="button"
              role="listitem"
              aria-label={`${s.tag}${s.cell ? ` · ${s.cell}` : ""}`}
              disabled={!t}
              onClick={() => setOpen(s)}
              className="group flex w-[84px] flex-col gap-[3px] text-left"
            >
              <span
                className={`relative block h-[52px] w-[84px] rounded-[9px_9px_9px_4px] bg-s3 bg-cover bg-center bg-no-repeat shadow-[inset_0_0_0_1px_rgba(255,255,255,.15)] group-hover:outline-2 group-hover:outline-offset-1 group-hover:outline-a1 ${t?.kind === "audio" ? "grid place-items-center text-[#86cdea]" : ""}`}
                style={{
                  ...(pic && { backgroundImage: `url("${pic}")` }),
                  ...(s.crop && t?.width && t.height && cutStyle(s.crop, t.width, t.height)),
                  ...(t?.kind === "audio" && {
                    background: "color-mix(in srgb, #86cdea 20%, var(--s3))",
                  }),
                }}
              >
                {t?.kind === "audio" && <AudioLines size={18} aria-hidden />}
                <i className="mono absolute bottom-[3px] left-[3px] rounded bg-black/70 px-1 text-[9px] leading-[13px] font-semibold whitespace-nowrap text-white not-italic">
                  {s.tag}
                </i>
                {len != null && (
                  <em className="mono absolute top-[3px] right-[3px] rounded bg-black/65 px-1 text-[9px] leading-[13px] text-white not-italic">
                    {clock(len)}
                  </em>
                )}
              </span>
              {s.cell && (
                <small className="line-clamp-2 text-[10px] leading-[12px] text-t2">{s.cell}</small>
              )}
            </button>
          );
        })}
      </div>
      {opened &&
        (open.crop && opened.kind === "image" ? (
          <CutView take={opened} crop={open.crop} name={open.cell} onClose={() => setOpen(null)} />
        ) : (
          <FullScreen take={opened} onClose={() => setOpen(null)} onStep={() => undefined} />
        ))}
    </div>
  );
}

/** A cut input full screen (MediaViewer): the whole sheet, the cell outlined in a1 and named, the rest dimmed. */
export function CutView({
  take,
  crop,
  name,
  onClose,
}: {
  take: S<"Take">;
  crop: Crop;
  name?: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={name ?? take.title}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      className="m-0 h-dvh max-h-none w-dvw max-w-none place-items-center overflow-hidden bg-black p-0 open:grid backdrop:bg-black"
    >
      <span className="relative inline-block">
        <img src={safeUrl(take.url)} alt="" className="block max-h-dvh max-w-dvw object-contain" />
        <span
          data-testid="cut-box"
          className="absolute rounded-[3px] shadow-[0_0_0_9999px_rgba(0,0,0,.5)] outline-2 -outline-offset-1 outline-a1"
          style={{
            left: `${crop.x * 100}%`,
            top: `${crop.y * 100}%`,
            width: `${crop.w * 100}%`,
            height: `${crop.h * 100}%`,
          }}
        >
          {name && (
            <b className="absolute top-[calc(100%+6px)] -right-0.5 rounded-md bg-a1 px-[7px] text-[11px] leading-[17px] font-semibold whitespace-nowrap text-on1">
              {name}
            </b>
          )}
        </span>
      </span>
      <button
        type="button"
        aria-label="Close full screen"
        onClick={() => ref.current?.close()}
        className="absolute top-3 right-3 grid size-8 place-items-center rounded-lg bg-s3 text-t1"
      >
        <X aria-hidden size={16} />
      </button>
    </dialog>
  );
}
