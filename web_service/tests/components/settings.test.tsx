// @vitest-environment jsdom
// Settings › You (plan 62 P5; RedesignHubSystem S1, S11; ModelsSystem M17): the nav (You for anyone, AI and Studio
// for admins, with counts), the account card, the password as a dialog with its errors, the themes, Sign out.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppShell } from "@/components/shell";
import { SettingsNav } from "@/components/hub";
import { AccountSection, AppearanceSection } from "@/components/settings";
import { settingsHref } from "@/lib/settings-tabs";
import { useWaveLook } from "@/lib/hydrated";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

const theme = vi.hoisted(() => ({ value: "forest", set: vi.fn() }));
const change = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  usePathname: () => "/settings",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: theme.value, setTheme: theme.set }),
}));
vi.mock("@/app/(auth)/actions", () => ({ signout: () => undefined, changePassword: change }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const admin = {
  id: "u1",
  name: "Root admin",
  email: "a@x.test",
  roles: ["admin", "dev", "user"],
} as unknown as S<"User">;
const user = { ...admin, roles: ["user"] } as unknown as S<"User">;

const account = () => render(<AppShell user={admin}>{<AccountSection />}</AppShell>);
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const type = (name: string, v: string) => fireEvent.change(field(name), { target: { value: v } });
const openDialog = () => fireEvent.click(screen.getByRole("button", { name: "Change…" }));
const submit = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
  });
const fill = (cur: string, next: string, cfm = next) => {
  type("Current", cur);
  type("New", next);
  type("Confirm", cfm);
};

