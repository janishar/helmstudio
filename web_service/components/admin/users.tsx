"use client";
// Settings › Users (plan 62 P5, RedesignHubSystem S9, ModelsSystem M12): every account in a full-width table, New user
// as a dialog, each row's menu (⋯ and right-click: Copy email, Roles…, Reset password…, Disable…). The root admin's
// row is locked: its roles, password and state come from ADMIN_EMAIL / ADMIN_PASSWORD in auth_service's .env.
import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, MoreHorizontal, Power, ShieldCheck } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { ErrorNote, Info, Modal, PageHeader } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { useUser } from "@/components/shell";
import { api, message, ok, type S } from "@/lib/api";
import { useHydrated } from "@/lib/hydrated";

type User = S<"User">;
type Role = S<"GrantableRole">;

/** The roles the admin can give, with what each adds. */
const ROLES: { id: Role; label: string }[] = [
  { id: "user", label: "User · create, gallery, pipelines, timeline" },
  { id: "dev", label: "Dev · also sees jobs and logs" },
];

/** A random 20-character password (URL-safe base64 of 15 random bytes). */
function randomPassword(): string {
  const b = crypto.getRandomValues(new Uint8Array(15));
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/** The path parameter of a user route. */
const uid = (id: string) => ({ params: { path: { id } } });

/** Settings › Users; `initialUsers` is the list read on the server. */
export function UsersAdmin({ initialUsers }: { initialUsers?: User[] }) {
  const me = useUser();
  const [users, setUsers] = useState<User[] | null>(initialUsers ?? null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState("");
  const load = useCallback(() => {
    ok(api.GET("/auth/admin/users"))
      .then((r) => {
        setUsers(r.users);
        setError("");
      })
      .catch((e) => setError(message(e)));
  }, []);
  useEffect(() => {
    if (!initialUsers) load();
  }, [initialUsers, load]);
  const replace = (u: User) =>
    setUsers((list) => list?.map((x) => (x.id === u.id ? u : x)) ?? null);
  // the API returns every account: the browser searches name and email (past 8 users)
  const search = useSearch({
    // the root admin first, as in the mock; the rest keep the API's order
    items: users?.toSorted((a, b) => +b.roles.includes("admin") - +a.roles.includes("admin")),
    text: (u) => [u.name, u.email],
    id: (u) => u.id,
  });

  if (me && !me.roles.includes("admin")) return <p className="m-0 p-6 text-t2">Admins only.</p>;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title="Users"
        search={
          search.show && (
            <SearchField {...search.field} label="Search users" className="w-64 max-md:w-full" />
          )
        }
      >
        <button type="button" className="key h-chip px-4 text-ui" onClick={() => setAdding(true)}>
          New user
        </button>
        <Info>
          There is no public sign-up. Only the root admin creates accounts. The admin role belongs
          to the root account alone (ADMIN_EMAIL in auth_service&apos;s .env) and cannot be granted.
        </Info>
      </PageHeader>
      {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
      {added && (
        <p role="status" className="m-0 text-ui text-t2">
          Added {added}. Share the email and password with them.
        </p>
      )}
      <div className="panel min-h-0 overflow-auto px-2 py-1.5" aria-busy={!users && !error}>
        <table className="w-full min-w-[640px] border-collapse text-ui">
          <thead>
            <tr className="text-left text-micro tracking-[0.04em] text-t2">
              {["Name", "Email", "Roles", "State", "Added", "Actions"].map((h) => (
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
          <tbody>
            {search.shown.map((u) => (
              <UserRow key={u.id} u={u} q={search.q} onChange={replace} onError={setError} />
            ))}
            {users?.length === 0 && (
              <tr>
                <td colSpan={6} className="p-2.5 text-t2">
                  No accounts.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {search.q && !search.shown.length && (
          <NoMatch what="users" onClear={() => search.setQ("")} />
        )}
        {search.q && !!search.shown.length && (
          <p className="mono m-0 px-2.5 py-1.5 text-micro text-t2">
            {search.shown.length} of {users?.length} users
          </p>
        )}
      </div>
      <NewUser
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={(u) => {
          setUsers((list) => [u, ...(list ?? [])]);
          setAdded(u.email);
          setAdding(false);
        }}
      />
    </div>
  );
}

const LOCKED = "Locked · .env";
const ROLE_NAME: Record<string, string> = { admin: "Admin", user: "User", dev: "Dev" };

/** One account (M12): its roles, Active, Disabled or Locked (the root admin), and its menu from the ⋯ and right-click
 * (Roles…, Reset password…, Disable…; the root's greyed, Locked · .env). */
function UserRow({
  u,
  q = "",
  onChange,
  onError,
}: {
  u: User;
  /** the search words, marked */
  q?: string;
  onChange: (u: User) => void;
  onError: (e: string) => void;
}) {
  const [dialog, setDialog] = useState<"roles" | "password" | "disable" | null>(null);
  const hydrated = useHydrated();
  const root = u.roles.includes("admin");
  const cell = "border-b border-s3 p-2.5 whitespace-nowrap";
  async function toggle() {
    try {
      onChange(
        await ok(
          api.PUT("/auth/admin/users/{id}/disabled", {
            ...uid(u.id),
            body: { disabled: !u.disabled },
          }),
        ),
      );
      setDialog(null);
    } catch (e) {
      setDialog(null);
      onError(message(e));
    }
  }
  const menu = (e: React.MouseEvent) =>
    openMenu(e, {
      title: `${u.name} · ${u.email}`,
      items: [
        {
          id: "user.copy_email",
          label: "Copy email",
          icon: Copy,
          onPick: () => void navigator.clipboard?.writeText(u.email),
        },
        "-",
        {
          id: "user.roles",
          label: "Roles…",
          icon: ShieldCheck,
          off: root ? LOCKED : undefined,
          onPick: () => setDialog("roles"),
        },
        {
          id: "user.password",
          label: "Reset password…",
          icon: KeyRound,
          off: root ? LOCKED : undefined,
          onPick: () => setDialog("password"),
        },
        !root && "-",
        !root &&
          (u.disabled
            ? { id: "user.enable", label: "Enable", icon: Power, onPick: () => void toggle() }
            : {
                id: "user.disable",
                label: "Disable…",
                icon: Power,
                danger: true,
                onPick: () => setDialog("disable"),
              }),
      ],
    });
  return (
    <tr className="[&:last-child>td]:border-b-0" onContextMenu={menu}>
      <td className={`${cell} font-semibold`}>
        <Marked text={u.name} q={q} />
      </td>
      <td className={`${cell} mono max-w-[220px] truncate text-meta text-t2`} title={u.email}>
        <Marked text={u.email} q={q} />
      </td>
      <td className={cell}>
        <span className="flex gap-1 leading-[13px]">
          {u.roles.map((r) => (
            <span key={r} className={`tag ${r === "admin" ? "tag-accent" : ""}`}>
              {ROLE_NAME[r] ?? r}
            </span>
          ))}
        </span>
      </td>
      <td className={`${cell} ${u.disabled || root ? "text-t2" : ""}`}>
        {root ? LOCKED : u.disabled ? "Disabled" : "Active"}
      </td>
      <td className={`${cell} mono text-meta text-t2`}>
        {/* the API has only created_at: the date added */}
        {hydrated && new Date(u.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}
      </td>
      <td className={`${cell} w-10 text-right`}>
        <button type="button" className="mo" aria-label={`More for ${u.name}`} onClick={menu}>
          <MoreHorizontal size={16} aria-hidden />
        </button>
        <Modal
          open={dialog === "roles"}
          onClose={() => setDialog(null)}
          title={`Roles of ${u.name}`}
          foot={{
            status: "Signs them out.",
            actions: (
              <button type="submit" form={`roles-${u.id}`} className="key h-key px-[18px]">
                Save
              </button>
            ),
          }}
        >
          <RolesForm u={u} onDone={(x) => (onChange(x), setDialog(null))} />
        </Modal>
        <Modal
          open={dialog === "password"}
          onClose={() => setDialog(null)}
          title={`New password for ${u.name}`}
        >
          <PasswordForm u={u} onDone={() => setDialog(null)} />
        </Modal>
        <Modal
          open={dialog === "disable"}
          onClose={() => setDialog(null)}
          title={`Disable ${u.name}?`}
          foot={{
            status: "Signs them out.",
            actions: (
              <button
                type="button"
                className="danger h-key px-[18px]"
                onClick={() => void toggle()}
              >
                Disable
              </button>
            ),
          }}
        >
          {null}
        </Modal>
      </td>
    </tr>
  );
}

/** Role checkboxes; at least one must stay checked. */
function RoleBoxes({ value, onChange }: { value: Role[]; onChange: (r: Role[]) => void }) {
  return (
    <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
      <legend className="label pb-1.5">Roles</legend>
      {ROLES.map((r) => (
        <label key={r.id} className="flex min-h-8 items-center gap-2.5 text-ui">
          <input
            type="checkbox"
            className="accent-[var(--a1)]"
            checked={value.includes(r.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))
            }
          />
          {r.label}
        </label>
      ))}
    </fieldset>
  );
}

/** Changes an account's roles (its sessions end, so new tokens carry them); Save is in the dialog's foot. */
function RolesForm({ u, onDone }: { u: User; onDone: (u: User) => void }) {
  const [roles, setRoles] = useState<Role[]>(u.roles.filter((r): r is Role => r !== "admin"));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false); // a second Save while the PUT is out does nothing
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !roles.length) return;
    setBusy(true);
    try {
      onDone(await ok(api.PUT("/auth/admin/users/{id}/roles", { ...uid(u.id), body: { roles } })));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form id={`roles-${u.id}`} onSubmit={save} className="flex flex-col gap-4">
      <RoleBoxes value={roles} onChange={setRoles} />
      {error && <ErrorNote>{error}</ErrorNote>}
    </form>
  );
}

/** A password field with a Generate button, shown as text so the admin can pass it on. */
function PasswordField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="label">
        Temporary password
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          className="in"
          type="text"
          autoComplete="off"
          spellCheck={false}
          required
          minLength={10}
          maxLength={256}
          placeholder="At least 10 characters"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className="chip h-[38px] shrink-0"
          onClick={() => onChange(randomPassword())}
        >
          Generate
        </button>
      </div>
    </div>
  );
}

/** Sets a new password (all the account's sessions end); once set, it shows it with Copy (M12 "Password set"). */
function PasswordForm({ u, onDone }: { u: User; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [set, setSet] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await ok(api.PUT("/auth/admin/users/{id}/password", { ...uid(u.id), body: { password } }));
      setSet(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  if (set)
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="m-0 flex items-center gap-2">
          <span className="mono flex-auto text-ui">{password}</span>
          <button
            type="button"
            className="chip h-chip-sm"
            onClick={() => void navigator.clipboard?.writeText(password)}
          >
            Copy
          </button>
        </p>
        <div className="mfoot">
          <span className="mfoot-st">Password set</span>
          <span className="grow" />
          <button type="button" className="key h-key px-[18px]" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    );
  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <PasswordField id={`pw-${u.id}`} value={password} onChange={setPassword} />
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mfoot">
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="key h-key px-[18px]" disabled={busy}>
          Set
        </button>
      </div>
    </form>
  );
}

/** The New user dialog (S9). The name defaults to the part of the email before @ (auth_service decides). */
function NewUser({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: (u: User) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New user"
      width="w-[min(92vw,440px)]"
      foot={{
        actions: (
          <button type="submit" form="new-user" className="key h-key px-[18px]">
            Create user
          </button>
        ),
      }}
    >
      <NewUserForm onAdded={onAdded} />
    </Modal>
  );
}

function NewUserForm({ onAdded }: { onAdded: (u: User) => void }) {
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [roles, setRoles] = useState<Role[]>(["user"]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !roles.length) return;
    setBusy(true);
    setError("");
    try {
      onAdded(await ok(api.POST("/auth/admin/users", { body: { ...form, roles } })));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form id="new-user" onSubmit={submit} className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="u-name" className="label">
          Name
        </label>
        <input
          id="u-name"
          className="in"
          maxLength={200}
          autoComplete="off"
          placeholder="Full name"
          value={form.name}
          onChange={(e) => set("name")(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="u-email" className="label">
          Email
        </label>
        <input
          id="u-email"
          className="in"
          type="email"
          required
          maxLength={254}
          autoComplete="off"
          placeholder="name@company.com"
          value={form.email}
          onChange={(e) => set("email")(e.target.value)}
        />
      </div>
      <PasswordField id="u-pass" value={form.password} onChange={set("password")} />
      <RoleBoxes value={roles} onChange={setRoles} />
      {error && <ErrorNote>{error}</ErrorNote>}
    </form>
  );
}
