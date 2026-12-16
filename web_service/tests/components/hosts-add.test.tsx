// @vitest-environment jsdom
// Plan 83 · Add a machine (docs/mock/Hosts.dc.html A1-A10): the dialog's states (name taken, Tunnel's SSH, Direct
// greyed without a link, the command, Waiting → Joining → Connected, Expired → New command), the host menu (an added
// host vs a config one), Rename, the Remove confirm and the Link popup (compose stack vs the Mac app).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import hostList from "../../../contracts/fixtures/http/HostList.valid.json";
import command from "../../../contracts/fixtures/http/HostCommand.valid.json";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { answer } from "./helpers";
import { why } from "./why";

vi.mock("@/components/shell", () => ({
  useUser: () => ({ id: "u1", roles: ["admin"] }),
  useAssistantApi: () => null,
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (globalThis as { helmDesktop?: unknown }).helmDesktop;
});

const { HostsAdmin } = await import("@/components/admin/hosts");
const { AddMachine } = await import("@/components/admin/host-add");

const NOW = Date.parse("2026-12-15T15:10:00Z"); // 50 min before the fixture command's end
const cmd = command as S<"HostCommand">;
const mac = hostList.hosts as S<"Host">[];
const lab = (join: S<"HostMachine">["join"]): S<"HostMachine"> => ({ ...cmd.host, join });
const labLive = { ...mac[0], host: "lab", label: "Lab box", added: "app" } as S<"Host">;

/** a chip's popup: a native popover, hidden in jsdom (no :popover-open), so `hidden` queries and by its attribute */
const popup = (name: string, root: HTMLElement = document.body) =>
  within(root)
    .getAllByRole("dialog", { hidden: true })
    .find((x) => x.getAttribute("aria-label") === name)!;
const opt = (pop: HTMLElement, name: RegExp | string) =>
  within(pop).getByRole("button", { name, hidden: true });

const rows = () => [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")];
const labels = () => rows().map((b) => b.querySelector(".lb")!.textContent);
const item = (name: string) => rows().find((x) => x.querySelector(".lb")!.textContent === name)!;

function stack(list: Partial<S<"HostList">>) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const log =
    (method: string, path: string, data: unknown, status = 200) =>
    (init: { body?: unknown }) => {
      calls.push({ method, path, body: init.body });
      return { data, status };
    };
  answer("GET", {
    "/v1/studio/hosts": () => ({ data: { hosts: mac, ...list } }),
    "/v1/studio/queue": () => ({ data: { runs: [], hosts: [] } }),
    "/v1/studio/models": () => ({ data: { models: [] } }),
    "/auth/admin/users": () => ({ data: { users: [] } }),
  });
  answer("POST", {
    "/v1/studio/admin/hosts": log("POST", "add", cmd, 201),
    "/v1/studio/admin/hosts/{host}/command": log("POST", "command", cmd, 201),
  });
  answer("PATCH", {
    "/v1/studio/admin/hosts/{host}": log("PATCH", "label", { host: "lab", label: "Lab 2" }),
  });
  answer("DELETE", { "/v1/studio/admin/hosts/{host}": log("DELETE", "remove", undefined, 204) });
  return calls;
}

describe("Add a machine", () => {
  it("asks the name, SSH for a tunnel, greys Direct without a link, says Name taken", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); // the fixture command expires 2026-12-15 16:00Z
    vi.setSystemTime(NOW);
    const calls = stack({ machines: [], link: null });
    render(<HostsAdmin />);
    expect(await screen.findByRole("button", { name: "Link: off" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a machine" }));
    const dlg = await screen.findByRole("dialog", { name: "Add a machine" });
    const make = within(dlg).getByRole("button", { name: "Make command" });
    fireEvent.change(within(dlg).getByLabelText("Name"), { target: { value: "mac" } });
    expect(within(dlg).getByText("Name taken")).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText("Name"), { target: { value: "Lab" } });
    expect(within(dlg).queryByText("Name taken")).toBeNull(); // lower-cased as typed
    expect(make.hasAttribute("disabled")).toBe(true); // Tunnel needs SSH
    // the Link chip's popup: Direct greyed with its reason
    const direct = opt(popup("Link", dlg), /Direct/);
    expect(direct.getAttribute("aria-disabled")).toBe("true");
    expect(direct.textContent).toContain("No link set");
    fireEvent.change(within(dlg).getByLabelText("Label"), { target: { value: "Lab box" } });
    fireEvent.change(within(dlg).getByLabelText("SSH"), { target: { value: "ali@203.0.113.7" } });
    fireEvent.click(opt(popup("Machine", dlg), "Mac"));
    expect(within(dlg).getByRole("button", { name: /Machine/ }).textContent).toContain("Mac");
    fireEvent.click(make);
    await waitFor(() => expect(calls.find((c) => c.path === "add")).toBeTruthy());
    expect(calls.find((c) => c.path === "add")!.body).toEqual({
      name: "lab",
      label: "Lab box",
      machine: "mac",
      link: "tunnel",
      ssh: { target: "ali@203.0.113.7", port: 22 },
    });
    // step 2: the command (the fixture's is an NVIDIA one), the tunnel's line, Waiting
    expect(await within(dlg).findByText(cmd.command)).toBeTruthy();
    expect(within(dlg).getByText("Linux · WSL2")).toBeTruthy();
    expect(within(dlg).getByText(cmd.stack_command!)).toBeTruthy();
    expect(within(dlg).getByRole("status").textContent).toBe("Waiting for the machine…");
  });

  it("a 409 is Name taken; Direct with a link skips SSH", async () => {
    stack({ machines: [], link: "studio.tail1234.ts.net" });
    answer("POST", {
      "/v1/studio/admin/hosts": () => ({ status: 409, error: { detail: "Host exists." } }),
    });
    render(<HostsAdmin />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a machine" }));
    const dlg = await screen.findByRole("dialog", { name: "Add a machine" });
    const direct = opt(popup("Link", dlg), /Direct/);
    expect(direct.textContent).toContain("studio.tail1234.ts.net");
    fireEvent.click(direct);
    expect(within(dlg).queryByLabelText("SSH")).toBeNull();
    fireEvent.change(within(dlg).getByLabelText("Name"), { target: { value: "gcp" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Make command" }));
    expect(await within(dlg).findByText("Name taken")).toBeTruthy();
  });

  it("Waiting → Joining → Connected with the GPU; Expired → New command", async () => {
    const calls = stack({ machines: [lab("waiting")], link: null });
    const props = {
      open: true,
      onClose: () => undefined,
      start: cmd,
      link: null,
      onChange: () => undefined,
    };
    const { rerender } = render(
      <AddMachine {...props} hosts={mac} machines={[lab("waiting")]} now={NOW} />,
    );
    const status = () => screen.getByRole("status").textContent;
    expect(status()).toBe("Waiting for the machine…");
    expect(screen.getByText("Expires in 50 min")).toBeTruthy();
    rerender(<AddMachine {...props} hosts={mac} machines={[lab("joining")]} now={NOW} />);
    expect(status()).toBe("Joining…");
    const live = {
      ...labLive,
      device: { kind: "cuda", name: "NVIDIA RTX PRO 6000", memory_total_gb: 96 },
    } as S<"Host">;
    rerender(<AddMachine {...props} hosts={[...mac, live]} machines={[lab(null)]} now={NOW} />);
    expect(status()).toBe("ConnectedNVIDIA RTX PRO 6000 · 96 GB");
    expect(screen.queryByText(/Expires in/)).toBeNull();
    // the clock ran out unused
    rerender(
      <AddMachine
        {...props}
        hosts={mac}
        machines={[lab("waiting")]}
        now={Date.parse("2026-12-15T16:01:00Z")}
      />,
    );
    expect(status()).toBe("Command expired");
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New command" }));
    await waitFor(() => expect(calls.map((c) => c.path)).toEqual(["command"]));
    expect(calls[0].body).toEqual({ link: "tunnel", ssh: { target: "ali@203.0.113.7", port: 22 } });
  });
});

describe("a host's menu", () => {
  it("an added host: label with its id, Rename…, Copy command, Remove… with its confirm", async () => {
    const calls = stack({ hosts: [...mac, labLive], machines: [lab(null)], link: null });
    render(<HostsAdmin />);
    const card = (await screen.findAllByRole("region")).find((r) =>
      r.getAttribute("aria-label")!.startsWith("lab "),
    )!;
    expect(within(card).getByRole("heading", { name: "Lab box" })).toBeTruthy();
    expect(within(card).getByText("lab")).toBeTruthy();
    fireEvent.contextMenu(card, { button: 2, clientX: 50, clientY: 10 });
    expect(document.querySelector(".cm .hd")?.textContent).toBe("Lab box · lab");
    expect(labels()).toEqual([
      "Settings…",
      "Rename…",
      "Copy command",
      "Unload all…",
      "Evict all…",
      "Remove…",
    ]);
    act(() => fireEvent.click(item("Rename…")));
    const ren = await screen.findByRole("dialog", { name: "Rename host" });
    expect((within(ren).getByLabelText("Id") as HTMLInputElement).readOnly).toBe(true);
    fireEvent.change(within(ren).getByLabelText("Label"), { target: { value: "  " } });
    fireEvent.click(within(ren).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === "label")?.body).toEqual({ label: null }),
    );

    fireEvent.click(within(card).getByRole("button", { name: "More for lab" }));
    act(() => fireEvent.click(item("Remove…")));
    const rm = await screen.findByRole("dialog", { name: "Remove lab?" });
    expect(within(rm).getByText("Its login and storage key stop now.")).toBeTruthy();
    fireEvent.click(within(rm).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls.some((c) => c.path === "remove")).toBe(true));

    // Copy command mints a new one and opens it
    fireEvent.click(within(card).getByRole("button", { name: "More for lab" }));
    act(() => fireEvent.click(item("Copy command")));
    const add = await screen.findByRole("dialog", { name: "Add a machine" });
    expect(await within(add).findByText(cmd.command)).toBeTruthy();
  });

  it("a waiting machine has its own card; a config host greys Remove", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      stack({ machines: [lab("waiting")], link: null });
      render(<HostsAdmin />);
      const card = (await screen.findAllByRole("region")).find((r) =>
        r.getAttribute("aria-label")!.startsWith("lab "),
      )!;
      expect(card.getAttribute("aria-label")).toBe("lab Waiting");
      expect(within(card).getByText("Expires in 50 min")).toBeTruthy();
      expect(within(card).getByText("Tunnel")).toBeTruthy();
      const macCard = (await screen.findAllByRole("region")).find((r) =>
        r.getAttribute("aria-label")!.startsWith("mac "),
      )!;
      fireEvent.contextMenu(macCard, { button: 2, clientX: 50, clientY: 10 });
      expect(labels()).not.toContain("Copy command");
      expect(item("Remove…").getAttribute("aria-disabled")).toBe("true");
      expect(why(item("Remove…"))).toBe("Set in make-secrets");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the Link popup", () => {
  it("a compose stack: the make line for the typed address", async () => {
    stack({ machines: [], link: null });
    render(<HostsAdmin />);
    await screen.findByRole("button", { name: "Link: off" });
    const pop = popup("Link");
    fireEvent.change(within(pop).getByLabelText("Address"), {
      target: { value: "studio.tail1234.ts.net" },
    });
    expect(within(pop).getByText("make up STACK_LINK=studio.tail1234.ts.net")).toBeTruthy();
    expect(within(pop).getByText("4443 NATS · TLS")).toBeTruthy();
    expect(within(pop).queryByRole("button", { name: "Save", hidden: true })).toBeNull();
  });

  it("the Mac app: Save sets it, Turn off clears it", async () => {
    const setLink = vi.fn(() => Promise.resolve());
    (globalThis as { helmDesktop?: unknown }).helmDesktop = { setLink };
    stack({ machines: [], link: "old.local" });
    render(<HostsAdmin />);
    await screen.findByRole("button", { name: "Link: old.local" });
    const pop = popup("Link");
    expect(within(pop).getByText("Restarts Kong and storage")).toBeTruthy();
    fireEvent.change(within(pop).getByLabelText("Address"), {
      target: { value: "studio.tail1234.ts.net" },
    });
    fireEvent.click(opt(pop, "Save"));
    await waitFor(() => expect(setLink).toHaveBeenCalledWith("studio.tail1234.ts.net"));
    fireEvent.click(opt(pop, "Turn off"));
    await waitFor(() => expect(setLink).toHaveBeenLastCalledWith(null));
  });
});

describe("the label in estimate lines", () => {
  it("a Magic estimate names the host by its label, on the shared hosts poll", async () => {
    vi.doMock("@/components/magic/magic.css", () => ({}));
    const { EstimateLine } = await import("@/components/magic/request");
    const { useHosts } = await import("@/components/create/memory-chip");
    const { emptyDoc } = await import("@/lib/magic-fixture");
    stack({ hosts: [...mac, labLive] });
    const Poll = () => (useHosts(), null);
    render(
      <>
        <Poll />
        <EstimateLine
          est={{ seconds: 60, host: "lab", source: "yours" }}
          block={{ kind: "image", length: null, request: {} } as never}
          doc={emptyDoc()}
        />
      </>,
    );
    await waitFor(() =>
      expect(document.querySelector(".est")!.textContent).toContain(" · Lab box"),
    );
  });
});
