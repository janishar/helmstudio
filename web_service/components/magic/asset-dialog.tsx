"use client";
// An asset opened (MagicBoard frame 6; plan 39 phase E; Preproduction frames 2-4, plan 51 phase 1): left, its sheet
// picture big (Make sheet: one 2K picture of every angle, API 1.127) with its other views as thumbs (Add a view by
// name, imported from the Gallery as a copy, or a file), its voice as an orb to play or change, a note; right, where
// it is used, lit on a small board. "new" makes one first (kind, name, handle). Each view has its right-click menu.
// A freeform asset (plan 52; Preproduction frames 10-12): no sheet or voice; New asset takes a prompt and a size, and
// Add picture a name, a prompt and a size; its pictures go in whole.
import { SavedTextArea } from "@/components/expand-text";
import { askName } from "@/components/name-dialog";
import { stored } from "@/lib/hydrated";
import { useRef, useState } from "react";
import {
  ChevronDown,
  ImagePlus,
  Images,
  Maximize2,
  Mic,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { ErrorNote, Modal } from "@/components/kit";
import { FullScreen } from "@/components/media";
import { KIND_NAME } from "@/components/magic/icons";
import { assetMenu, viewMenu, type Act } from "@/components/magic/menus";
import { VariantField, useModelList, useVariant } from "@/components/magic/request";
import { SheetBoxes, useDraft } from "@/components/magic/sheet-spec";
import { bare, kindSpec } from "@/lib/magic-sheet";
import { message } from "@/lib/api";
import { useVoice, useVoices } from "@/lib/library";
import {
  ASSET_KIND_CLS,
  ASSET_KIND_NAME,
  SHEET_NAME,
  freeHandle,
  isSheet,
  sheetSize,
  sheetTake,
  viewName,
} from "@/lib/magic-assets";
import {
  ASSET_KINDS,
  HANDLE,
  duration,
  end,
  freshAssetId,
  usedIn,
  type Asset,
  type AssetKind,
  estText,
} from "@/lib/magic";
import { VARIANT, kindOf, packSeconds, type AssetRun, type Kinds } from "@/lib/magic-standard";
import { useTakes } from "@/lib/take-cache";
import { UPLOAD_TYPES, uploadFile } from "@/lib/takes";
import { voiceLine } from "@/lib/voices";
import { plural } from "@/lib/format";

// Make sheet's picks, remembered per board in this browser (API 1.98): a size per asset kind, the variant, the precision
type ViewsPick = {
  size?: Partial<Record<AssetKind, [number, number]>>;
  variant?: string;
  precision?: string;
};
const PRECISION = "model.precision";
const pickKey = (board?: string) => `helm.magic.sheets.${board ?? "local"}`;
const readPick = (board?: string) => stored.json<ViewsPick>(pickKey(board)) ?? {};
// a private window: kept for this dialog only
const savePick = (board: string | undefined, p: ViewsPick) =>
  stored.set(pickKey(board), JSON.stringify(p));
const side = (v: string) => Math.min(8192, Math.max(16, Math.round(Number(v) || 16)));

export function AssetDialog({
  act,
  id,
  kinds,
  runs,
  gallery,
  onImport,
  onOpen,
  onClose,
}: {
  act: Act;
  /** the asset, or "new" */
  id: string | null;
  kinds: Kinds | null;
  runs: AssetRun[];
  /** the Gallery and uploads are there */
  gallery: boolean;
  onImport: (asset?: string) => void;
  /** a block it is used in, to select on the board */
  onOpen: (block: string) => void;
  onClose: () => void;
}) {
  const [made, setMade] = useState<string | null>(null);
  const shownId = id === "new" ? made : id;
  const asset = shownId ? act.doc.assets.find((a) => a.id === shownId) : undefined;
  const close = () => {
    setMade(null);
    onClose();
  };
  return (
    <Modal
      open={!!id}
      onClose={close}
      title={asset ? `${ASSET_KIND_NAME[asset.kind]} · @${asset.handle}` : "New asset"}
      aside={asset ? "this board's own" : undefined}
      width={asset ? "w-[min(96vw,1040px)]" : "w-[min(94vw,460px)]"}
    >
      {asset ? (
        <Body
          key={asset.id}
          act={act}
          x={asset}
          kinds={kinds}
          runs={runs.filter((r) => r.asset === asset.id)}
          gallery={gallery}
          onImport={onImport}
          onOpen={(b) => {
            onOpen(b);
            close();
          }}
        />
      ) : (
        id === "new" && <NewAsset act={act} kinds={kinds} onMade={setMade} onCancel={close} />
      )}
    </Modal>
  );
}

/** A new asset: its kind, name and @ handle (a free one proposed from the name). */
function NewAsset({
  act: a,
  kinds,
  onMade,
  onCancel,
}: {
  act: Act;
  kinds: Kinds | null;
  onMade: (id: string) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<AssetKind>("character");
  const [name, setName] = useState("");
  const [handle, setHandle] = useState<string | null>(null);
  // plan 52: a freeform asset's first picture, from its prompt (kept as its note) at the size picked
  const [prompt, setPrompt] = useState("");
  const free = kind === "freeform";
  const st = useImageSetup(a, kind, kinds);
  const h = handle ?? freeHandle(a.doc, name || "asset");
  const bad = !name.trim()
    ? "Give it a name."
    : !HANDLE.test(h)
      ? "A handle starts with a letter: letters, digits, - or _."
      : a.doc.assets.some((x) => x.handle.toLowerCase() === h.toLowerCase())
        ? "That handle is taken."
        : free && !prompt.trim()
          ? "Write a prompt."
          : "";
  const make = () => {
    const id = freshAssetId(a.doc);
    const p = prompt.trim();
    const asset = { id, kind, name: name.trim(), handle: h, ...(free && { note: p }) };
    if (bad || a.edit({ op: "asset_add", asset }) === false) return;
    if (free && !st.runOff) a.views?.(id, [], { ...st.more, prompts: [p] });
    onMade(id);
  };
  return (
    <form
      className="mg-add flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        make();
      }}
    >
      <div className="fld">
        <span className="lb">Kind</span>
        <div className="seg" role="group" aria-label="Kind">
          {ASSET_KINDS.map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {ASSET_KIND_NAME[k]}
            </button>
          ))}
        </div>
      </div>
      <label className="fld">
        <span className="lb">Name</span>
        <input
          className="in h-9 px-2.5 text-[13px]"
          value={name}
          maxLength={80}
          autoFocus
          placeholder={kind === "place" ? "Bus stop" : kind === "prop" ? "Red umbrella" : "Mara"}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="fld">
        <span className="lb">Handle</span>
        <input
          className="in mono h-9 px-2.5 text-[13px]"
          value={`@${h}`}
          maxLength={41}
          onChange={(e) => setHandle(e.target.value.replace(/^@/, "").toLowerCase())}
        />
        <span className="text-[11px] text-t2">What @ picks it by in a prompt.</span>
      </label>
      {free && (
        <>
          <label className="fld">
            <span className="lb">Prompt</span>
            <textarea
              className="in min-h-[84px] px-2.5 py-2 text-[13px] leading-[19px]"
              value={prompt}
              maxLength={4000}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
          <div className="fld">
            <span className="lb">Size</span>
            <div className="flex">
              <SizeChip s={st} />
            </div>
            <SetupPanel s={st} />
          </div>
        </>
      )}
      {name && bad && <span className="text-[12px] text-bad">{bad}</span>}
      <div className="flex items-center gap-2">
        <span className="grow" />
        <button
          type="button"
          className="h-9 rounded-[10px] px-3.5 text-[13px] font-medium text-t2"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="key h-9 rounded-xl px-3.5 text-[13px]"
          disabled={!!bad}
          title={free ? st.runOff : undefined}
        >
          Make asset
          {free && !st.runOff && st.est != null ? ` · ${estText(st.est)}` : ""}
        </button>
      </div>
    </form>
  );
}

