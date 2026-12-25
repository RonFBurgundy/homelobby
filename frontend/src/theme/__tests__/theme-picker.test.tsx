import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_THEME_COLORS,
  THEME_COLOR_KEYS,
  THEME_PRESETS,
  findThemeContrastFailures,
  type ThemeColors,
} from "@homelobby/shared";
import { ThemeEditorPanel } from "../../components/views/AdminThemeSection";
import { createDefaultSettingsSections } from "../../settings";
import { createDefaultAccountSections } from "../../account";
import { createDefaultPageRegistry, isTabVisible, visibleNavItems } from "../../pages";
import {
  THEME_CACHE_KEY,
  bootTheme,
  hexToChannels,
  readCachedTheme,
  type ThemeStorage,
} from "../applyTheme";
import {
  contrastWarnings,
  createThemeEditor,
  overridesFromDraft,
} from "../themeEditor";

function makeRoot(): {
  readonly style: { setProperty(n: string, v: string): void };
  readonly props: Map<string, string>;
} {
  const props = new Map<string, string>();
  return {
    props,
    style: { setProperty: (name, value) => void props.set(name, value) },
  };
}

function makeMeta(): {
  setAttribute(n: string, v: string): void;
  readonly attrs: Map<string, string>;
} {
  const attrs = new Map<string, string>();
  return { attrs, setAttribute: (name, value) => void attrs.set(name, value) };
}

