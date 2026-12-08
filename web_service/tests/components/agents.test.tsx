// @vitest-environment jsdom
// Settings › In pipelines (components/admin/agents.tsx; plan 33; docs/mock/Assistant.dc.html frame 24): the Pipeline steps
// and Session names rows and their editors. Default model: Local LLM by default, a shared provider model (never an
// Only-you one), Same as Assistant (greyed while it is not set up); Save's PUT. Session names: Local greyed while
// Qwen3.8 is not downloaded, Provider model greyed while remote models are off and no server is on this network, a
// remote provider's "sends the prompt to …", and Save's PUT.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { InPipelines } from "@/components/admin/agents";
import { pickable, searchable } from "@/lib/providers";
import server from "../../../contracts/fixtures/http/Provider.valid.1.json";
import remote from "../../../contracts/fixtures/http/Provider.valid.2.json";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/shell", () => ({
  useUser: () => ({ roles: ["admin"] }),
  useAssistantApi: () => null,
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const names = (over: Partial<S<"SessionNames">> = {}): S<"SessionNames"> => ({
  mode: "off",
  provider: null,
  model: null,
  local_available: false,
  remote_enabled: false,
  updated_at: null,
  ...over,
});

const brave = {
  ...remote,
  name: "brave",
  title: "Brave",
  kind: "search",
  api: "brave",
  models: [],
  default_model: "",
};

const local: S<"PipelineDefaultModel"> = {
  mode: "local",
  provider: null,
  model: null,
  remote_enabled: false,
  updated_at: null,
};
const noAssistant = { provider: null, model: null, personal: false } as S<"AssistantSettings">;

function serve(
  n: S<"SessionNames">,
  providers: unknown[],
  d: S<"PipelineDefaultModel"> = local,
  assistant: Partial<S<"AssistantSettings">> = noAssistant,
) {
  answer("GET", {
    "/v1/studio/admin/pipeline-model": () => ({ data: { ...d, remote_enabled: n.remote_enabled } }),
    "/v1/studio/admin/session-names": () => ({ data: n }),
    "/v1/studio/admin/providers": () => ({
      data: { providers, remote_enabled: n.remote_enabled },
    }),
    "/v1/studio/admin/assistant": () => ({ data: assistant }),
  });
  render(<InPipelines />);
}

/** A job's card (plan 62 P5, RedesignHubSystem S3): named by its title and what it is for. */
const row = (job: string) => screen.getByRole("region", { name: new RegExp(`^${job} `) });
const edit = (job: string) =>
  fireEvent.click(within(row(job)).getByRole("button", { name: "Edit" }));

const radio = (name: RegExp, group = "Session names") =>
  within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name });
const section = (name: string) => screen.getByRole("region", { name });

