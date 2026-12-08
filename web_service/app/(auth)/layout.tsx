import { Palette } from "lucide-react";
import { ThemeSelect } from "@/components/kit";

/** Decorative take cards behind the sign-in card: [left, top, width, height, rotation, picture in public/showcase]. */
const TAKES: [number, number, number, number, number, string][] = [
  [6, 15, 230, 150, -8, "outpost-monolith"],
  [17, 43, 170, 220, 6, "mara-rooftop"],
  [5, 75, 150, 110, -4, "sneaker-studio"],
  [76, 13, 180, 230, 7, "outpost-saltflat"],
  [71, 54, 240, 150, -6, "mara-motorbike"],
  [85, 79, 130, 130, 10, "mara-portrait"],
];

/** The page before an account is known (RedesignPipelinesEntry P12): floating takes, the card, and Appearance (the
 * theme) as an icon at the bottom right. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden p-6 [&_form_button]:shadow-[inset_0_1px_0_rgba(255,255,255,.1),inset_0_-2px_0_color-mix(in_srgb,var(--shd)_28%,transparent),0_3px_6px_color-mix(in_srgb,var(--shd)_35%,transparent)]">
      <button
        type="button"
        className="chip absolute right-5 bottom-5 z-[2] grid size-10 place-items-center p-0"
        aria-label="Appearance"
        popoverTarget="appearance"
        style={{ anchorName: "--appearance" } as React.CSSProperties}
      >
        <Palette size={18} aria-hidden />
      </button>
      <div
        id="appearance"
        popover="auto"
        className="pop flex items-center gap-2"
        style={
          {
            positionAnchor: "--appearance",
            positionArea: "top span-left",
            marginBottom: 8,
          } as React.CSSProperties
        }
      >
        <label htmlFor="theme" className="label">
          Theme
        </label>
        <ThemeSelect
          id="theme"
          className="h-8 rounded-full border-0 bg-s3 px-2.5 text-[13px] text-t1"
        />
      </div>
      <div aria-hidden className="hidden md:block">
        {TAKES.map(([l, t, w, h, r, src], i) => (
          <div
            key={i}
            className="absolute"
            style={{
              left: `${l}%`,
              top: `${t}%`,
              width: w,
              height: h,
              padding: 12,
              boxSizing: "content-box", // the mock's sizes exclude the 12px padding
              transform: `rotate(${r}deg)`,
              // the board's .pic: the picture covers the tile, under the inset shadows
              backgroundColor: "var(--s3)",
              backgroundImage: `url(/showcase/${src}.jpg)`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              borderRadius: "28px 28px 28px 12px",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,.25), inset 0 -6px 12px color-mix(in srgb, var(--shd) 30%, transparent), 0 34px 56px -20px color-mix(in srgb, var(--shd) 90%, transparent)",
            }}
          />
        ))}
      </div>
      {children}
    </main>
  );
}
