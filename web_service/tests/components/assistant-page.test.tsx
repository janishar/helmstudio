// @vitest-environment jsdom
// Hub › Assistant (components/assistant/page.tsx; plans 32, 33; docs/mock/Assistant.dc.html frames 19, 20, 23):
// the admin's sections in the board's order and what each saves (the on/off switch, a plugin's switch, web search's
// Search with, Auto mode's caps, Context's chat window and the prompt cache table), the setup form (cards greyed
// while remote models are off, a remote preset's key checked before Save, the models fetched by themselves, Save
// creating the provider, saving the Assistant on and opening the drawer). Hub is admin only (no read-only page).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import assistantOn from "../../../contracts/fixtures/http/AssistantSettings.valid.1.json";
import remote from "../../../contracts/fixtures/http/Provider.valid.2.json";
import server from "../../../contracts/fixtures/http/Provider.valid.1.json";
import cacheStats from "../../../contracts/fixtures/http/AssistantCacheStats.valid.json";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace }) }));
let roles = ["user", "admin"];
let status: S<"AssistantStatus"> | null = null;
const setOpen = vi.fn();
vi.mock("@/components/shell", () => ({
  useUser: () => ({ roles }),
  useAssistantApi: () => ({ status, setOpen }),
}));
const { AssistantScreen } = await import("@/components/assistant/page");

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  roles = ["user", "admin"];
  status = null;
  setOpen.mockReset();
  replace.mockReset();
});

const settings = (over: Partial<S<"AssistantSettings">> = {}): S<"AssistantSettings"> => ({
  ...assistantOn,
  web_search: false,
  search_provider: null,
  window_tokens: 60000,
  ...over,
});
const deepseek = {
  ...remote,
  name: "deepseek",
  title: "DeepSeek",
  preset: "deepseek",
  key_secret: "deepseek",
  models: ["deepseek-chat", "deepseek-reasoner"],
  default_model: "deepseek-chat",
} as S<"Provider">;
const brave = { ...remote, name: "brave", title: "Brave", kind: "search", models: ["web"] };
const plugin = (over: Partial<S<"Plugin">>): S<"Plugin"> =>
  ({
    version: "0.1.0",
    description: "d",
    author: "helmstudio",
    may_do: [],
    personal: false,
    enabled: true,
    status: "on",
    provider: null,
    updated_at: "2026-11-25T00:00:00Z",
    ...over,
  }) as S<"Plugin">;
const plugins = [
  plugin({ name: "web-search", title: "Web search", kind: "assistant-tools" }),
  plugin({ name: "media-tools", title: "Media tools", kind: "assistant-tools" }),
  plugin({ name: "animator", title: "Animator", kind: "skill", enabled: false, status: "off" }),
  plugin({
    name: "magic-director",
    title: "Magic director",
    kind: "skill",
    enabled: true,
    status: "on",
  }),
];
const presets = [
  {
    id: "deepseek",
    title: "DeepSeek",
    kind: "remote",
    base_url: "https://api.deepseek.com",
    models: ["deepseek-chat", "deepseek-reasoner"],
    key_secret: "deepseek",
    docs: "https://api-docs.deepseek.com/",
    note: "n",
  },
  {
    id: "ollama",
    title: "Ollama",
    kind: "server",
    base_url: "http://host.docker.internal:11434/v1",
    models: [],
    docs: "https://docs.ollama.com/",
    note: "n",
  },
];