describe("settings nav", () => {
  it("gives anyone You only", () => {
    render(<AppShell user={user}>{<SettingsNav tab="account" />}</AppShell>);
    const nav = screen.getByRole("navigation", { name: "Settings" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["Account", "Appearance", "Memory", "Storage"]);
    expect(within(nav).getByRole("link", { name: "Account" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });
  it("gives an admin AI and Studio with their counts", async () => {
    answer("GET", {
      "/v1/studio/admin/providers": () => ({ data: { providers: [{}, {}] } }),
      "/v1/studio/admin/plugins": () => ({ data: { plugins: [{}, {}, {}] } }),
      "/auth/admin/users": () => ({ data: { users: [{}, {}] } }),
      "/v1/studio/hosts": () => ({ data: { hosts: [{}] } }),
      "/auth/admin/apikeys": () => ({
        data: { api_keys: [{ revoked_at: null }, { revoked_at: "2026-12-01T00:00:00Z" }] },
      }),
    });
    render(<AppShell user={admin}>{<SettingsNav tab="hosts" />}</AppShell>);
    const nav = screen.getByRole("navigation", { name: "Settings" });
    const link = (n: string | RegExp) => within(nav).getByRole("link", { name: n });
    await waitFor(() => expect(link(/^Users/).textContent).toBe("Users2"));
    expect(link(/^In pipelines/).textContent).toBe("In pipelines2");
    expect(link(/^Providers/).textContent).toBe("Providers2");
    expect(link(/^Plugins/).textContent).toBe("Plugins3");
    expect(link(/^Hosts/).getAttribute("aria-current")).toBe("page");
    expect(link(/^API keys/).textContent).toBe("API keys1");
    expect(link(/^API keys/).getAttribute("href")).toBe("/settings?tab=keys");
  });
  it("builds the old pages' addresses", () => {
    expect(settingsHref("account")).toBe("/settings");
    expect(settingsHref("assistant", { setup: "1" })).toBe("/settings?tab=assistant&setup=1");
    expect(settingsHref("hosts", { host: "mac" })).toBe("/settings?tab=hosts&host=mac");
  });
});

describe("account", () => {
  it("shows the account with role chips, admin in the accent, and Sign out", () => {
    account();
    expect(screen.getByText("Root admin")).toBeTruthy();
    expect(screen.getByText("a@x.test")).toBeTruthy();
    expect(screen.getByText("admin").className).toContain("tag-accent");
    expect(screen.getByText("dev").className).not.toContain("tag-accent");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });
  it("checks the rules before sending: empty current, too short, does not match", async () => {
    account();
    openDialog();
    fill("", "short12", "short1");
    await submit();
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByText("Enter your current password.")).toBeTruthy();
    expect(screen.getByText("Does not match.")).toBeTruthy();
    expect(field("New").getAttribute("aria-invalid")).toBe("true");
    expect(field("Confirm").getAttribute("aria-invalid")).toBe("true");
  });
  it("shows a wrong current password with the 5-tries note, until it is typed again", async () => {
    change.mockResolvedValue({ wrong: true });
    account();
    openDialog();
    fill("wrongpass1", "a-new-password");
    await submit();
    expect(change).toHaveBeenCalledTimes(1);
    const fd = change.mock.calls[0][1] as FormData;
    expect([fd.get("current"), fd.get("new"), fd.get("confirm")]).toEqual([
      "wrongpass1",
      "a-new-password",
      "a-new-password",
    ]);
    expect(screen.getByText("Current password is incorrect.")).toBeTruthy();
    expect(screen.getByText(/5 wrong tries in 15 minutes sign you out here too/)).toBeTruthy();
    expect(field("Current").value).toBe("wrongpass1"); // kept
    type("Current", "another-try");
    expect(screen.queryByText("Current password is incorrect.")).toBeNull();
  });
  it("marks a common password from the server's answer", async () => {
    change.mockResolvedValue({ rule: "common" });
    account();
    openDialog();
    fill("old-password", "1234567890");
    await submit();
    expect(screen.getByText("Not a common password").className).toContain("text-bad");
    expect(field("New").getAttribute("aria-invalid")).toBe("true");
  });
  it("says the server's own error", async () => {
    change.mockResolvedValue({ error: "Auth can't be reached." });
    account();
    openDialog();
    fill("old-password", "a-new-password");
    await submit();
    expect(screen.getByText(/Password not changed\. Auth can't be reached\./)).toBeTruthy();
  });
  it("closes once changed and says so", async () => {
    change.mockResolvedValue({ done: true });
    account();
    openDialog();
    fill("old-password", "a-new-password");
    await submit();
    expect(screen.getByRole("status").textContent).toContain("Changed · other sessions signed out");
    expect(screen.queryByLabelText("Current")).toBeNull();
  });
});

describe("appearance", () => {
  it("lists the seven themes as radios and applies one at once", () => {
    render(<AppShell user={admin}>{<AppearanceSection />}</AppShell>);
    const radios = within(screen.getByRole("group", { name: "Theme · this device" })).getAllByRole(
      "radio",
    ) as HTMLInputElement[];
    expect(radios.map((r) => r.value)).toEqual([
      "forest",
      "ocean",
      "aubergine",
      "espresso",
      "oxblood",
      "indigo",
      "parchment",
    ]);
    expect(radios[0].checked).toBe(true);
    fireEvent.click(screen.getByLabelText(/Deep ocean/));
    expect(theme.set).toHaveBeenCalledWith("ocean");
  });

  it("Waveform: Wave by default, Bars kept on this device and heard by every waveform (plan 76 W2)", () => {
    localStorage.removeItem("hs-wave");
    const Probe = () => <i data-testid="look">{useWaveLook()}</i>;
    render(
      <AppShell user={admin}>
        <AppearanceSection />
        <Probe />
      </AppShell>,
    );
    const group = screen.getByRole("group", { name: "Waveform · this device" });
    const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => [r.value, r.checked])).toEqual([
      ["wave", true],
      ["bars", false],
    ]);
    expect(screen.getByTestId("look").textContent).toBe("wave");
    fireEvent.click(within(group).getByLabelText("Bars"));
    expect(localStorage.getItem("hs-wave")).toBe("bars");
    expect(screen.getByTestId("look").textContent).toBe("bars");
    expect((within(group).getByLabelText("Bars") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(group).getByLabelText("Wave"));
    expect(screen.getByTestId("look").textContent).toBe("wave");
    localStorage.removeItem("hs-wave");
  });
});
