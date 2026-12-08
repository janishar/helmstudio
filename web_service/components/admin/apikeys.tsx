"use client";
// Settings › API keys (plan 62 P5; RedesignHubSystem S10, ModelsSystem M16): Active · Revoked with their counts, each
// key's prefix and dates, its menu (⋯ and right-click: Copy prefix, Revoke… as a dialog); New key opens a dialog with the
// server command that makes one (it prints the full key once; alpha.12 row 29, owner: "in poupup").
import { useCallback, useEffect, useState } from "react";
import { Copy, MoreHorizontal, Trash2 } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { ErrorNote, Info, Modal, PageHeader } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { api, message, ok, type S } from "@/lib/api";
import { CLIENT_NOTE, CREATE_COMMAND, keyCounts, keyOrder, lastUsed } from "@/lib/apikeys";
import { when } from "@/lib/format";
import { useHydrated } from "@/lib/hydrated";

type Key = S<"ApiKey">;

export function ApiKeysAdmin() {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState<Key | null>(null);
  const [adding, setAdding] = useState(false);
  const hydrated = useHydrated();
  const load = useCallback(() => {
    ok(api.GET("/auth/admin/apikeys"))
      .then((l) => {
        setKeys(l.api_keys);
        setNow(Date.now());
        setError("");
      })
      .catch((e) => setError(message(e)));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  async function revoke(k: Key) {
    try {
      await ok(api.DELETE("/auth/admin/apikeys/{id}", { params: { path: { id: k.id } } }));
      setRevoking(null);
      load();
    } catch (e) {
      setRevoking(null);
      setError(message(e));
    }
  }
  const counts = keyCounts(keys ?? []);
  // revoked keys never leave the list: Active · Revoked, with their counts (S10)
  const [revoked, setRevoked] = useState(false);
  const search = useSearch({
    items: keyOrder(keys ?? []).filter((k) => revoked === !!k.revoked_at),
    text: (k) => [k.client, k.prefix],
    id: (k) => k.id,
  });
  const cell = "border-b border-s3 p-2.5";
  return (
    <>
      <div className="flex min-w-0 flex-col gap-4">
        <PageHeader
          title="API keys"
          context={
            <span className="flex items-center text-ui text-t2">
              Kong gateway
              <Info>
                Kong checks the API key on every request. It identifies the calling application; the
                user is identified separately by their sign-in token.
              </Info>
            </span>
          }
          tabs={
            <div className="seg" role="tablist" aria-label="Keys">
              {(
                [
                  [false, "Active", counts.active],
                  [true, "Revoked", counts.revoked],
                ] as const
              ).map(([r, label, n]) => (
                <button
                  key={label}
                  type="button"
                  role="tab"
                  aria-selected={revoked === r}
                  onClick={() => setRevoked(r)}
                >
                  {label} {keys ? n : "–"}
                </button>
              ))}
            </div>
          }
          search={
            search.show && (
              <SearchField {...search.field} label="Search keys" className="w-56 max-md:w-full" />
            )
          }
        >
          <button type="button" className="key h-chip px-4 text-ui" onClick={() => setAdding(true)}>
            New key
          </button>
        </PageHeader>
        {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
        <div className="panel min-h-0 overflow-auto px-2 py-1.5" aria-busy={!keys && !error}>
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead>
              <tr className="text-left text-[11px] tracking-[0.04em] text-t2">
                {[
                  "Client",
                  "Key prefix",
                  "Created",
                  revoked ? "Revoked" : "Last used",
                  "Actions",
                ].map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="sticky -top-1.5 z-[1] border-b border-s3 bg-s1 p-2.5 font-semibold"
                  >
                    {h === "Actions" ? <span className="sr-only">{h}</span> : h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {search.shown.map((k) => {
                // the row's menu (⋯ and right-click): Copy prefix, Revoke…; a revoked key's Copy prefix only
                const menu = (e: React.MouseEvent) =>
                  openMenu(e, {
                    title: `${k.client} · ${k.prefix}…`,
                    items: [
                      {
                        id: "key.copy_prefix",
                        label: "Copy prefix",
                        icon: Copy,
                        onPick: () => void navigator.clipboard?.writeText(k.prefix),
                      },
                      !k.revoked_at && "-",
                      !k.revoked_at && {
                        id: "key.revoke",
                        label: "Revoke…",
                        icon: Trash2,
                        danger: true,
                        onPick: () => setRevoking(k),
                      },
                    ],
                  });
                return (
                  <tr key={k.id} className="whitespace-nowrap" onContextMenu={menu}>
                    <td className={`${cell} font-semibold ${k.revoked_at ? "text-t2" : ""}`}>
                      <Marked text={k.client} q={search.q} />
                      {CLIENT_NOTE[k.client] && <Info>{CLIENT_NOTE[k.client]}</Info>}
                    </td>
                    <td className={`${cell} mono text-meta text-t2`}>
                      <Marked text={k.prefix} q={search.q} />…
                    </td>
                    <td className={`${cell} mono text-meta text-t2`}>
                      {hydrated ? when(k.created_at) : ""}
                    </td>
                    <td className={`${cell} mono text-meta text-t2`}>
                      {!hydrated
                        ? ""
                        : k.revoked_at
                          ? when(k.revoked_at)
                          : lastUsed(k.last_used_at, now, when)}
                    </td>
                    <td className={`${cell} w-10 text-right`}>
                      <button
                        type="button"
                        className="mo"
                        aria-label={`More for ${k.client}`}
                        onClick={menu}
                      >
                        <MoreHorizontal size={16} aria-hidden />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {keys?.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-2.5 text-t2">
                    No keys yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {search.q && !search.shown.length && (
            <NoMatch what="keys" onClear={() => search.setQ("")} />
          )}
        </div>
      </div>
      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="New key"
        heading={
          <span className="flex items-center">
            New key
            <Info>
              Keys are made on the server, not in the browser. Run the command where the auth
              service runs; the new key appears in this list.
            </Info>
          </span>
        }
        width="w-[min(94vw,560px)]"
      >
        <NewKey />
      </Modal>
      <Modal
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title={`Revoke ${revoking?.client ?? ""}?`}
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key px-[18px]"
              onClick={() => revoking && void revoke(revoking)}
            >
              Revoke
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">
          <span className="mono">{revoking?.prefix}…</span> stops within a minute. No undo.
        </p>
      </Modal>
    </>
  );
}

/** The New key dialog's body: keys are made on the server, never in the browser. */
function NewKey() {
  const [copied, setCopied] = useState(false);
  const box = "flex flex-col gap-2.5 rounded-[18px_18px_18px_8px] bg-s2 p-3.5";
  const code =
    "mono m-0 rounded-field bg-inset px-3 py-2.5 text-[12px] leading-[18px] font-medium break-all whitespace-pre-wrap text-a1";
  return (
    <div className="flex flex-col gap-3.5">
      <div className={box}>
        <span className="heading">Run where the auth service runs</span>
        <pre className={code} aria-label="Command to create a key">
          <code>{CREATE_COMMAND}</code>
        </pre>
        <pre className={code} aria-label="Example">
          <code>docker compose -f deploy/docker-compose.yml run --rm -T auth apikey helm</code>
        </pre>
        <button
          type="button"
          className="chip bevel self-start"
          onClick={() =>
            void navigator.clipboard
              ?.writeText(CREATE_COMMAND)
              .then(() => setCopied(true))
              .catch(() => undefined)
          }
        >
          {copied ? "Copied" : "Copy command"}
        </button>
      </div>
      <div className={`${box} flex-row items-center`}>
        <span className="tag tag-accent shrink-0">Shown once</span>
        <span className="min-w-0 text-[13px]">
          Copy the full key when it prints
          <Info>
            Only the prefix is stored for display. A lost key cannot be shown again; revoke it and
            make a new one.
          </Info>
        </span>
      </div>
      <div className={box}>
        <span className="heading">Who holds which key</span>
        {[
          ["Browser", "none"],
          ["Web backend", "web"],
          ["helm CLI", "helm"],
        ].map(([who, key]) => (
          <div key={who} className="flex justify-between gap-2.5 text-[13px]">
            <span>{who}</span>
            <span className="mono text-[12px] text-t2">{key}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
