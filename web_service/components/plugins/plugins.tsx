"use client";
// Hub › Plugins (docs/mock/Plugins.dc.html, Assistant.dc.html frame 26; API 1.61; plan 33): admins only. The table
// lists what studio found in plugins/ (Rescan reads it again); rows have no on/off: tools and skills are turned on in
// Hub › Assistant (their only home). A row opens its aside: a model-provider plugin's switch, its rows, MAY DO, the disclaimer and, for a
// model-provider plugin that is on, Add as provider (a personal plugin's provider is its admin's own). From API 1.64
// skills (board SKILLS): built in or yours (~/.helm/plugins), a faded row with only Remove when it can't be used.
// From API 1.137 (plan 59 phase 5; docs/mock/CodeShots.dc.html frame 6) style packs: Enable or Disable on the row and in
// its menu, Remove only for yours (a built-in one comes back on at the next scan), the aside lists its styles.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { Bot, Plus, Power, PowerOff, Server, Trash2 } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { ErrorNote, Info, Modal } from "@/components/kit";
import { HubHead, hubHref } from "@/components/hub";
import { ApiError, api, message, ok, type S } from "@/lib/api";
import {
  KEY_REFUSED,
  KIND,
  failedAlert,
  folderOf,
  hostOf,
  onHost,
  newSkill,
  problemAlert,
  problemCell,
  providerTitle,
  recipesRow,
  rescanLine,
  sourceOf,
  sourceRow,
  statusOf,
  stylesCell,
  subline,
  unusable,
  whenLine,
} from "@/lib/plugins";

type Plugin = S<"Plugin">;
/** Tools and skills are switched on and off only in Hub › Assistant (plan 33 37.9). */
const turnedOnElsewhere = (p: Plugin) => p.kind === "assistant-tools" || p.kind === "skill";
const TurnedOnIn = () => (
  <Link
    href={hubHref("assistant")}
    className="text-[12px] text-t2 underline underline-offset-2"
    onClick={(e) => e.stopPropagation()}
  >
    Turned on in Hub › Assistant
  </Link>
);
const path = (plugin: string) => ({ params: { path: { plugin } } });
const ME_TAG = "tag bg-[color-mix(in_srgb,#f2c14e_22%,transparent)] text-[#f2c14e]";
const KIND_TAG = "tag whitespace-nowrap bg-[color-mix(in_srgb,var(--a2)_22%,transparent)] text-t1";
const CHIP = "chip bevel h-[30px] whitespace-nowrap text-[12px]";
const pack = (p: Plugin) => p.kind === "code-styles";
/** A built-in style pack has no Remove: the next scan adds it back, on. */
const removable = (p: Plugin) => !pack(p) || p.origin === "yours";