function Body({
  act: a,
  x,
  kinds,
  runs,
  gallery,
  onImport,
  onOpen,
}: {
  act: Act;
  x: Asset;
  kinds: Kinds | null;
  runs: AssetRun[];
  gallery: boolean;
  onImport: (asset?: string) => void;
  onOpen: (block: string) => void;
}) {
  const d = a.doc;
  const voices = useVoices();
  const voice = useVoice(x.voice_id);
  const used = usedIn(d, x.id);
  const file = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<string | null>(null);
  const [error, setError] = useState("");
  const running = runs.filter(
    (r) => (r.status === "queued" || r.status === "running") && !r.takes.length,
  );
  const failed = runs.findLast((r) => r.status === "failed" && !r.takes.length);
  const making = running.some((r) => isSheet(r.view));
  const st = useImageSetup(a, x.kind, kinds);
  const { images, image, w, h, runOff } = st;
  const free = x.kind === "freeform";
  // API 1.125: No reference: the views from their prompts only, not the first sheet picture (the sheet stays)
  const [noRef, setNoRef] = useState(false);
  // a sheet view full screen (the media viewer: Esc closes, the arrows step through the sheet)
  const [full, setFull] = useState<number | null>(null);
  const takeOf = useTakes(x.sheet);
  const fullTake = full != null ? takeOf(x.sheet[full]) : null;
  // the big one: the picked thumb, else the sheet picture, else the first view
  const [picked, setPicked] = useState<string | null>(null);
  const big =
    (picked && x.sheet.includes(picked) ? picked : undefined) ?? sheetTake(x) ?? x.sheet[0];
  const [detail, setDetail] = useState("");
  const [named, setNamed] = useState("");
  // plan 52: Add picture's prompt (a freeform asset)
  const [prompt, setPrompt] = useState("");
  const nameIn = useRef<HTMLInputElement>(null);
  // the big picture's box: a place 16:9, a freeform picture the board's shape, else square
  const box = x.kind === "place" ? "aspect-video" : free ? "" : "aspect-square";
  const shape = free ? { aspectRatio: `${d.target.width} / ${d.target.height}` } : {};
  const common = {
    model: image?.workflow_id,
    ...(st.more.advanced && { advanced: st.more.advanced }),
    ...(noRef && x.sheet.length && { reference: false }),
  };
  // API 1.128: the boxes the next sheet is made by: its own, else studio's draft from the scenes, else the default
  const { draft, fetchDraft } = useDraft(a.board, x);
  const spec = free ? undefined : (x.spec ?? draft ?? kindSpec(x.kind));
  const bigSpec = big ? x.specs?.[big] : undefined;
  const makeSheet = () =>
    a.views?.(x.id, [], {
      ...common,
      width: w,
      height: h,
      ...(x.kind !== "character" && detail.trim() && { detail: detail.trim() }),
      ...(spec && { spec: bare(spec) }),
    });
  const usedSection = (
    <section className="flex min-w-0 flex-col gap-2.5" aria-label="Used in">
      <h3 className="m-0 text-[13px]">
        Used in · <span className="mono">{used.length}</span>
      </h3>
      <div className="flex flex-wrap gap-1.5">
        {used.map((b) => (
          <button key={b.id} type="button" className="rc big lk" onClick={() => onOpen(b.id)}>
            {b.name.split(" · ")[0]}
          </button>
        ))}
        {!used.length && (
          <span className="text-[12px] text-t2">Not used yet: pick @{x.handle} in a prompt.</span>
        )}
      </div>
      <MiniBoard act={a} lit={new Set(used.map((b) => b.id))} />
    </section>
  );
  const nameOff =
    !named.trim() || !!runOff || isSheet(named) || running.some((r) => r.view === named.trim());
  const addPicture = () => {
    if (nameOff || !prompt.trim()) return;
    a.views?.(x.id, [named.trim()], { ...common, width: w, height: h, prompts: [prompt.trim()] });
    setNamed("");
    setPrompt("");
  };
  const addView = () => {
    const v = named.trim();
    if (!v || runOff) return;
    a.views?.(x.id, [v], common); // a named view at studio's 1K
    setNamed("");
  };
  const set = (s: { voice_id?: string | null; note?: string; name?: string }) =>
    a.edit({ op: "asset", id: x.id, set: s });
  async function addFile(f: File) {
    setError("");
    setUpload("Optimising…");
    try {
      const t = await uploadFile(f, (p) =>
        setUpload(p.step === "uploading" ? "Uploading…" : "Optimising…"),
      );
      a.edit({ op: "asset", id: x.id, set: { sheet: [...x.sheet, t.id].slice(0, 50) } });
    } catch (e) {
      setError(message(e));
    } finally {
      setUpload(null);
    }
  }
  return (
    <div className="mg-add flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-t2">
        <span className={`kb ${ASSET_KIND_CLS[x.kind]}`}>{ASSET_KIND_NAME[x.kind]}</span>
        <b className="text-t1">{x.name}</b>
        <span>
          · {plural(x.sheet.length, free ? "picture" : "view")}
          {x.imported_from ? " · imported, a copy" : ""}
        </span>
        <span className="grow" />
        <button
          type="button"
          className="chip bevel rounded-[10px] bg-s4"
          onClick={() => {
            void askName("Asset name", x.name).then((name) => name && set({ name }));
          }}
        >
          Rename
        </button>
        <button
          type="button"
          className="chip bevel rounded-[10px] bg-s4"
          aria-label="More"
          onClick={(e) => openMenu(e, assetMenu(a, x))}
        >
          ⋯
        </button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {/* two columns, so the dialog does not scroll at a laptop's height (owner, 2026-12-01): the sheet left, sized to
          the window; every control and Used in right; one column on a narrow window */}
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="flex min-w-0 flex-col gap-3" aria-label={free ? "Pictures" : "Sheet"}>
          {!free && <h3 className="m-0 text-[13px]">Sheet</h3>}
          {fullTake && full != null && (
            <FullScreen
              take={fullTake}
              onClose={() => setFull(null)}
              onStep={(d) => setFull((full + d + x.sheet.length) % x.sheet.length)}
            />
          )}
          {big ? (
            <div className="relative">
              <button
                type="button"
                aria-label={`${viewName(x, big)} full screen`}
                className={`w-full rounded-xl bg-s3 bg-contain bg-center bg-no-repeat md:max-h-[calc(100dvh-22rem)] ${box}`}
                style={{ ...shape, backgroundImage: a.takes[big]?.art }}
                title="Open full screen (right-click for more)"
                onClick={() => setFull(x.sheet.indexOf(big))}
                onContextMenu={(e) =>
                  openMenu(
                    e,
                    viewMenu(a, x, big, () => setFull(x.sheet.indexOf(big))),
                  )
                }
              />
              {bigSpec?.layout_off && (
                <div className="absolute top-1.5 left-1.5 flex items-center gap-1.5">
                  <span className="ss-pill ss-off">Layout off</span>
                  <button
                    type="button"
                    className="chip bevel rounded-[10px] bg-s4"
                    disabled={!!runOff || making}
                    title={runOff ?? (making ? "Being made" : undefined)}
                    onClick={makeSheet}
                  >
                    <RotateCcw size={13} aria-hidden />
                    Redraw
                  </button>
                </div>
              )}
              <button
                type="button"
                aria-label="Full screen"
                title="Full screen"
                className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-lg bg-s3 text-t2 hover:text-t1"
                onClick={() => setFull(x.sheet.indexOf(big))}
              >
                <Maximize2 size={16} aria-hidden />
              </button>
            </div>
          ) : (
            <div
              className={`grid w-full place-items-center rounded-xl bg-s3 text-[12px] text-t2 md:max-h-[calc(100dvh-22rem)] ${box}`}
              style={shape}
            >
              {making || (free && running.length) ? "Making…" : free ? "No picture" : "No sheet"}
            </div>
          )}
          <span className="mono text-[11px] text-t2">
            {big ? viewName(x, big) : SHEET_NAME[x.kind]} ·{" "}
            {/* the picture's own size; the setup's with none */}
            {(big && a.takes[big]?.width) || w} × {(big && a.takes[big]?.height) || h}
          </span>
          <div
            className="flex flex-wrap gap-1.5"
            role="list"
            aria-label={free ? "Pictures" : "Views"}
          >
            {x.sheet.map((t, i) => (
              <button
                key={t}
                type="button"
                role="listitem"
                aria-label={viewName(x, t)}
                aria-current={t === big || undefined}
                className={`flex w-16 flex-col gap-0.5 rounded-lg p-1 text-left text-[10px] ${t === big ? "bg-s4 ring-1 ring-[var(--a1)]" : "bg-s2"}`}
                title={i === 0 ? "First" : undefined}
                onClick={() => setPicked(t)}
                onDoubleClick={() => setFull(i)}
                onContextMenu={(e) =>
                  openMenu(
                    e,
                    viewMenu(a, x, t, () => setFull(i)),
                  )
                }
              >
                <span
                  className="aspect-square w-full rounded-md bg-s3 bg-cover bg-center"
                  style={{ backgroundImage: a.takes[t]?.art }}
                />
                <span className="truncate">{viewName(x, t)}</span>
              </button>
            ))}
            {running.map((r) => (
              <div
                key={r.run_id}
                className="flex w-16 flex-col gap-0.5 rounded-lg bg-s2 p-1 text-[10px]"
                role="listitem"
              >
                <span className="grid aspect-square w-full place-items-center rounded-md bg-s3">
                  <span className="mst run">{r.progress ?? 0}%</span>
                </span>
                <span className="truncate">{r.view}</span>
              </div>
            ))}
            {upload && (
              <div
                className="grid aspect-square w-16 place-items-center rounded-lg bg-s2 text-[10px] text-t2"
                role="status"
              >
                {upload}
              </div>
            )}
            {free && (
              <button
                type="button"
                aria-label="Add picture"
                className="grid aspect-square w-16 place-items-center rounded-lg bg-s3 text-[18px] text-t2 shadow-[inset_0_0_0_1.5px_var(--dash)]"
                onClick={() => nameIn.current?.focus()}
              >
                +
              </button>
            )}
          </div>
          {failed && (
            <span className="text-[12px] text-bad">
              {failed.view} failed: {failed.error ?? "failed"}
            </span>
          )}
        </section>
        <div className="flex min-w-0 flex-col gap-3">
          {spec && (
            <SheetBoxes
              act={a}
              x={x}
              spec={spec}
              redraft={a.board ? fetchDraft : undefined}
              side={usedSection}
            />
          )}
          {free && (
            <>
              <h3 className="m-0 text-[13px]">Add picture</h3>
              <label className="fld">
                <span className="lb">Name</span>
                <input
                  ref={nameIn}
                  className="in h-8 px-2 text-[12px]"
                  maxLength={40}
                  value={named}
                  placeholder="Reverse"
                  onChange={(e) => setNamed(e.target.value)}
                />
              </label>
              <label className="fld">
                <span className="lb">Prompt</span>
                <textarea
                  className="in min-h-[84px] px-2.5 py-2 text-[13px] leading-[19px]"
                  maxLength={4000}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
              </label>
            </>
          )}
          {x.kind !== "character" && !free && (
            <label className="fld">
              <span className="lb">Detail</span>
              <input
                className="in h-8 px-2 text-[12px]"
                maxLength={120}
                value={detail}
                placeholder={x.kind === "prop" ? "the brass clasp" : "the ticket window"}
                onChange={(e) => setDetail(e.target.value)}
              />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label
              className="flex items-center gap-1.5 text-[12px] text-t2"
              title={x.sheet.length ? undefined : "No views yet"}
            >
              <button
                type="button"
                role="switch"
                aria-checked={noRef && !!x.sheet.length}
                disabled={!x.sheet.length}
                className="dk-tog"
                onClick={() => setNoRef(!noRef)}
              />
              No reference
            </label>
            <span className="grow" />
            <SizeChip s={st} />
            {free ? (
              <button
                type="button"
                className="key inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[12px] whitespace-nowrap"
                disabled={nameOff || !prompt.trim()}
                title={runOff}
                onClick={addPicture}
              >
                <ImagePlus size={13} aria-hidden />
                Add
                {st.est != null ? ` · ${estText(st.est)}` : ""}
              </button>
            ) : (
              <button
                type="button"
                className="key inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[12px] whitespace-nowrap"
                disabled={!!runOff || making}
                title={runOff ?? (making ? "Being made" : undefined)}
                onClick={makeSheet}
              >
                <Images size={13} aria-hidden />
                Make sheet
                {st.est != null ? ` · ${estText(st.est)}` : ""}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!free && (
              <div className="flex min-w-[220px] grow items-center gap-2">
                <input
                  aria-label="Add a view"
                  placeholder="Add a view"
                  maxLength={40}
                  className="in h-8 min-w-0 grow px-2 text-[12px]"
                  value={named}
                  onChange={(e) => setNamed(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    addView();
                  }}
                />
                <button
                  type="button"
                  className="chip bevel rounded-[10px] bg-s4"
                  disabled={nameOff}
                  title={runOff}
                  onClick={addView}
                >
                  Add
                </button>
              </div>
            )}
            {images.length > 1 && (
              <select
                aria-label={free ? "Model" : "Sheet model"}
                title={free ? undefined : "The model Make sheet runs"}
                className="in h-8 px-2 text-[12px]"
                value={image?.workflow_id}
                onChange={(e) => st.setPick(e.target.value)}
              >
                {images.map((m) => (
                  <option key={m.workflow_id} value={m.workflow_id}>
                    {m.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="chip bevel rounded-[10px] bg-s4"
              disabled={!gallery}
              title={gallery ? "A take or an Element, as a copy" : "The Gallery is in studio"}
              onClick={() => onImport(x.id)}
            >
              {free ? "From Gallery" : "Import from Gallery"}
            </button>
            <button
              type="button"
              className="chip bevel rounded-[10px] bg-s4"
              disabled={!gallery || !!upload}
              title={gallery ? "PNG, JPEG or WebP" : "Uploads are in studio"}
              onClick={() => file.current?.click()}
            >
              <Upload size={13} aria-hidden />A file
            </button>
            <input
              ref={file}
              type="file"
              hidden
              accept={UPLOAD_TYPES.join(",")}
              aria-label="Add a file to the sheet"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void addFile(f);
              }}
            />
          </div>
          <SetupPanel s={st} />
          {x.kind === "character" && (
            <div className="flex flex-col gap-1.5">
              <h3 className="m-0 text-[13px]">Voice</h3>
              <div className="flex min-w-0 items-center gap-2 rounded-xl bg-s3 px-2.5 py-1.5 text-[12px]">
                <span className="mo k8v" aria-hidden>
                  <Mic size={12} />
                </span>
                <b className="min-w-0 truncate">
                  {voice ? voice.name : x.voice_id ? x.voice_id : "No voice"}
                </b>
                {voice && <span className="mono min-w-0 truncate">{voiceLine(voice)}</span>}
                <span className="grow" />
                <button
                  type="button"
                  className="chip h-7 rounded-[9px] bg-s4 px-2.5 text-[12px]"
                  disabled={!voice?.thumb_url}
                  title={voice?.thumb_url ? "Play its sample" : "No sample to play"}
                  onClick={() => {
                    if (!voice?.thumb_url) return;
                    // its clip only, as the voice picker plays it
                    const c = voice.voice?.clip;
                    const url = c ? `${voice.thumb_url}#t=${c.in},${c.out}` : voice.thumb_url;
                    void new Audio(url).play().catch(() => undefined);
                  }}
                >
                  <Play size={11} aria-hidden />
                  Play
                </button>
                <select
                  aria-label="Change voice"
                  className="in h-7 max-w-40 px-1.5 text-[12px]"
                  value={x.voice_id ?? ""}
                  onChange={(e) => set({ voice_id: e.target.value || null })}
                >
                  <option value="">No voice</option>
                  {x.voice_id && !voice && <option value={x.voice_id}>{x.voice_id}</option>}
                  {(voices ?? []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
          {!free && (
            <label className="flex flex-col gap-1.5">
              <h3 className="m-0 text-[13px]">Note</h3>
              <SavedTextArea
                expand={`Note · @${x.handle}`}
                aria-label="Note"
                className="in min-h-[77px] px-2.5 py-2 text-[13px] leading-[19px]"
                saved={x.note ?? ""}
                placeholder="Who or what, and their look"
                onSave={(note) => set({ note })}
              />
            </label>
          )}
          {!spec && usedSection}
        </div>
      </div>
    </div>
  );
}

/** Make views' model (API 1.89), size, variant and precision (API 1.98) for an asset of a kind: the board's picks,
 * else studio's size (sheetSize), the workflow's own variant and the precision the variant loads at (the workflow's
 * default when it can); the model the user's pick, else a real one (Echo, env fake, only when it is the only one). */
function useImageSetup(a: Act, kind: AssetKind, kinds: Kinds | null) {
  const d = a.doc;
  const images = kindOf(kinds, "image")?.models ?? [];
  const [pick, setPick] = useState("");
  const image =
    images.find((m) => m.workflow_id === pick) ?? images.find((m) => m.env !== "fake") ?? images[0];
  const [vp, setVp] = useState(() => readPick(a.board));
  const keep = (p: ViewsPick) => {
    setVp(p);
    savePick(a.board, p);
  };
  const [open, setOpen] = useState(false);
  const def = sheetSize(kind, d.target);
  const [w, h] = vp.size?.[kind] ?? [def.width, def.height];
  const vreq = {
    kind: "image" as const,
    advanced: vp.variant ? { [VARIANT]: vp.variant } : undefined,
  };
  const variant = useVariant(image, vreq);
  const list = useModelList();
  const pp = image?.advanced.find((p) => p.path === PRECISION)?.param;
  const loads = list?.models
    .filter((m) => m.family === image?.family)
    .flatMap((m) => m.variants)
    .find((v) => v.id === variant.cur)?.precisions as string[] | undefined;
  const precs = (pp?.enum ?? []).filter((p) => !loads || loads.includes(p));
  const precision =
    precs.find((p) => p === vp.precision) ??
    precs.find((p) => p === String(pp?.default)) ??
    precs[0];
  const advanced = {
    ...(variant.cur && { [VARIANT]: variant.cur }),
    ...(precision && { [PRECISION]: precision }),
  };
  const est = packSeconds(
    image,
    { kind: "image", length: 1, request: { kind: "image", width: w, height: h, advanced } },
    d,
  );
  const runOff = !a.views
    ? (a.runOff ?? "Runs come with the standard request")
    : !image
      ? "No image model on any host"
      : undefined;
  // what a run takes from it: the model, its params and the size
  const more = {
    model: image?.workflow_id,
    ...(Object.keys(advanced).length ? { advanced } : {}),
    width: w,
    height: h,
  };
  return {
    kind,
    images,
    image,
    setPick,
    vp,
    keep,
    open,
    setOpen,
    w,
    h,
    vreq,
    variant,
    precs,
    precision,
    est,
    runOff,
    more,
  };
}
type ImageSetup = ReturnType<typeof useImageSetup>;

/** The size chip ("2048 × 1152 · Turbo · bf16"): opens SetupPanel. */
function SizeChip({ s }: { s: ImageSetup }) {
  return (
    <button
      type="button"
      className="chip bevel rounded-[10px] bg-s4 text-[12px]"
      aria-expanded={s.open}
      title="Size, variant and precision"
      onClick={() => s.setOpen(!s.open)}
    >
      <SlidersHorizontal size={13} aria-hidden />
      {s.w} × {s.h}
      {s.variant.title ? ` · ${s.variant.title}` : ""}
      {s.precision ? ` · ${s.precision}` : ""}
      <ChevronDown size={13} aria-hidden className={s.open ? "rotate-180" : ""} />
    </button>
  );
}

/** Width, height, variant and precision, remembered per board and kind. */
function SetupPanel({ s }: { s: ImageSetup }) {
  const { vp, keep, w, h, kind } = s;
  if (!s.open) return null;
  return (
    <div
      className="flex flex-wrap items-start gap-3 rounded-xl bg-s2 p-2"
      role="group"
      aria-label="Sheet setup"
    >
      {(["Width", "Height"] as const).map((n, i) => (
        <label key={`${n}${w}x${h}`} className="fld">
          <span className="lb">{n}</span>
          <input
            type="number"
            min={16}
            max={8192}
            className="in h-8 w-20 px-2 text-[12px]"
            defaultValue={i ? h : w}
            onBlur={(e) => {
              const v = side(e.target.value);
              keep({ ...vp, size: { ...vp.size, [kind]: i ? [w, v] : [v, h] } });
            }}
          />
        </label>
      ))}
      <VariantField
        model={s.image}
        req={s.vreq}
        set={(p) => keep({ ...vp, variant: p.advanced?.[VARIANT] as string | undefined })}
      />
      {s.precs.length > 1 && (
        <div className="fld">
          <span className="lb">Precision</span>
          <div className="seg flex-wrap" role="group" aria-label="Precision">
            {s.precs.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={s.precision === p}
                onClick={() => keep({ ...vp, precision: p })}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The board small (frame 6, right): the lanes it is used in, with its blocks lit. */
function MiniBoard({ act: a, lit }: { act: Act; lit: Set<string> }) {
  const d = a.doc;
  const total = Math.max(1, duration(d));
  // only the lanes it is used in (owner, 2026-12-01); none, no bars
  const lanes = d.lanes.filter(
    (l) => !l.hidden && d.blocks.some((b) => b.lane === l.id && lit.has(b.id)),
  );
  if (!lanes.length) return null;
  return (
    <div
      className="flex flex-col gap-1 rounded-xl bg-s2 p-2"
      aria-label="Where it is used, on the board"
      role="img"
    >
      {lanes.map((l) => (
        <div key={l.id} className="flex items-center gap-2">
          <span className="w-16 shrink-0 truncate text-[10px] text-t2">{l.name}</span>
          <span className="relative h-3.5 grow rounded bg-s3">
            {d.blocks
              .filter((b) => b.lane === l.id)
              .map((b) => (
                <span
                  key={b.id}
                  title={`${KIND_NAME[b.kind]} · ${b.name}`}
                  className="absolute top-0.5 bottom-0.5 rounded-sm"
                  style={{
                    left: `${(b.at / total) * 100}%`,
                    width: `max(3px, ${((end(b) - b.at) / total) * 100}%)`,
                    background: lit.has(b.id) ? "var(--a1)" : "var(--s5)",
                  }}
                />
              ))}
          </span>
        </div>
      ))}
    </div>
  );
}