function makeStorage(
  initial: Record<string, string> = {},
): ThemeStorage & { readonly data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fetchStub(
  responder: (url: string, init: RequestInit) => Response,
): ReturnType<typeof vi.fn> & typeof fetch {
  return vi.fn((url: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(responder(String(url), init ?? {})),
  ) as ReturnType<typeof vi.fn> & typeof fetch;
}

describe("hexToChannels", () => {
  it("converts hex to an RGB triple", () => {
    expect(hexToChannels("#e5a00d")).toBe("229 160 13");
    expect(hexToChannels("#FFFFFF")).toBe("255 255 255");
    expect(hexToChannels("e5a00d")).toBeNull();
    expect(hexToChannels("#fff")).toBeNull();
  });
});

describe("presets", () => {
  it("start with the default palette and cover every key", () => {
    expect(THEME_PRESETS[0]?.colors).toEqual(DEFAULT_THEME_COLORS);
    expect(THEME_PRESETS.length).toBeGreaterThanOrEqual(3);
    for (const preset of THEME_PRESETS) {
      expect(Object.keys(preset.colors).sort()).toEqual(
        [...THEME_COLOR_KEYS].sort(),
      );
    }
  });

  it.each(THEME_PRESETS.map((preset) => [preset.id, preset] as const))(
    "%s passes the contrast rules",
    (_id, preset) => {
      expect(
        findThemeContrastFailures(overridesFromDraft(preset.colors)),
      ).toEqual([]);
    },
  );
});

describe("boot", () => {
  it("applies the cached theme synchronously before the fetch resolves", async () => {
    const root = makeRoot();
    const meta = makeMeta();
    const storage = makeStorage({
      [THEME_CACHE_KEY]: JSON.stringify({
        accent: "#4d8dff",
        canvas: "#070b14",
      }),
    });
    let release: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchImpl = vi.fn(() => pending) as unknown as typeof fetch;

    const booting = bootTheme({ root, meta, storage, fetchImpl });
    expect(root.props.get("--c-accent")).toBe("77 141 255");
    expect(meta.attrs.get("content")).toBe("#070b14");

    release(
      jsonResponse(200, { colors: { accent: "#3ddc84" }, updatedAt: "now" }),
    );
    await booting;
    expect(root.props.get("--c-accent")).toBe("61 220 132");
    expect(root.props.get("--c-canvas")).toBe("10 10 10");
    expect(JSON.parse(storage.data.get(THEME_CACHE_KEY) ?? "{}")).toEqual({
      accent: "#3ddc84",
    });
  });

  it("clears the cache when the server has no overrides", async () => {
    const storage = makeStorage({
      [THEME_CACHE_KEY]: JSON.stringify({ accent: "#4d8dff" }),
    });
    const fetchImpl = fetchStub(() =>
      jsonResponse(200, { colors: {}, updatedAt: null }),
    );
    await bootTheme({ root: makeRoot(), meta: null, storage, fetchImpl });
    expect(storage.data.has(THEME_CACHE_KEY)).toBe(false);
  });

  it("keeps cached colours when the fetch fails and ignores a corrupt cache", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const root = makeRoot();
    const storage = makeStorage({
      [THEME_CACHE_KEY]: JSON.stringify({ accent: "#4d8dff" }),
    });
    await bootTheme({
      root,
      meta: null,
      storage,
      fetchImpl: fetchStub(() => jsonResponse(500, { error: "down" })),
    });
    expect(root.props.get("--c-accent")).toBe("77 141 255");

    expect(
      readCachedTheme(
        makeStorage({
          [THEME_CACHE_KEY]: '{"accent":"red; background:url(x)"}',
        }),
      ),
    ).toBeNull();
    expect(
      readCachedTheme(makeStorage({ [THEME_CACHE_KEY]: "not json" })),
    ).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

function makeEditor(
  fetchImpl: typeof fetch,
  csrfToken: string | null = "csrf-1",
  initialSaved: ThemeColors = {},
): {
  editor: ReturnType<typeof createThemeEditor>;
  root: ReturnType<typeof makeRoot>;
  storage: ReturnType<typeof makeStorage>;
} {
  const root = makeRoot();
  const storage = makeStorage();
  const editor = createThemeEditor({
    root,
    meta: makeMeta(),
    storage,
    csrfToken,
    initialSaved,
    fetchImpl,
  });
  return { editor, root, storage };
}

describe("theme editor", () => {
  it("previews a picker change immediately without saving", () => {
    const fetchImpl = fetchStub(() => jsonResponse(200, {}));
    const { editor, root } = makeEditor(fetchImpl);
    editor.setColor("accent", "#4D8DFF");
    expect(root.props.get("--c-accent")).toBe("77 141 255");
    expect(editor.getState().dirty).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("ignores partial hex while typing and refuses to save it", async () => {
    const fetchImpl = fetchStub(() => jsonResponse(200, {}));
    const { editor, root } = makeEditor(fetchImpl);
    editor.setColor("accent", "#4d8");
    expect(root.props.has("--c-accent")).toBe(false);
    expect(editor.getState().text.accent).toBe("#4d8");
    await editor.save();
    expect(editor.getState().error).toContain("Accent");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("saves only overrides via PUT with the CSRF token, then caches them", async () => {
    const fetchImpl = fetchStub(() =>
      jsonResponse(200, { colors: { accent: "#4d8dff" }, updatedAt: "now" }),
    );
    const { editor, storage } = makeEditor(fetchImpl);
    editor.setColor("accent", "#4d8dff");
    await editor.save();
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0] ?? [];
    expect(url).toBe("/api/admin/theme");
    expect(init?.method).toBe("PUT");
    expect((init?.headers as Record<string, string>)["X-CSRF-Token"]).toBe(
      "csrf-1",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      colors: { accent: "#4d8dff" },
    });
    expect(editor.getState().dirty).toBe(false);
    expect(editor.getState().saved).toEqual({ accent: "#4d8dff" });
    expect(JSON.parse(storage.data.get(THEME_CACHE_KEY) ?? "{}")).toEqual({
      accent: "#4d8dff",
    });
  });

  it("tracks the server contrast error in editor state and renders contrast warnings below buttons without an inline alert", async () => {
    const message = "Contrast too low: text-primary on canvas";
    const fetchImpl = fetchStub(() => jsonResponse(400, { error: message }));
    const { editor, root } = makeEditor(fetchImpl);
    editor.setColor("canvas", "#ffffff");
    expect(editor.getState().warnings.length).toBeGreaterThan(0);
    await editor.save();
    expect(editor.getState().error).toBe(message);
    expect(editor.getState().saving).toBe(false);
    expect(root.props.get("--c-canvas")).toBe("255 255 255");
    const html = renderToStaticMarkup(<ThemeEditorPanel editor={editor} />);
    expect(html).not.toContain('role="alert"');
    expect(html).toContain("Contrast warnings");
    expect(html).toContain("min-h-[2.5rem]");
    expect(html.indexOf("Save")).toBeLessThan(html.indexOf("Contrast warnings"));
  });

  it("cancel reverts the preview to the saved theme", () => {
    const { editor, root } = makeEditor(
      fetchStub(() => jsonResponse(200, {})),
      "csrf-1",
      { accent: "#4d8dff" },
    );
    editor.setColor("accent", "#ff0000");
    editor.cancel();
    expect(root.props.get("--c-accent")).toBe("77 141 255");
    expect(editor.getState().dirty).toBe(false);
  });

  it("reset calls DELETE and restores the defaults", async () => {
    const fetchImpl = fetchStub(() =>
      jsonResponse(200, { colors: {}, updatedAt: null }),
    );
    const { editor, root, storage } = makeEditor(fetchImpl, "csrf-1", {
      accent: "#4d8dff",
    });
    await editor.reset();
    const [, init] = vi.mocked(fetchImpl).mock.calls[0] ?? [];
    expect(init?.method).toBe("DELETE");
    expect(root.props.get("--c-accent")).toBe("229 160 13");
    expect(editor.getState().saved).toEqual({});
    expect(storage.data.has(THEME_CACHE_KEY)).toBe(false);
  });

  it("applies presets as a draft and warns on none for built-ins", () => {
    const { editor, root } = makeEditor(fetchStub(() => jsonResponse(200, {})));
    editor.applyPreset("forest-green");
    expect(root.props.get("--c-accent")).toBe("61 220 132");
    expect(editor.getState().warnings).toEqual([]);
    editor.applyPreset("obsidian-amber");
    expect(editor.getState().dirty).toBe(false);
    expect(contrastWarnings(DEFAULT_THEME_COLORS)).toEqual([]);
  });

  it("refuses to save without a CSRF token", async () => {
    const fetchImpl = fetchStub(() => jsonResponse(200, {}));
    const { editor } = makeEditor(fetchImpl, null);
    editor.setColor("accent", "#4d8dff");
    await editor.save();
    expect(editor.getState().error).toBeTruthy();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("picker markup", () => {
  it("labels every colour, groups them and lists presets", () => {
    const { editor } = makeEditor(fetchStub(() => jsonResponse(200, {})));
    const html = renderToStaticMarkup(<ThemeEditorPanel editor={editor} />);
    for (const group of ["Backgrounds", "Text", "Accent", "Status"])
      expect(html).toContain(group);
    for (const preset of THEME_PRESETS)
      expect(html).toContain(preset.label.replace("&", "&amp;"));
    expect(html.match(/type="color"/g)).toHaveLength(THEME_COLOR_KEYS.length);
    expect(html.match(/<label/g)).toHaveLength(THEME_COLOR_KEYS.length);
    expect(html).toContain("Save");
    expect(html).toContain("Cancel");
    expect(html).toContain("Reset to Obsidian");
  });
});

describe("admin gating", () => {
  it("renders the Theme editor from the Branding settings section", () => {
    const branding = createDefaultSettingsSections().get("branding");
    expect(branding).toBeDefined();
    const html = renderToStaticMarkup(<>{branding?.render({ csrfToken: "t", userId: 1, availableFeatures: new Set<string>(), onFeaturesChanged: () => undefined, onAppInfoChanged: () => undefined, openSection: () => undefined })}</>);
    expect(html).toContain('aria-label="Theme"');
  });

  it("does not render the Theme editor on the Services launchpad or in the admin panel", async () => {
    const { readFileSync } = await import("node:fs");
    const servicesSource = readFileSync(
      new URL("../../components/views/ServicesView.tsx", import.meta.url),
      "utf8",
    );
    expect(servicesSource).not.toContain("AdminServicesPanel");
    expect(servicesSource).not.toContain("AdminThemeSection");
    const panelSource = readFileSync(
      new URL("../../components/views/AdminServicesPanel.tsx", import.meta.url),
      "utf8",
    );
    expect(panelSource).not.toContain("AdminThemeSection");
  });

  it("keeps the Settings tab, which hosts the Theme editor, away from non-admins", () => {
    const media = ["movies_tv"];
    const registry = createDefaultPageRegistry();
    const pages = registry.list();
    const userItems = visibleNavItems(pages, new Set(["movies_tv"]), media, "user");
    const adminItems = visibleNavItems(pages, new Set(["movies_tv"]), media, "admin");
    expect(isTabVisible("settings", userItems, registry)).toBe(false);
    expect(isTabVisible("settings", adminItems, registry)).toBe(true);
    expect(createDefaultAccountSections().ids()).not.toContain("branding");
  });
});