export function PluginsScreen() {
  const [list, setList] = useState<Plugin[] | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState({ text: "", show: "" }); // show: a new skill the note's Show selects
  const [sel, setSel] = useState("");
  const [added, setAdded] = useState<{ plugin: string; title: string } | null>(null); // its aside says so
  const [removing, setRemoving] = useState<Plugin | null>(null);
  const router = useRouter();
  // docs/mock/ContextMenus.dc.html frame 12: the row's buttons and the aside's links; a faded row has Remove only
  const rowMenu = (e: React.MouseEvent, p: Plugin) => {
    const remove = { label: "Remove…", icon: Trash2, danger: true, onPick: () => setRemoving(p) };
    const h = openMenu(e, {
      title: p.title,
      items: unusable(p)
        ? [remove]
        : pack(p)
          ? [
              p.enabled
                ? { label: "Disable", icon: PowerOff, onPick: () => void toggle(p) }
                : { label: "Enable", icon: Power, onPick: () => void toggle(p) },
              ...(removable(p) ? ["-" as const, remove] : []),
            ]
          : [
              p.provider
                ? {
                    label: "Open in Providers",
                    icon: Server,
                    onPick: () => router.push(hubHref("providers")),
                  }
                : {
                    label: "Add as provider",
                    icon: Plus,
                    off:
                      p.kind !== "model-provider"
                        ? "Not a model provider"
                        : p.status !== "running"
                          ? "Not running"
                          : undefined,
                    onPick: () => setSel(p.name),
                  },
              {
                label: "Open Assistant",
                icon: Bot,
                onPick: () => router.push(hubHref("assistant")),
              },
              "-",
              remove,
            ],
    });
    if (h) setSel(p.name);
  };
  const load = useCallback(() => {
    ok(api.GET("/v1/studio/admin/plugins"))
      .then((l) => {
        setList(l.plugins);
        setError("");
      })
      .catch((e) => setError(message(e)));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const upsert = (p: Plugin) => setList((l) => l && l.map((x) => (x.name === p.name ? p : x)));

  async function rescan() {
    try {
      const r = await ok(api.POST("/v1/studio/admin/plugins/rescan"));
      setList(r.plugins);
      setNote({ text: rescanLine(r), show: newSkill(r) });
      setError("");
      return r.new;
    } catch (e) {
      setError(message(e));
      return [];
    }
  }
  async function toggle(p: Plugin) {
    try {
      upsert(
        await ok(
          api.PUT("/v1/studio/admin/plugins/{plugin}", {
            ...path(p.name),
            body: { enabled: !p.enabled },
          }),
        ),
      );
    } catch (e) {
      setError(message(e));
    }
  }
  async function remove(p: Plugin) {
    try {
      await ok(api.DELETE("/v1/studio/admin/plugins/{plugin}", path(p.name)));
      setList((l) => l && l.filter((x) => x.name !== p.name));
    } catch (e) {
      setError(message(e));
    }
    setRemoving(null);
  }

  const shown = list?.find((p) => p.name === sel) ?? list?.[0];
  const cell = "border-b border-s3 p-2.5 align-top";
  return (
    <>
      <main
        id="main"
        className="apage flex min-w-0 flex-[999_1_560px] flex-col gap-4 px-5 pt-4 pb-6"
      >
        <HubHead
          tab="plugins"
          line={
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex flex-auto items-center">
                Add-ons that plug new features in. Found in plugins/ on start. Tools and skills turn
                on in Hub › Assistant.
                <Info>
                  A plugin is a folder in plugins/ with a manifest: name, kind, version, source,
                  what it may do. The studio lists it on start and never runs it until an admin
                  turns it on. Kinds: Model provider, Assistant tools, Media tools, Skill, Code
                  styles.
                </Info>
              </span>
              <button type="button" className="chip bevel" onClick={() => void rescan()}>
                Rescan
              </button>
              <AddMenu onRescan={() => void rescan()} />
            </div>
          }
        />
        {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
        {note.text && (
          <p role="status" className="flex flex-wrap items-center gap-2.5 text-[13px]">
            {note.text}
            <button
              type="button"
              className={`${CHIP} h-[26px]`}
              onClick={() => {
                if (note.show) setSel(note.show);
                setNote({ text: "", show: "" });
              }}
            >
              {note.show ? "Show" : "Done"}
            </button>
          </p>
        )}
        {list?.length === 0 ? (
          <div className="panel flex flex-col items-center gap-2 px-5 py-6 text-center">
            <span className="font-semibold">No plugins found</span>
            <span className="text-[13px] text-t2">
              Plugins are add-ons you copy into plugins/. They stay off until you turn them on.
            </span>
            <button type="button" className={CHIP} onClick={() => void rescan()}>
              Rescan
            </button>
          </div>
        ) : (
          <div className="panel min-h-0 overflow-auto px-2 py-1.5" aria-busy={!list && !error}>
            <table className="w-full min-w-[760px] border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-[11px] tracking-[0.04em] text-t2">
                  {["Plugin", "Kind", "May do", "Status", "Actions"].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className="sticky -top-1.5 z-[1] border-b border-s3 bg-s1 p-2.5 font-semibold"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list?.map((p) => {
                  const st = statusOf(p);
                  const on = p.name === shown?.name;
                  const dead = unusable(p);
                  return (
                    <tr
                      key={p.name}
                      aria-selected={on}
                      className={`${on ? "bg-s3" : ""} ${dead ? "opacity-[0.62]" : ""}`}
                      onClick={() => setSel(p.name)}
                      onContextMenu={(e) => rowMenu(e, p)}
                    >
                      <td className={cell}>
                        <button
                          type="button"
                          className="text-left font-semibold"
                          onClick={() => setSel(p.name)}
                        >
                          {p.title}
                        </button>
                        <br />
                        <span className="mono text-[12px] text-t2">{subline(p)}</span>
                        {p.personal && (
                          <>
                            <br />
                            <span className={`${ME_TAG} mt-1 inline-block`}>Personal use only</span>
                          </>
                        )}
                        {!dead && p.problem && p.status !== "failed" && (
                          <>
                            <br />
                            <span className={`${ME_TAG} mt-1 inline-block`}>{p.problem}</span>
                          </>
                        )}
                        {p.replaces && (
                          <>
                            <br />
                            <span className={`${ME_TAG} mt-1 inline-block`}>
                              Replaces built-in {p.replaces}
                            </span>
                          </>
                        )}
                      </td>
                      <td className={cell}>
                        <span className={KIND_TAG}>{KIND[p.kind]}</span>
                      </td>
                      <td className={`${cell} max-w-[260px] text-[12px] text-t1b`}>
                        {dead ? problemCell(p) : pack(p) ? stylesCell(p) : p.may_do.join(" · ")}
                      </td>
                      <td className={cell}>
                        <Dot ok={st.ok} tone={st.tone} />{" "}
                        <span className={`font-semibold ${toneText(st)}`}>{st.text}</span>
                        {st.sub && (
                          <>
                            <br />
                            <span className="mono text-[11px] text-t2">{st.sub}</span>
                          </>
                        )}
                        {st.note && (
                          <>
                            <br />
                            <span className="text-[12px] text-t2">{st.note}</span>
                          </>
                        )}
                        {turnedOnElsewhere(p) && !dead && (
                          <>
                            <br />
                            <TurnedOnIn />
                          </>
                        )}
                      </td>
                      <td className={cell} onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-wrap items-center gap-1.5 min-[1400px]:flex-nowrap">
                          {p.provider ? (
                            <>
                              {/* one line at 1440 px: the aside has Open in Providers and Open Assistant */}
                              <Link
                                href={hubHref("providers")}
                                title="Open in Providers"
                                className="flex items-center gap-1.5 whitespace-nowrap text-[13px] text-[#7fd88f]"
                              >
                                <Dot ok />
                                Added
                              </Link>
                            </>
                          ) : (
                            p.kind === "model-provider" &&
                            p.status === "running" && (
                              <button type="button" className={CHIP} onClick={() => setSel(p.name)}>
                                Add as provider
                              </button>
                            )
                          )}
                          {pack(p) && !dead && (
                            <button type="button" className={CHIP} onClick={() => void toggle(p)}>
                              {p.enabled ? "Disable" : "Enable"}
                            </button>
                          )}
                          {removable(p) && (
                            <button type="button" className={CHIP} onClick={() => setRemoving(p)}>
                              Remove
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
      {shown && (
        <PluginPanel
          key={shown.name}
          p={shown}
          added={added?.plugin === shown.name ? added.title : ""}
          onToggle={() => void toggle(shown)}
          onRetry={load}
          onAdded={(title) => {
            setAdded({ plugin: shown.name, title });
            load(); // its row shows Added
          }}
          onDone={() => setAdded(null)}
        />
      )}
      <Modal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.title}?`}
      >
        <p className="mb-4 text-[13px] text-t2">
          {removing?.provider && "Its provider goes too. "}The folder stays in{" "}
          {removing?.origin === "yours" ? "~/.helm/plugins/" : "plugins/"}.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="chip bevel bg-[#ff6b6b] font-semibold text-[#2b0505]"
            onClick={() => removing && void remove(removing)}
          >
            Remove
          </button>
          <button type="button" className="chip bevel" onClick={() => setRemoving(null)}>
            Cancel
          </button>
        </div>
      </Modal>
    </>
  );
}

// Starting… is amber, Couldn't start red (board STARTS ITSELF)
type Tone = "amber" | "red";
const TONE_TEXT = { amber: "text-[#f2c14e]", red: "text-[#ff8a8a]" };
const TONE_BG = { amber: "bg-[#f2c14e]", red: "bg-[#ff8a8a]" };
const toneText = (st: { ok: boolean; tone?: Tone }) =>
  st.tone ? TONE_TEXT[st.tone] : st.ok ? "text-[#7fd88f]" : "text-t2";

const Dot = ({ ok, tone }: { ok: boolean; tone?: Tone }) => (
  <span
    aria-hidden
    className={`inline-block size-2 shrink-0 rounded-full ${tone ? TONE_BG[tone] : ok ? "bg-[#7fd88f]" : "bg-t2"}`}
  />
);

/** Add plugin, where plugins come from (board SKILLS): built in, or yours dropped into ~/.helm/plugins/ (either
 * Rescans now); upload comes later. */
function AddMenu({ onRescan }: { onRescan: () => void }) {
  const id = useId().replace(/:/g, "");
  const close = () => document.getElementById(id)?.hidePopover?.();
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-haspopup="menu"
        className="chip bevel bg-a1 font-semibold text-on1"
        style={{ anchorName: `--${id}` } as React.CSSProperties}
      >
        Add plugin
      </button>
      <div
        id={id}
        popover="auto"
        role="menu"
        aria-label="Add plugin"
        className="pop w-[280px] flex-col gap-0.5 p-1.5 open:flex"
        style={
          {
            positionAnchor: `--${id}`,
            positionArea: "bottom span-left",
            marginTop: 4,
          } as React.CSSProperties
        }
      >
        {[
          ["Built in", "Ship with helmstudio."],
          ["Yours", "Found at once, no app update. Same name: yours wins."],
        ].map(([name, sub]) => (
          <button
            key={name}
            type="button"
            role="menuitem"
            className="mi"
            onClick={() => {
              close();
              onRescan();
            }}
          >
            <span>
              {name === "Yours" ? (
                <>
                  Yours: drop a folder or a .zip into <span className="mono">~/.helm/plugins/</span>
                </>
              ) : (
                name
              )}
              <small>{sub}</small>
            </span>
          </button>
        ))}
        <button type="button" role="menuitem" className="mi" aria-disabled="true">
          <span>Upload a .zip here · later</span>
        </button>
      </div>
    </>
  );
}

/** The selected plugin's aside: switch, rows, MAY DO, disclaimer, then Add as provider (model-provider, on). */
function PluginPanel({
  p,
  added,
  onToggle,
  onRetry,
  onAdded,
  onDone,
}: {
  p: Plugin;
  /** the title of the provider just added, else "" */
  added: string;
  onToggle: () => void;
  onRetry: () => void;
  onAdded: (title: string) => void;
  onDone: () => void;
}) {
  const st = statusOf(p);
  const [link, rest] = [p.disclaimer?.link, p.disclaimer?.text ?? ""];
  const cut = rest.indexOf(". ");
  const skill = p.kind === "skill";
  const alert = problemAlert(p);
  const rows: [string, React.ReactNode][] = pack(p)
    ? [
        ["Version", p.version],
        ["Author", p.author],
        ["Licence", p.licence ?? "—"],
        ["Folder", folderOf(p)],
      ]
    : skill
      ? [
          ["Kind", KIND[p.kind]],
          ["Version", p.format ? `${p.version} · format ${p.format}` : p.version],
          ["Source", sourceRow(p)],
        ]
      : [
          ["Kind", KIND[p.kind]],
          ["Version", p.version],
          ["Source", sourceOf(p)],
          ["Author", p.author],
          [
            "Status",
            <span key="s" className={toneText(st)}>
              {st.ok
                ? `Running · ${hostOf(p.url ?? "")}`
                : p.starts && st.sub
                  ? `${st.text} · ${st.sub}`
                  : st.text}
            </span>,
          ],
        ];
  if (p.starts) rows.push(["Starts", `On its own, ${onHost(p.starts.host)}`]);
  // API 1.70 (board MEDIA TOOLS): takes, never asks first, what it needs on its host
  if (p.takes) rows.push(["Takes", "Reads yours, saves new ones"]);
  if (p.kind === "assistant-tools" && p.tools?.every((t) => !Object.values(t.risk).some(Boolean)))
    rows.push(["Asks first", "Never (stays on this Mac)"]);
  if (p.needs) rows.push(["Needs", p.needs]);
  if (p.starts?.log) rows.push(["Log", p.starts.log]);
  const failed = failedAlert(p);
  if (p.files?.length) rows.push(["Files", p.files.join(" · ")]);
  if (p.recipes) rows.push(["Recipes", recipesRow(p.recipes)]);
  if (p.models?.length) rows.push(["Models", p.models.join(" · ")]);
  // tools with names for people get a row each (title, what it does); others one row of names
  const named = p.tools?.every((t) => t.title) ? p.tools : undefined;
  if (p.tools?.length && !named) rows.push(["Tools", p.tools.map((t) => t.name).join(" · ")]);
  return (
    <aside
      aria-label={`Plugin: ${p.title}`}
      className="aside m-3.5 flex flex-[1_1_340px] flex-col gap-3 px-[18px] pt-4 pb-6 md:ml-0"
    >
      <div className="flex items-center gap-2">
        <h2 className="grow font-display text-base leading-5 font-bold">{p.title}</h2>
        {!turnedOnElsewhere(p) && (
          <button
            type="button"
            role="switch"
            aria-checked={p.enabled}
            aria-label="Enabled"
            disabled={unusable(p)}
            onClick={onToggle}
            className={`flex h-6 w-10 shrink-0 rounded-full p-0.5 ${p.enabled ? "justify-end bg-a1" : "bg-s4"}`}
          >
            <span className={`block size-5 rounded-full ${p.enabled ? "bg-on1" : "bg-t2"}`} />
          </button>
        )}
      </div>
      <span className="text-[13px] text-t1b">
        {skill && p.when ? whenLine(p.when) : p.description}
      </span>
      {turnedOnElsewhere(p) && !unusable(p) && <TurnedOnIn />}
      {alert && (
        <div
          role="alert"
          className={`rounded-[10px] px-2.5 py-2 text-[12px] ${alert.red ? "bg-[color-mix(in_srgb,#ff6b6b_14%,transparent)] text-[#ff8a8a]" : "bg-[color-mix(in_srgb,#f2c14e_14%,transparent)] text-[#f2c14e]"}`}
        >
          {alert.text}
        </div>
      )}
      {failed && (
        <>
          <div
            role="alert"
            className="rounded-[10px] bg-[color-mix(in_srgb,#ff6b6b_14%,transparent)] px-2.5 py-2 text-[12px] text-[#ff8a8a]"
          >
            {failed.lead}
            {failed.why && <span className="mono">{failed.why}</span>}.
            {failed.retries && " Trying again in 1 min."}
          </div>
          {p.starts?.log && <CopyCode text={p.starts.log} />}
          <div className="flex gap-1.5">
            <button
              type="button"
              className={CHIP}
              onClick={() =>
                // on while on: the runner starts it again at once, its backoff reset (API 1.67 retry)
                void api
                  .PUT("/v1/studio/admin/plugins/{plugin}", {
                    ...path(p.name),
                    body: { enabled: true },
                  })
                  .finally(onRetry)
              }
            >
              Try again
            </button>
          </div>
        </>
      )}
      <div className="flex flex-col gap-1 text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <span className="text-t2">{k}</span>
            <span className="min-w-0 text-right break-words">{v}</span>
          </div>
        ))}
      </div>
      {named && (
        <div className="flex flex-col gap-1 text-[12px]" aria-label="Tools">
          {named.map((t) => (
            <div key={t.name} className="flex justify-between gap-3">
              <span className="text-t2">{t.title}</span>
              <span className="min-w-0 text-right break-words">{t.summary}</span>
            </div>
          ))}
        </div>
      )}
      {pack(p) && p.styles && <PackStyles styles={p.styles} />}
      {p.may_do.length > 0 && !pack(p) && (
        <div className="flex flex-col gap-1">
          <span className="heading">MAY DO</span>
          <ul className="m-0 list-disc pl-4 text-[12px] leading-[18px] text-t1b">
            {p.may_do.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
      {p.disclaimer && (
        <div className="rounded-[10px] px-2.5 py-2 text-[12px] leading-[17px] text-[#f2c14e] shadow-[inset_0_0_0_1px_#f2c14e]">
          {cut > 0 ? (
            <>
              <b>{rest.slice(0, cut + 1)}</b>
              {rest.slice(cut + 1)}
            </>
          ) : (
            rest
          )}
          {link && (
            <>
              {" "}
              <a href={link} target="_blank" rel="noreferrer" className="underline">
                Anthropic&apos;s terms
              </a>
            </>
          )}
        </div>
      )}
      {p.kind === "model-provider" && p.enabled && (
        <>
          <div className="h-px bg-s3" />
          {added ? (
            <Added title={added} onDone={onDone} />
          ) : p.provider ? (
            <AlreadyAdded title={p.title} />
          ) : p.status === "not_running" && !p.starts ? (
            <NotRunning p={p} onRetry={onRetry} />
          ) : p.status === "running" ? (
            <AddProvider p={p} onAdded={onAdded} />
          ) : null}
        </>
      )}
    </aside>
  );
}

/** A style pack's styles in its aside: thumb, title, 2D or 3D (CodeShots board frame 6). */
function PackStyles({ styles }: { styles: NonNullable<Plugin["styles"]> }) {
  return (
    <div className="flex flex-col gap-2" aria-label="Styles">
      <h3 className="heading flex items-center">
        Styles
        <span className="grow" />
        <span className="mono font-normal">{styles.length}</span>
      </h3>
      {styles.map((st) => (
        <div key={st.name} className="flex items-center gap-2.5">
          {st.thumb_url ? (
            <img
              src={st.thumb_url}
              alt=""
              className="h-10 w-[72px] shrink-0 rounded-md object-cover"
            />
          ) : (
            <span className="h-10 w-[72px] shrink-0 rounded-md bg-s3" />
          )}
          <b className="grow text-[13px]">{st.title}</b>
          <span className={`tag ${st.dim === "3d" ? "bg-a2 text-on2" : ""}`}>
            {st.dim === "3d" ? "3D" : "2D"}
          </span>
        </div>
      ))}
    </div>
  );
}

/** A command or path in a code box with Copy. */
function CopyCode({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mono flex items-center gap-2 rounded-[10px] bg-[var(--in)] py-1.5 pr-1.5 pl-2.5 text-[12px]">
      <span className="grow break-all">{text}</span>
      <button
        type="button"
        className={`${CHIP} h-[26px]`}
        onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function NotRunning({ p, onRetry }: { p: Plugin; onRetry: () => void }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-[13px]">
        <Dot ok={false} />
        <span className="font-semibold text-t2">Not running</span>
        <span className="text-[12px] text-t2">start it in a terminal</span>
      </div>
      {p.start && <CopyCode text={p.start} />}
      <div className="flex gap-1.5">
        <button type="button" className={CHIP} onClick={onRetry}>
          Try again
        </button>
        <button type="button" className={CHIP} disabled>
          Add as provider
        </button>
      </div>
    </div>
  );
}

function Added({ title, onDone }: { title: string; onDone: () => void }) {
  return (
    <div role="status" className="flex flex-col gap-2 text-[13px]">
      <div className="flex items-center gap-2 font-semibold">
        <span className="text-[#7fd88f]">✓</span>
        {title} added
      </div>
      <span className="text-[12px] text-t2">Next: use it for the Assistant.</span>
      <div className="flex gap-1.5">
        <Link href={hubHref("assistant")} className={`${CHIP} bg-a1 font-semibold text-on1`}>
          Open Assistant
        </Link>
        <button type="button" className={CHIP} onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

/** The aside of a plugin this admin already added: no second form (owner, 2026-11-25), the board's "Added · the
 * aside" with where to use it. The provider's default title is the plugin's. */
function AlreadyAdded({ title }: { title: string }) {
  return (
    <div role="status" className="flex flex-col gap-2 text-[13px]">
      <div className="flex items-center gap-2 font-semibold">
        <span className="text-[#7fd88f]">✓</span>
        {title} added
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Link href={hubHref("providers")} className={CHIP}>
          Open in Providers
        </Link>
        <Link href={hubHref("assistant")} className={CHIP}>
          Open Assistant
        </Link>
      </div>
    </div>
  );
}

function AddProvider({ p, onAdded }: { p: Plugin; onAdded: (title: string) => void }) {
  const [title, setTitle] = useState(providerTitle(p));
  const [key, setKey] = useState("");
  const [model, setModel] = useState(p.models?.[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; red: boolean } | null>(null);
  const fromHost = !!p.key_from_host; // API 1.73: studio gets its key from its host
  async function add() {
    setBusy(true);
    setErr(null);
    try {
      const made = await ok(
        api.POST("/v1/studio/admin/plugins/{plugin}/provider", {
          ...path(p.name),
          body: {
            key: fromHost ? undefined : key,
            title: title.trim() || undefined,
            default_model: model || undefined,
          },
        }),
      );
      setKey("");
      onAdded(made.title || made.name);
    } catch (e) {
      const red = e instanceof ApiError && e.status === 422 && e.message.startsWith(KEY_REFUSED);
      if (red) setKey(""); // nothing is saved: paste it again
      setErr({ text: message(e), red });
    }
    setBusy(false);
  }
  const keyPath = p.key_hint?.match(/\S*\/\S*/)?.[0];
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <h3 className="flex items-center text-sm font-bold">Add as provider</h3>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="pl-name" className="label">
          Name
        </label>
        <input
          id="pl-name"
          className="in"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      {!fromHost && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="pl-key" className="label">
            Key
          </label>
          <input
            id="pl-key"
            className="in"
            type="password"
            autoComplete="off"
            required
            placeholder={
              p.start ? `Paste the key from ${p.start.split("/").pop()}` : "Paste the key"
            }
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          {p.key_hint && (
            <span className="text-[12px] text-t2">
              {keyPath ? (
                <>
                  {p.key_hint.slice(0, p.key_hint.indexOf(keyPath))}
                  <span className="mono">{keyPath}</span>
                  {p.key_hint.slice(p.key_hint.indexOf(keyPath) + keyPath.length)}
                </>
              ) : (
                p.key_hint
              )}
            </span>
          )}
        </div>
      )}
      {!!p.models?.length && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="pl-model" className="label">
            Default model
          </label>
          <select
            id="pl-model"
            className="in"
            value={model}
            onChange={(e) => setModel(e.target.value)}
          >
            {p.models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </div>
      )}
      {err && (
        <div
          role="alert"
          className={`flex items-center gap-2 rounded-[10px] px-2.5 py-2 text-[12px] ${err.red ? "bg-[color-mix(in_srgb,#ff6b6b_14%,transparent)] text-[#ff8a8a]" : "bg-[color-mix(in_srgb,#f2c14e_14%,transparent)] text-[#f2c14e]"}`}
        >
          <span className="grow">{err.text}</span>
          {!err.red && (
            <button type="submit" className={`${CHIP} h-[26px]`} disabled={busy}>
              Try again
            </button>
          )}
        </div>
      )}
      {busy && (
        <div className="flex items-center gap-2 text-[13px] text-t2">
          <Dot ok={false} />
          Checking the key with {p.title}…
        </div>
      )}
      <button
        type="submit"
        className="key h-12 rounded-[14px] text-sm"
        disabled={busy || (!fromHost && !key)}
      >
        {busy ? "Adding…" : "Add"}
      </button>
    </form>
  );
}