/** The settings GET answers: the last PUT's (the page reads them again after each save). */
let saved: S<"AssistantSettings">;
function serve(
  s: S<"AssistantSettings">,
  providers: unknown[],
  more: Record<string, () => unknown> = {},
) {
  saved = s;
  answer("GET", {
    "/v1/studio/admin/assistant": () => ({ data: saved }),
    "/v1/studio/admin/providers": () => ({ data: { providers, remote_enabled: s.remote_enabled } }),
    "/v1/studio/admin/plugins": () => ({ data: { plugins } }),
    "/v1/studio/admin/provider-presets": () => ({
      data: { presets, remote_enabled: s.remote_enabled },
    }),
    "/v1/studio/admin/assistant/cache": () => ({ data: cacheStats }),
    "/v1/studio/assistant/memory": () => ({ data: { items: [], counts: {} } }),
    ...Object.fromEntries(Object.entries(more).map(([k, f]) => [k, () => ({ data: f() })])),
  });
}
const echo = () =>
  answer("PUT", {
    "/v1/studio/admin/assistant": (init) => ({
      data: (saved = {
        ...settings(),
        ...(init.body as object),
        updated_at: "2026-11-25T11:00:00Z",
      }),
    }),
    "/v1/studio/admin/plugins/{plugin}": (init) => ({
      data: plugin({
        name: "media-tools",
        title: "Media tools",
        kind: "assistant-tools",
        ...(init.body as object),
      }),
    }),
    "/v1/studio/admin/providers/{name}": (init) => ({
      data: { ...deepseek, ...(init.body as object) },
    }),
  });
const section = (name: string) => screen.getByRole("region", { name });

