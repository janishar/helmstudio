"use client";
// An asset opened (MagicBoard frame 6; plan 39 phase E; Preproduction frames 2-4, plan 51 phase 1): left, its sheet
// picture big (Make sheet: one 2K picture of every angle, API 1.127) with its other views as thumbs (Add a view by
// name, imported from the Gallery as a copy, or a file), its voice as an orb to play or change, a note; right, where
// it is used, lit on a small board. "new" makes one first (kind, name, handle). Each view has its right-click menu.
// A freeform asset (plan 52; Preproduction frames 10-12): no sheet or voice; New asset takes a prompt and a size, and
// Add picture a name, a prompt and a size; its pictures go in whole.
import { SavedTextArea } from "@/components/expand-text";
import { stored } from "@/lib/hydrated";
import { useRef, useState } from "react";
import {
  ChevronDown,
  Images,
  Maximize2,
  Mic,
  MoreHorizontal,
  Play,
  Plus,
  RotateCcw,
  Upload,
} from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { ErrorNote, Modal } from "@/components/kit";
import { FullScreen } from "@/components/media";
import { KIND_NAME } from "@/components/magic/icons";
import { assetMenu, viewMenu, type Act } from "@/components/magic/menus";
import { ChipPop, VariantField, useModelList, useVariant } from "@/components/magic/request";
import { SheetBoxes, useDraft } from "@/components/magic/sheet-spec";
import { bare, kindSpec } from "@/lib/magic-sheet";
import { message, type S } from "@/lib/api";
import { useVoice, useVoices } from "@/lib/library";
import {
  ASSET_KIND_CLS,
  ASSET_KIND_NAME,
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
      heading={
        asset && (
          <span className="flex min-w-0 items-center gap-2">
            <span className={`kb ${ASSET_KIND_CLS[asset.kind]}`}>
              {ASSET_KIND_NAME[asset.kind]}
            </span>
            <span className="truncate">
              @{asset.handle} · {asset.name}
            </span>
          </span>
        )
      }
      end={
        asset && (
          <>
            <UsedIn
              act={act}
              x={asset}
              onOpen={(b) => {
                onOpen(b);
                close();
              }}
            />
            <button
              type="button"
              className="chip bevel h-8 w-8 justify-center rounded-field bg-s4 px-0"
              aria-label="More"
              onClick={(e) => openMenu(e, assetMenu(act, asset, true))}
            >
              <MoreHorizontal size={14} aria-hidden />
            </button>
          </>
        )
      }
      width={asset ? "w-[min(96vw,1120px)]" : "w-[min(94vw,460px)]"}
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
          </div>
        </>
      )}
      {name && bad && <span className="text-[12px] text-bad">{bad}</span>}
      <div className="flex items-center gap-2">
        <span className="grow" />
        <button
          type="button"
          className="h-9 rounded-field px-3.5 text-[13px] font-medium text-t2"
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

type Tab = "sheet" | "views" | "voice";