describe("InPipelines", () => {
  it("Off by default; Local and Remote greyed with their reasons", async () => {
    serve(names(), [remote]);
    expect(await screen.findByText("Titles stay as they are.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Session names" })).toBeNull(); // closed until Edit
    edit("Session names");
    expect((radio(/Local LLM/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/Qwen3\.8 27B not downloaded/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Models" }).getAttribute("href")).toBe("/models");
    expect((radio(/Provider model/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("remote models are off on this deployment")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("In pipelines");
  });

  it("Default model: Local LLM by default; a judge keeps its family's vision model; nothing goes out", async () => {
    serve(names(), [server]);
    await screen.findAllByText("Pipeline steps");
    // plan 62 P5 (S3): two cards, then your own switches
    expect(
      screen
        .getAllByRole("region")
        .map((r) => r.getAttribute("aria-label") ?? r.textContent?.split(" ")[0]),
    ).toEqual(["Pipeline", "Session", "With your Claude subscription"]);
    expect(within(row("Pipeline steps")).getByText(/Local LLM · Qwen3\.8 27B/)).toBeTruthy();
    expect(within(row("Pipeline steps")).getByText("Sends nothing out")).toBeTruthy();
    edit("Pipeline steps");
    expect((radio(/^Local LLM/, "Default model") as HTMLInputElement).checked).toBe(true);
    expect(within(section("Default model")).getByText("Sends nothing out.")).toBeTruthy();
    const same = radio(/Same as Assistant/, "Default model") as HTMLInputElement;
    expect(same.disabled).toBe(true);
    expect(within(section("Default model")).getByText("the Assistant is not set up")).toBeTruthy();
  });

  it("Default model: a shared provider model, never an Only-you one; Save sends it", async () => {
    const mine = {
      ...remote,
      name: "claude-code-bridge",
      title: "Your Claude subscription",
      owner_id: "u1",
    };
    serve(names({ remote_enabled: true }), [remote, server, mine]);
    await screen.findAllByText("Pipeline steps");
    edit("Pipeline steps");
    const dm = section("Default model");
    // the shared list never holds it; its own switch does (With your Claude subscription), for the caller only
    expect(within(dm).queryByText(/Your Claude subscription/)).toBeNull();
    // picking a provider in the dropdown picks Provider model (owner 2026-11-29: "deepseek drop down is not working?")
    const prov = within(dm).getByLabelText("Provider") as HTMLSelectElement;
    expect(prov.disabled).toBe(false);
    fireEvent.change(prov, { target: { value: "fakeai" } });
    expect((radio(/Provider model/, "Default model") as HTMLInputElement).checked).toBe(true);
    expect([...prov.options].map((o) => o.value)).toEqual(["fakeai", "ollama"]);
    expect(
      within(dm).getByText("Sends the step's prompt and text to fakeai. Never images."),
    ).toBeTruthy();
    const put = answer("PUT", {
      "/v1/studio/admin/pipeline-model": (init) => ({
        data: {
          ...local,
          ...(init.body as object),
          remote_enabled: true,
          updated_at: "2026-11-25T10:00:00Z",
        },
      }),
    });
    fireEvent.click(within(dm).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toEqual({
      body: { mode: "remote", provider: "fakeai", model: "fake-large" },
    });
    expect(
      await within(row("Pipeline steps")).findByText("Sends the prompt to fakeai"),
    ).toBeTruthy();
  });

  it("Default model: Same as Assistant follows the Assistant's model", async () => {
    serve(names({ local_available: true }), [server], local, {
      provider: "ollama",
      model: null,
      personal: false,
    });
    await screen.findAllByText("Pipeline steps");
    edit("Pipeline steps");
    const same = radio(/Same as Assistant/, "Default model") as HTMLInputElement;
    expect(same.disabled).toBe(false);
    expect(
      within(section("Default model")).getByText("Ollama on the Mac · qwen2.5:7b"),
    ).toBeTruthy();
    fireEvent.click(same);
    const put = answer("PUT", {
      "/v1/studio/admin/pipeline-model": () => ({
        data: { ...local, mode: "assistant", updated_at: "2026-11-25T10:00:00Z" },
      }),
    });
    fireEvent.click(within(section("Default model")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toEqual({ body: { mode: "assistant" } });
    expect(
      await within(row("Pipeline steps")).findByText(/Same as Assistant · Ollama on the Mac/),
    ).toBeTruthy();
  });

  it("a server on this network needs no switch", () => {
    expect(pickable([remote, server] as S<"Provider">[], false).map((p) => p.name)).toEqual([
      "ollama",
    ]);
    expect(pickable([remote, server] as S<"Provider">[], true)).toHaveLength(2);
  });

  it("Session names, a provider model: says what is sent where, and saves the provider and model", async () => {
    serve(names({ remote_enabled: true, local_available: true }), [remote, server]);
    await screen.findAllByText("Session names");
    edit("Session names");
    fireEvent.click(radio(/Provider model/));
    expect(
      screen.getByText("Sends the prompt to fakeai. Never images or references."),
    ).toBeTruthy();
    const put = answer("PUT", {
      "/v1/studio/admin/session-names": (init) => ({
        data: names({
          ...(init.body as object),
          remote_enabled: true,
          updated_at: "2026-11-22T10:00:00Z",
        }),
      }),
    });
    fireEvent.click(
      within(section("Session names")).getByRole("button", {
        name: "Save",
      }),
    );
    await waitFor(() => expect(screen.getByText("Never over your titles.")).toBeTruthy());
    expect(put.mock.calls[0][1]).toEqual({
      body: { mode: "remote", provider: "fakeai", model: "fake-large" },
    });
    expect(within(row("Session names")).getByText("Sends the prompt to fakeai")).toBeTruthy();
  });

  it("a local server is marked on this network", async () => {
    serve(
      names({ mode: "remote", provider: "ollama", model: "qwen2.5:7b", local_available: true }),
      [server],
    );
    expect(
      await screen.findByText("Sends the prompt to Ollama on the Mac, on this network"),
    ).toBeTruthy();
    expect(screen.getAllByText("on this network")).toHaveLength(1);
    edit("Session names");
    expect((radio(/Local LLM/) as HTMLInputElement).disabled).toBe(false);
  });

  it("your own switches: greyed unless your Claude subscription answers; on it, each PUTs its field", async () => {
    serve(names(), [server]);
    const mine = await screen.findByRole("region", { name: "With your Claude subscription" });
    for (const name of ["Name my sessions on", "Run my pipeline steps on"]) {
      const sw = within(mine).getByRole("switch", { name }) as HTMLButtonElement;
      expect([sw.disabled, sw.getAttribute("aria-checked")]).toEqual([true, "false"]);
    }
    expect(within(mine).getByRole("link", { name: "Assistant" }).getAttribute("href")).toBe(
      "/settings?tab=assistant",
    );
    cleanup();
    const settings = {
      enabled: true,
      provider: "claude-code-bridge",
      model: null,
      personal: true,
      web_search: false,
      remote_enabled: true,
      search_provider: null,
    } as unknown as S<"AssistantSettings">;
    serve(names(), [server], local, settings);
    const on = await screen.findByRole("region", { name: "With your Claude subscription" });
    expect(await within(on).findByText("Only yours. Off by default.")).toBeTruthy();
    const put = answer("PUT", {
      "/v1/studio/admin/assistant": (init) => ({ data: { ...settings, ...(init.body as object) } }),
    });
    fireEvent.click(within(on).getByRole("switch", { name: "Name my sessions on" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toMatchObject({
      body: { provider: "claude-code-bridge", name_sessions: true },
    });
    await waitFor(() =>
      expect(
        within(on)
          .getByRole("switch", { name: "Name my sessions on" })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    fireEvent.click(within(on).getByRole("switch", { name: "Run my pipeline steps on" }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1][1]).toMatchObject({ body: { run_pipelines: true } });
  });

  it("pickers: a search provider is never a model, and web search needs the switch", () => {
    const ps = [remote, server, brave] as S<"Provider">[];
    expect(pickable(ps, true).map((p) => p.name)).toEqual(["fakeai", "ollama"]);
    expect(searchable(ps, true).map((p) => p.name)).toEqual(["brave"]);
    expect(searchable(ps, false)).toEqual([]);
  });

  it("Session names: Edit marks its card and moves focus to the panel's checked option", async () => {
    serve(names(), [server]);
    await screen.findAllByText("Session names");
    expect(row("Session names").getAttribute("aria-current")).toBeNull();
    edit("Session names");
    expect(row("Session names").getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(radio(/^Off/));
  });

  it("Session names: Edit focuses the checked option when it is not the first", async () => {
    serve(
      names({ mode: "remote", provider: "ollama", model: "qwen2.5:7b", local_available: true }),
      [server],
    );
    await screen.findAllByText("Session names");
    edit("Session names");
    expect(document.activeElement).toBe(radio(/^Provider model/));
  });

  it("one editor at a time: Edit opens it in a dialog, the other closes; Cancel and Esc close it", async () => {
    serve(names(), [server]);
    await screen.findAllByText("Session names");
    expect(screen.queryByRole("region", { name: "Default model" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Session names" })).toBeNull();
    edit("Pipeline steps");
    const dm = section("Default model");
    // in a dialog, not a side panel (owner, 2026-12-08)
    expect(screen.getByRole("dialog", { name: "Job editor" }).contains(dm)).toBe(true);
    expect(row("Pipeline steps").getAttribute("aria-current")).toBe("true");
    edit("Session names");
    expect(screen.queryByRole("region", { name: "Default model" })).toBeNull();
    expect(row("Pipeline steps").getAttribute("aria-current")).toBeNull();
    expect(section("Session names")).toBeTruthy();
    fireEvent.keyDown(radio(/^Off/), { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Session names" })).toBeNull();
    expect(row("Session names").getAttribute("aria-current")).toBeNull();
    edit("Pipeline steps");
    fireEvent.click(within(section("Default model")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "Default model" })).toBeNull();
  });
});