describe("the admin's page", () => {
  it("set up: the sections in the board's order, the model and what it sends", async () => {
    serve(settings(), [deepseek, brave]);
    render(<AssistantScreen setup={false} />);
    const model = await screen.findByRole("region", { name: "Model" });
    expect(
      screen
        .getAllByRole("region")
        .map((r) => r.getAttribute("aria-label"))
        .filter(Boolean),
    ).toEqual(["Model", "Tools", "Skills", "Auto mode", "Context", "Memory"]);
    expect(screen.queryAllByRole("form")).toEqual([]); // every editor closed until Edit
    expect(screen.getByText("On")).toBeTruthy();
    expect(within(model).getByText("deepseek-chat · thinking off")).toBeTruthy();
    expect(within(model).getByText("remote")).toBeTruthy();
    expect(
      within(model).getByText(
        "Sends your messages, the screen summary and tool results to DeepSeek; never images.",
      ),
    ).toBeTruthy();
    expect(within(model).getByRole("link", { name: "Providers" }).getAttribute("href")).toBe(
      "/hub?tab=providers",
    );
    // plan 33: Hub's header and tabs above the Assistant tab
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Hub");
    expect(
      within(screen.getByRole("tablist", { name: "Hub sections" }))
        .getAllByRole("tab")
        .map((t) => [t.textContent, t.getAttribute("aria-selected")]),
    ).toEqual([
      ["Assistant", "true"],
      ["In pipelines", "false"],
      ["Providers", "false"],
      ["Plugins", "false"],
    ]);
    const put = echo();
    fireEvent.click(screen.getByRole("switch", { name: "Assistant on" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toEqual({
      body: {
        enabled: false,
        provider: "deepseek",
        model: null,
        web_search: false,
        search_provider: null,
      },
    });
    expect(await screen.findByText("Off")).toBeTruthy();
  });

  it("Tools and Skills: their only switches; Search with picks web search's provider", async () => {
    serve(settings(), [deepseek, brave]);
    render(<AssistantScreen setup={false} />);
    const tools = await screen.findByRole("region", { name: "Tools" });
    await within(tools).findByText("Media tools");
    expect(within(tools).getByText("Free, no key. It asks before each search.")).toBeTruthy();
    expect(
      within(section("Skills"))
        .getByRole("switch", { name: "Animator on" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    // API 1.96: built in, always on for Magic: on, and no turning it off
    const director = within(section("Skills")).getByRole("switch", { name: "Magic director on" });
    expect([
      director.getAttribute("aria-checked"),
      (director as HTMLButtonElement).disabled,
    ]).toEqual(["true", true]);
    const put = echo();
    fireEvent.click(within(tools).getByRole("switch", { name: "Media tools on" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0]).toEqual([
      "/v1/studio/admin/plugins/{plugin}",
      { params: { path: { plugin: "media-tools" } }, body: { enabled: false } },
    ]);
    fireEvent.change(within(tools).getByLabelText("Search with"), { target: { value: "brave" } });
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1][1]).toMatchObject({
      body: { web_search: true, search_provider: "brave" },
    });
  });

  it("Auto mode saves the caps; Context saves the window and lists the prompt cache", async () => {
    serve(settings(), [deepseek, brave]);
    render(<AssistantScreen setup={false} />);
    const shown = await screen.findByRole("region", { name: "Auto mode" });
    expect(within(shown).getByText("40 takes · 120 GPU minutes an hour")).toBeTruthy();
    fireEvent.click(within(shown).getByRole("button", { name: "Edit Auto mode" }));
    const auto = screen.getByRole("form", { name: "Auto mode" });
    expect((within(auto).getByLabelText("Auto takes, an hour") as HTMLInputElement).value).toBe(
      "40",
    );
    fireEvent.change(within(auto).getByLabelText("Messages a minute"), { target: { value: "3" } });
    const put = echo();
    fireEvent.click(within(auto).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("form", { name: "Auto mode" })).toBeNull());
    expect(put.mock.calls[0][1]).toMatchObject({
      body: {
        enabled: true,
        provider: "deepseek",
        limits: {
          ...assistantOn.limits,
          messages_per_minute: 3,
          auto_takes_per_hour: 40,
          auto_gpu_minutes_per_hour: 120,
        },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit Context" }));
    const ctx = screen.getByRole("form", { name: "Context" });
    expect(within(ctx).getByText("for deepseek-chat · 60000 until set")).toBeTruthy();
    const rows = within(ctx).getAllByRole("row").slice(1); // qwen3-8b has no prompt tokens: not listed
    expect(rows.map((r) => r.textContent)).toEqual(["DeepSeek · deepseek-chat4285%"]);
    fireEvent.change(within(ctx).getByRole("spinbutton", { name: /Chat window, tokens/ }), {
      target: { value: "128000" },
    });
    fireEvent.click(within(ctx).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1][1]).toMatchObject({
      body: { provider: "deepseek", window_tokens: 128000 },
    });
  });

  it("not set up: the form in place of Model; remote cards greyed while remote models are off", async () => {
    serve(
      settings({ enabled: false, provider: null, remote_enabled: false, updated_at: null }),
      [],
    );
    render(<AssistantScreen setup={false} />);
    const form = await screen.findByRole("region", { name: "Set up the Model" });
    expect(screen.getByText("Not set up")).toBeTruthy();
    expect(
      (screen.getByRole("switch", { name: "Assistant on" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    const cards = within(form).getAllByRole("radio");
    expect(cards.map((c) => c.querySelector("b")?.textContent)).toEqual([
      "DeepSeek",
      "Local server",
    ]);
    expect(cards[0].getAttribute("aria-disabled")).toBe("true");
    expect(cards[1].getAttribute("aria-checked")).toBe("true"); // the usable one
    expect(
      within(form).getByText("Remote ones: remote models are off on this deployment."),
    ).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Tools, Skills, Auto mode, Context, Memory" }),
    ).toBeTruthy();
  });

  it("remote models turned off after setup: saves drop web search; a saved remote opens the form on a usable card", async () => {
    const ollama = { ...remote, ...server, enabled: true } as S<"Provider">;
    serve(
      settings({
        provider: "ollama",
        web_search: true,
        search_provider: "brave",
        remote_enabled: false,
      }),
      [ollama, brave],
    );
    render(<AssistantScreen setup={false} />);
    await screen.findByText("On");
    const put = echo();
    fireEvent.click(screen.getByRole("switch", { name: "Assistant on" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toMatchObject({
      body: { web_search: false, search_provider: null },
    });
    cleanup();
    serve(settings({ remote_enabled: false }), [deepseek, brave]);
    render(<AssistantScreen setup={false} />);
    const form = await screen.findByRole("region", { name: "Set up the Model" });
    const checked = within(form)
      .getAllByRole("radio")
      .find((c) => c.getAttribute("aria-checked") === "true");
    expect(checked?.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("a plugin-made provider counts only while its plugin is on", async () => {
    plugins.push(
      plugin({
        name: "claude-code-bridge",
        title: "Claude",
        kind: "model-provider",
        enabled: false,
        status: "off",
      }),
    );
    try {
      const claude = {
        ...remote,
        ...server,
        name: "claude",
        plugin: "claude-code-bridge",
        models: ["sonnet"],
        default_model: "sonnet",
      } as S<"Provider">;
      serve(settings({ provider: "claude", web_search: false }), [claude]);
      render(<AssistantScreen setup={false} />);
      expect(await screen.findByText("Not set up")).toBeTruthy();
    } finally {
      plugins.pop();
    }
  });

  it("setup with Your Claude subscription: no token field; Save adds it without a key (API 1.73)", async () => {
    plugins.push(
      plugin({
        name: "claude-code-bridge",
        title: "Your Claude subscription",
        kind: "model-provider",
        status: "running",
        models: ["claude-sonnet"],
        key_from_host: true,
      }),
    );
    try {
      serve(settings({ enabled: false, provider: null, updated_at: null }), []);
      const post = answer("POST", {
        "/v1/studio/admin/plugins/{plugin}/provider": () => ({
          data: { ...server, name: "claude-code-bridge-7d1e5c2a", plugin: "claude-code-bridge" },
        }),
      });
      render(<AssistantScreen setup={false} />);
      const form = await screen.findByRole("region", { name: "Set up the Model" });
      fireEvent.click(within(form).getByRole("radio", { name: /Your Claude subscription/ }));
      expect(within(form).queryByLabelText("Bridge token")).toBeNull();
      echo();
      fireEvent.click(within(form).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(post).toHaveBeenCalled());
      const body = (post.mock.calls[0][1] as { body: Record<string, unknown> }).body;
      expect(body.key).toBeUndefined();
      expect(body.default_model).toBe("claude-sonnet");
    } finally {
      plugins.pop();
    }
  });

  it("setup with DeepSeek: the key found, the models fetched by themselves, Save creates it, saves it on and opens the drawer", async () => {
    serve(settings({ enabled: false, provider: null, updated_at: null }), [], {
      "/v1/studio/admin/provider-keys/{key_secret}": () => ({
        key_secret: "deepseek",
        path: "deploy/secrets/deepseek",
        found: true,
        writable: true,
      }),
    });
    const fetch = answer("POST", {
      "/v1/studio/admin/provider-presets/{id}/models": () => ({
        data: { ok: true, models: ["deepseek-chat", "deepseek-reasoner"], seconds: 0.2 },
      }),
    });
    render(<AssistantScreen setup={false} />);
    const form = await screen.findByRole("region", { name: "Set up the Model" });
    expect(await within(form).findByText("✓ Checked with DeepSeek · 2 models")).toBeTruthy();
    expect(fetch.mock.calls[0][1]).toEqual({
      params: { path: { id: "deepseek" } },
      body: { key_secret: "deepseek" },
    });
    const model = within(form).getByLabelText("Model") as HTMLSelectElement;
    expect(model.value).toBe("deepseek-chat");
    expect(
      within(model)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["deepseek-chat (default)", "deepseek-reasoner"]);
    fireEvent.change(model, { target: { value: "deepseek-reasoner" } });
    const put = echo();
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(setOpen).toHaveBeenCalledWith(true));
    expect(put.mock.calls[0][0]).toBe("/v1/studio/admin/providers/{name}");
    expect(put.mock.calls[0][1]).toMatchObject({
      params: { path: { name: "deepseek" } },
      body: {
        kind: "remote",
        key_secret: "deepseek",
        enabled: true,
        default_model: "deepseek-reasoner",
      },
    });
    expect(put.mock.calls[1]).toEqual([
      "/v1/studio/admin/assistant",
      {
        body: {
          enabled: true,
          provider: "deepseek",
          model: "deepseek-reasoner",
          web_search: false,
          search_provider: null,
        },
      },
    ]);
    expect(replace).toHaveBeenCalledWith("/hub");
  });

  it("Change opens the form; Cancel goes back", async () => {
    serve(settings(), [deepseek]);
    render(<AssistantScreen setup={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const form = screen.getByRole("region", { name: "Set up the Model" });
    expect(
      within(form)
        .getByRole("radio", { name: /DeepSeek/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("region", { name: "Model" })).toBeTruthy();
  });

  it("one editor at a time across the tab; Cancel and Esc close it, dropping what was not saved", async () => {
    serve(settings(), [deepseek]);
    render(<AssistantScreen setup={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Auto mode" }));
    const auto = screen.getByRole("form", { name: "Auto mode" });
    expect(document.activeElement).toBe(within(auto).getByLabelText("Auto takes, an hour"));
    fireEvent.change(within(auto).getByLabelText("Messages a minute"), { target: { value: "3" } });
    // Context opens: Auto mode closes, its edit dropped
    fireEvent.click(screen.getByRole("button", { name: "Edit Context" }));
    expect(screen.queryByRole("form", { name: "Auto mode" })).toBeNull();
    expect(screen.getAllByRole("form").map((f) => f.getAttribute("aria-label"))).toEqual([
      "Context",
    ]);
    // Change opens Model's editor in its place: Context closes, the rest stays
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.queryByRole("form", { name: "Context" })).toBeNull();
    const form = screen.getByRole("region", { name: "Set up the Model" });
    expect(screen.getByRole("region", { name: "Tools" })).toBeTruthy();
    fireEvent.keyDown(within(form).getByRole("radio", { name: /DeepSeek/ }), { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Set up the Model" })).toBeNull();
    expect(screen.getByRole("region", { name: "Model" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit Auto mode" }));
    const again = screen.getByRole("form", { name: "Auto mode" });
    expect((within(again).getByLabelText("Messages a minute") as HTMLInputElement).value).toBe("6");
    fireEvent.keyDown(within(again).getByLabelText("Messages a minute"), { key: "Escape" });
    expect(screen.queryByRole("form", { name: "Auto mode" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit Context" }));
    fireEvent.click(
      within(screen.getByRole("form", { name: "Context" })).getByRole("button", {
        name: "Cancel",
      }),
    );
    expect(screen.queryAllByRole("form")).toEqual([]);
  });

  it("your own switches: greyed unless your Claude subscription answers; on it, each PUTs its field", async () => {
    serve(settings(), [deepseek]);
    render(<AssistantScreen setup={false} />);
    const model = await screen.findByRole("region", { name: "Model" });
    for (const name of ["Name my sessions on", "Run my pipeline steps on"]) {
      const sw = within(model).getByRole("switch", { name }) as HTMLButtonElement;
      expect([sw.disabled, sw.getAttribute("aria-checked")]).toEqual([true, "false"]);
    }
    expect(
      within(model).getByText("Pick Your Claude subscription as the Model to use these."),
    ).toBeTruthy();
    cleanup();

    const bridge = {
      ...remote,
      name: "claude-code-bridge",
      title: "Your Claude subscription",
      plugin: "claude-code-bridge",
      owner_id: "u1",
      models: ["sonnet"],
      default_model: "sonnet",
    } as S<"Provider">;
    serve(settings({ provider: "claude-code-bridge", personal: true }), [bridge], {
      "/v1/studio/admin/plugins": () => ({
        plugins: [
          plugin({
            name: "claude-code-bridge",
            title: "Your Claude subscription",
            kind: "model-provider",
          }),
        ],
      }),
    });
    render(<AssistantScreen setup={false} />);
    const mine = await screen.findByRole("region", { name: "Model" });
    expect(within(mine).getByText("Only yours. Off by default.")).toBeTruthy();
    // the server keeps the caller's own choice
    const put = answer("PUT", {
      "/v1/studio/admin/assistant": (init) => ({
        data: (saved = { ...saved, ...(init.body as object), updated_at: "2026-11-29T11:00:00Z" }),
      }),
    });
    fireEvent.click(within(mine).getByRole("switch", { name: "Name my sessions on" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][1]).toMatchObject({
      body: { provider: "claude-code-bridge", name_sessions: true },
    });
    fireEvent.click(within(mine).getByRole("switch", { name: "Run my pipeline steps on" }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    expect(put.mock.calls[1][1]).toMatchObject({ body: { run_pipelines: true } });
  });
});