function Body({
  act: a,
  x,
  kinds,
  runs,
  gallery,
  onImport,
}: {
  act: Act;
  x: Asset;
  kinds: Kinds | null;
  runs: AssetRun[];
  gallery: boolean;
  onImport: (asset?: string) => void;
}) {
  const d = a.doc;
  const voices = useVoices();
  const voice = useVoice(x.voice_id);
  const file = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("sheet");
  const running = runs.filter(
    (r) => (r.status === "queued" || r.status === "running") && !r.takes.length,
  );
  const failed = runs.findLast((r) => r.status === "failed" && !r.takes.length);
  const making = running.some((r) => isSheet(r.view));
  // API 1.163: the sheet's own settings (its take's model, size and params; its drawn spec's detail) until changed here
  const sheet = sheetTake(x);
  const takeOf = useTakes(x.sheet);
  const st = useImageSetup(a, x.kind, kinds, sheet ? takeOf(sheet) : undefined);
  const { images, image, w, h, runOff } = st;
  const free = x.kind === "freeform";
  // API 1.125: Reference off: the views from their prompts only, not the first sheet picture (the sheet stays)
  const [noRef, setNoRef] = useState(false);
  // a sheet view full screen (the media viewer: Esc closes, the arrows step through the sheet)
  const [full, setFull] = useState<number | null>(null);
  const fullTake = full != null ? takeOf(x.sheet[full]) : null;
  // the big one: the picked thumb, else the sheet picture, else the first view
  const [picked, setPicked] = useState<string | null>(null);
  const big =
    (picked && x.sheet.includes(picked) ? picked : undefined) ?? sheetTake(x) ?? x.sheet[0];
  const [detail, setDetail] = useState(() => (sheet && x.specs?.[sheet]?.detail) || "");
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
  const drawn = sheet ? x.specs?.[sheet] : undefined; // a sheet made before 1.163 kept its boxes only there
  const spec = free ? undefined : (x.spec ?? (drawn && bare(drawn)) ?? draft ?? kindSpec(x.kind));
  const bigSpec = big ? x.specs?.[big] : undefined;
  const makeSheet = () =>
    a.views?.(x.id, [], {
      ...common,
      width: w,
      height: h,
      ...(x.kind !== "character" && detail.trim() && { detail: detail.trim() }),
      ...(spec && { spec: bare(spec) }),
    });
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
  // MD3: the one key at the foot, Make sheet (Redraw once there is one) or a freeform asset's Add
  const est =
    st.est != null ? (
      <small className="mono font-normal opacity-75">{estText(st.est)}</small>
    ) : null;
  const actions = free ? (
    <button
      type="button"
      className="key flex h-key items-center gap-1.5 rounded-field px-4 text-ui"
      disabled={nameOff || !prompt.trim()}
      title={runOff}
      onClick={addPicture}
    >
      Add {est}
    </button>
  ) : (
    <button
      type="button"
      className="key flex h-key items-center gap-1.5 rounded-field px-4 text-ui"
      disabled={!!runOff || making}
      title={runOff ?? (making ? "Being made" : undefined)}
      onClick={makeSheet}
    >
      {sheetTake(x) ? "Redraw sheet" : "Make sheet"} {est}
    </button>
  );
  const status = failed ? (
    <span className="text-bad">
      {failed.view} failed: {failed.error ?? "failed"}
    </span>
  ) : undefined;

  const thumbs = (
    <div
      className="flex shrink-0 gap-1.5 overflow-x-auto p-0.5"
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
          className={`relative aspect-[4/3] w-24 shrink-0 rounded-field bg-s3 bg-cover bg-center ${t === big ? "shadow-[0_0_0_2px_var(--a1)]" : ""}`}
          style={{ backgroundImage: a.takes[t]?.art }}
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
          <span className="absolute bottom-1 left-1 max-w-[calc(100%-8px)] truncate rounded bg-black/60 px-1 text-micro text-white">
            {viewName(x, t)}
          </span>
        </button>
      ))}
      {running.map((r) => (
        <div
          key={r.run_id}
          className="relative grid aspect-[4/3] w-24 shrink-0 place-items-center rounded-field bg-s3"
          role="listitem"
        >
          <span className="mst run">{r.progress ?? 0}%</span>
          <span className="absolute bottom-1 left-1 max-w-[calc(100%-8px)] truncate text-micro text-t2">
            {r.view}
          </span>
        </div>
      ))}
      {upload && (
        <div
          className="grid aspect-[4/3] w-24 shrink-0 place-items-center rounded-field bg-s2 text-micro text-t2"
          role="status"
        >
          {upload}
        </div>
      )}
      <button
        type="button"
        aria-label={free ? "Add picture" : "Add a view"}
        className="grid aspect-[4/3] w-24 shrink-0 place-items-center rounded-field text-t2 shadow-[inset_0_0_0_1.5px_var(--dash)]"
        onClick={() => {
          if (!free) setTab("views");
          setTimeout(() => nameIn.current?.focus());
        }}
      >
        <Plus size={16} aria-hidden />
      </button>
    </div>
  );

  const sizeRow = (
    <div className="flex flex-wrap items-center gap-2">
      {!free && (
        <label
          className="flex items-center gap-2 text-meta"
          title={x.sheet.length ? undefined : "No views yet"}
        >
          <button
            type="button"
            role="switch"
            aria-checked={!(noRef && !!x.sheet.length)}
            aria-label="Reference"
            disabled={!x.sheet.length}
            className="dk-tog"
            onClick={() => setNoRef(!noRef)}
          />
          Reference
        </label>
      )}
      <span className="grow" />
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
      <SizeChip s={st} />
    </div>
  );

  const fromGallery = (
    <>
      <button
        type="button"
        className="chip bevel self-start rounded-field bg-s4"
        disabled={!gallery}
        title={gallery ? "A take or an Element, as a copy" : "The Gallery is in studio"}
        onClick={() => onImport(x.id)}
      >
        <Images size={13} aria-hidden />
        From Gallery
      </button>
      <button
        type="button"
        className="chip bevel self-start rounded-field bg-s4"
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
    </>
  );

  return (
    <div className="mg-add flex min-h-0 flex-col gap-3">
      {error && <ErrorNote>{error}</ErrorNote>}
      {/* two columns, no scrolling at 1440 × 900 (MD3): the sheet and its thumbs left; Sheet · Views · Voice right */}
      <div className="grid min-h-0 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="flex min-w-0 flex-col gap-2.5" aria-label={free ? "Pictures" : "Sheet"}>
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
                className={`w-full rounded-xl bg-black bg-contain bg-center bg-no-repeat md:max-h-[calc(100dvh-24rem)] ${box}`}
                style={{ ...shape, backgroundImage: a.takes[big]?.art }}
                title={`${viewName(x, big)} · ${a.takes[big]?.width || w} × ${a.takes[big]?.height || h}`}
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
                    className="chip bevel rounded-field bg-s4"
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
              className={`grid w-full place-items-center rounded-xl bg-s3 text-meta text-t2 md:max-h-[calc(100dvh-24rem)] ${box}`}
              style={shape}
            >
              {making || (free && running.length) ? "Making…" : free ? "No picture" : "No sheet"}
            </div>
          )}
          {thumbs}
        </section>
        <div className="flex min-w-0 flex-col gap-3">
          {free ? (
            <>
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
              {sizeRow}
              <div className="flex flex-wrap gap-2">{fromGallery}</div>
            </>
          ) : (
            <>
              <div className="seg self-start" role="tablist" aria-label="Asset">
                {(
                  [
                    ["sheet", "Sheet"],
                    ["views", "Views"],
                    ...(x.kind === "character" ? [["voice", "Voice"]] : []),
                  ] as [Tab, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {tab === "sheet" && (
                <>
                  <SavedTextArea
                    expand={`Note · @${x.handle}`}
                    aria-label="Note"
                    className="in min-h-[64px] px-2.5 py-2 text-[13px] leading-[19px]"
                    saved={x.note ?? ""}
                    placeholder="Note"
                    onSave={(note) => set({ note })}
                  />
                  {x.kind !== "character" && (
                    <input
                      aria-label="Detail"
                      className="in h-8 px-2 text-[12px]"
                      maxLength={120}
                      value={detail}
                      placeholder={x.kind === "prop" ? "the brass clasp" : "the ticket window"}
                      onChange={(e) => setDetail(e.target.value)}
                    />
                  )}
                  {spec && (
                    <SheetBoxes
                      act={a}
                      x={x}
                      spec={spec}
                      redraft={a.board ? fetchDraft : undefined}
                      size={sizeRow}
                    />
                  )}
                </>
              )}
              {tab === "views" && (
                <div className="flex flex-col gap-2" role="tabpanel" aria-label="Views">
                  <div className="flex items-center gap-2">
                    <input
                      ref={nameIn}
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
                      className="chip bevel rounded-field bg-s4"
                      disabled={nameOff}
                      title={runOff}
                      onClick={addView}
                    >
                      Add
                    </button>
                  </div>
                  {fromGallery}
                </div>
              )}
              {tab === "voice" && (
                <div className="flex flex-col gap-2" role="tabpanel" aria-label="Voice">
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
                  </div>
                  <button
                    type="button"
                    className="chip bevel self-start rounded-field bg-s4"
                    aria-haspopup="menu"
                    onClick={(e) =>
                      openMenu(e, {
                        title: "Voice",
                        items: [
                          {
                            label: "No voice",
                            checked: !x.voice_id,
                            onPick: () => set({ voice_id: null }),
                          },
                          ...(voices ?? []).map((v) => ({
                            label: v.name,
                            checked: x.voice_id === v.id,
                            onPick: () => set({ voice_id: v.id }),
                          })),
                        ],
                      })
                    }
                  >
                    Change voice
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {/* the dialog's foot (RedesignDialogs 4.1): a failed run's line, the one key */}
      <div className="mfoot">
        {status && <span className="mfoot-st">{status}</span>}
        <span className="grow" />
        {actions}
      </div>
    </div>
  );
}

/** "Used in 12 ▾" (MD5): where the asset is used, as chips (a pick selects it on the board) and the board small. */
function UsedIn({ act: a, x, onOpen }: { act: Act; x: Asset; onOpen: (block: string) => void }) {
  const used = usedIn(a.doc, x.id);
  return (
    <ChipPop
      label="Used in"
      value={used.length}
      below
      width={360}
      chip={{
        className: "chip bevel rounded-field bg-s4",
        body: (
          <>
            Used in <span className="mono">{used.length}</span>
            <ChevronDown size={13} aria-hidden />
          </>
        ),
      }}
    >
      <section className="flex min-w-0 flex-col gap-2.5" aria-label="Used in">
        <h3 className="m-0 text-[13px]">
          Used in <span className="mono text-t2">{used.length}</span>
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {used.map((b) => (
            <button key={b.id} type="button" className="rc big lk" onClick={() => onOpen(b.id)}>
              {b.name.split(" · ")[0]}
            </button>
          ))}
          {!used.length && <span className="text-meta text-t2">Not used yet</span>}
        </div>
        <MiniBoard act={a} lit={new Set(used.map((b) => b.id))} />
      </section>
    </ChipPop>
  );
}

/** Make views' model (API 1.89), size, variant and precision (API 1.98) for an asset of a kind: the board's picks,
 * else studio's size (sheetSize), the workflow's own variant and the precision the variant loads at (the workflow's
 * default when it can); the model the user's pick, else a real one (Echo, env fake, only when it is the only one).
 * API 1.163: an asset's sheet take sets them all (its model, size, variant and precision) until changed here. */
function useImageSetup(a: Act, kind: AssetKind, kinds: Kinds | null, sheet?: S<"Take"> | null) {
  const d = a.doc;
  const images = kindOf(kinds, "image")?.models ?? [];
  const made = sheet?.made_with;
  const [pick, setPick] = useState("");
  const image =
    images.find((m) => m.workflow_id === (pick || made?.workflow_id)) ??
    images.find((m) => m.env !== "fake") ??
    images[0];
  const [own, setOwn] = useState(false);
  const [mine, setVp] = useState(() => readPick(a.board));
  const text = (v: unknown) => (typeof v === "string" ? v : undefined);
  const vp: ViewsPick =
    !own && made && sheet?.width && sheet.height
      ? {
          ...mine,
          size: { ...mine.size, [kind]: [sheet.width, sheet.height] },
          variant: text(made.inputs[VARIANT]),
          precision: text(made.inputs[PRECISION]),
        }
      : mine;
  const keep = (p: ViewsPick) => {
    setOwn(true);
    setVp(p);
    savePick(a.board, p);
  };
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

/** The size chip (MD4: "2048 × 2048 ▾"; its variant and precision after): its popup W × H, the quick sizes (the long
 * side, the shape kept), the variant and the precision, remembered per board and kind. */
function SizeChip({ s }: { s: ImageSetup }) {
  const { vp, keep, w, h, kind } = s;
  const put = (nw: number, nh: number) => keep({ ...vp, size: { ...vp.size, [kind]: [nw, nh] } });
  return (
    <ChipPop
      label="Size"
      value={`${w} × ${h}`}
      below
      width={300}
      chip={{
        className: "chip bevel rounded-field bg-s4 text-[12px]",
        body: (
          <>
            {w} × {h}
            {s.variant.title ? ` · ${s.variant.title}` : ""}
            {s.precision ? ` · ${s.precision}` : ""}
            <ChevronDown size={13} aria-hidden />
          </>
        ),
      }}
    >
      <span className="flex items-center gap-2" key={`${w}x${h}`}>
        {(["Width", "Height"] as const).map((n, i) => (
          <span key={n} className="contents">
            {i > 0 && <span className="text-t2">×</span>}
            <input
              type="number"
              aria-label={n}
              min={16}
              max={8192}
              className="in mono h-8 w-24 px-2 text-[13px]"
              defaultValue={i ? h : w}
              onBlur={(e) => {
                const v = side(e.target.value);
                if (i) put(w, v);
                else put(v, h);
              }}
            />
          </span>
        ))}
      </span>
      <span className="flex gap-1.5" role="group" aria-label="Sizes">
        {[1024, 1536, 2048].map((n) => {
          // the long side n, the shape kept (a multiple of 16)
          const r = h / w;
          const nw = r > 1 ? Math.round(n / r / 16) * 16 : n;
          const nh = r > 1 ? n : Math.round((n * r) / 16) * 16;
          return (
            <button
              key={n}
              type="button"
              className={`chip sm ${Math.max(w, h) === n ? "on" : ""}`}
              aria-pressed={Math.max(w, h) === n}
              onClick={() => put(nw, nh)}
            >
              {n}
            </button>
          );
        })}
      </span>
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
    </ChipPop>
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
          <span className="w-16 shrink-0 truncate text-[11px] text-t2">{l.name}</span>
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
