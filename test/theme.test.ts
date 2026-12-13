import { describe, it, expect, vi, afterEach } from "vitest";
import {
	applyTheme,
	nextTheme,
	parseTheme,
	readTheme,
	resolveInitialTheme,
	themeInitScript,
	DEFAULT_THEME,
	DEFAULT_THEMES,
	DARK,
	LIGHT,
	DEFAULT_THEME_OPTIONS,
	DEFAULT_SYSTEM_THEME_QUERIES,
	type Theme,
	type ThemeStorage,
} from "../src/index.js";

afterEach(() => {
	vi.unstubAllGlobals();
});

// --- minimal DOM stub --------------------------------------------------------

function stubDom(datasetTheme?: string, matchMediaMatches?: Record<string, boolean>) {
	const attrs = new Map<string, string>();
	const meta = { setAttribute: (k: string, v: string) => attrs.set(`meta:${k}`, v) };
	const link = { setAttribute: (k: string, v: string) => attrs.set(`link:${k}`, v) };
	const store = new Map<string, string>();
	const docEl = {
		dataset: { theme: datasetTheme },
		style: {} as Record<string, string>,
		getAttribute: (k: string) => (k === "data-theme" ? (datasetTheme ?? null) : null),
		setAttribute: (k: string, v: string) => {
			attrs.set(`attr:${k}`, v);
			if (k === "data-theme") docEl.dataset.theme = v;
		},
	};
	vi.stubGlobal("document", {
		documentElement: docEl,
		querySelector: (sel: string) => (sel.includes("meta") ? meta : sel.includes("link") ? link : null),
	});
	vi.stubGlobal("window", {
		localStorage: {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, v),
		},
		matchMedia: (q: string) => ({ matches: matchMediaMatches?.[q] ?? false }),
	});
	return { attrs, store, docEl };
}

describe("constants", () => {
	it("classic dark/light constants", () => {
		expect(DARK).toBe("dark");
		expect(LIGHT).toBe("light");
		expect(DEFAULT_THEME).toBe("dark");
		expect(DEFAULT_THEMES).toEqual(["dark", "light"]);
	});
});

describe("parseTheme / nextTheme", () => {
	it("parses stored values, defaults to dark", () => {
		expect(parseTheme("dark")).toBe("dark");
		expect(parseTheme("light")).toBe("light");
		expect(parseTheme(null)).toBe("dark");
		expect(parseTheme("sepia")).toBe("dark");
	});

	it("validates against an allowlist", () => {
		expect(parseTheme("sepia", ["sepia", "dark"])).toBe("sepia");
		expect(parseTheme("nope", ["sepia", "dark"])).toBe("sepia"); // → themes[0]
		expect(parseTheme(null, ["a", "b"])).toBe("a");
		expect(parseTheme("x", ["a", "b"], "b")).toBe("b"); // explicit fallback
	});

	it("flips the theme", () => {
		expect(nextTheme("dark")).toBe("light");
		expect(nextTheme("light")).toBe("dark");
	});

	it("cycles through an arbitrary list and wraps", () => {
		const themes = ["sepia", "oled", "light"];
		expect(nextTheme("sepia", themes)).toBe("oled");
		expect(nextTheme("oled", themes)).toBe("light");
		expect(nextTheme("light", themes)).toBe("sepia");
		expect(nextTheme("unknown", themes)).toBe("sepia");
		expect(nextTheme("sepia", { themes })).toBe("oled");
	});
});

describe("readTheme", () => {
	it("reads data-theme from the DOM", () => {
		stubDom("light");
		expect(readTheme()).toBe("light");
	});

	it("SSR (no document) → default", () => {
		expect(readTheme()).toBe("dark");
	});

	it("supports custom attribute and allowlist", () => {
		stubDom("sepia");
		expect(readTheme({ attribute: "data-theme", themes: ["sepia", "dark"] })).toBe("sepia");
		expect(readTheme({ themes: ["sepia"] })).toBe("sepia");
		stubDom("bogus");
		expect(readTheme({ themes: ["sepia", "dark"] })).toBe("sepia"); // → themes[0]
	});
});

describe("applyTheme", () => {
	it("sets data-theme, color-scheme, theme-color meta and persists", () => {
		const { attrs, store, docEl } = stubDom("dark");
		applyTheme("light");
		expect(attrs.get("attr:data-theme")).toBe("light");
		expect(docEl.dataset.theme).toBe("light");
		expect(docEl.style.colorScheme).toBe("light");
		expect(attrs.get("meta:content")).toBe("#ffffff");
		expect(store.get("dawn-theme")).toBe("light");
	});

	it("uses custom storage key and colors, swaps favicon when configured", () => {
		const { attrs, store } = stubDom();
		applyTheme("dark", {
			storageKey: "my-app-theme",
			colors: { dark: "#111111", light: "#fafafa" },
			favicon: { dark: "/d.png", light: "/l.png" },
		});
		expect(attrs.get("meta:content")).toBe("#111111");
		expect(attrs.get("link:href")).toBe("/d.png");
		expect(store.get("my-app-theme")).toBe("dark");
	});

	it("leaves the favicon alone by default", () => {
		const { attrs } = stubDom();
		applyTheme("dark");
		expect(attrs.has("link:href")).toBe(false);
	});

	it("applies arbitrary themes with custom attribute, color-scheme inference and onChange", () => {
		const { attrs, store, docEl } = stubDom();
		const seen: string[] = [];
		applyTheme("oled", {
			attribute: "data-bs-theme",
			themes: ["sepia", "oled"],
			colors: { sepia: "#f4ecd8", oled: "#000000" },
			onChange: (t) => seen.push(t),
		});
		expect(attrs.get("attr:data-bs-theme")).toBe("oled");
		expect(docEl.style.colorScheme).toBe("dark"); // heuristic: oled → dark
		expect(attrs.get("meta:content")).toBe("#000000");
		expect(store.get("dawn-theme")).toBe("oled");
		expect(seen).toEqual(["oled"]);
	});
});

describe("resolveInitialTheme", () => {
	it("stored value wins", () => {
		const { store } = stubDom(undefined, { "(prefers-color-scheme: dark)": true });
		store.set("dawn-theme", "light");
		expect(resolveInitialTheme({ followSystem: true })).toBe("light");
	});

	it("falls back to OS preference when nothing stored", () => {
		stubDom(undefined, { "(prefers-color-scheme: dark)": true });
		expect(resolveInitialTheme({ followSystem: true })).toBe("dark");
		stubDom(undefined, { "(prefers-color-scheme: light)": true });
		expect(resolveInitialTheme({ followSystem: true })).toBe("light");
	});

	it("maps system dark/light into a custom theme list", () => {
		stubDom(undefined, { "(prefers-color-scheme: dark)": true });
		expect(resolveInitialTheme({ themes: ["sepia", "oled"], followSystem: true })).toBe("sepia");
		stubDom(undefined, { "(prefers-color-scheme: light)": true });
		expect(resolveInitialTheme({ themes: ["sepia", "oled"], followSystem: true })).toBe("oled");
		stubDom(undefined, { "(prefers-color-scheme: dark)": true });
		expect(
			resolveInitialTheme({
				themes: ["sepia", "dark", "light"],
				followSystem: { darkQuery: "(prefers-color-scheme: dark)" },
			}),
		).toBe("dark");
	});

	it("SSR / nothing stored → defaultTheme", () => {
		expect(resolveInitialTheme()).toBe("dark");
		expect(resolveInitialTheme({ defaultTheme: "sepia", themes: ["sepia"] })).toBe("sepia");
	});
});

describe("themeInitScript", () => {
	it("embeds the storage key and is dark-default", () => {
		const s = themeInitScript();
		expect(s).toContain('"dawn-theme"');
		expect(s).toContain('"data-theme"');
		expect(s.startsWith("try{")).toBe(true);
		expect(s.endsWith("}catch(e){}")).toBe(true);
	});

	it("honors custom key/colors/favicon", () => {
		const s = themeInitScript({
			storageKey: "k",
			colors: { dark: "#111", light: "#fff" },
			favicon: { dark: "/d.png", light: "/l.png" },
		});
		expect(s).toContain('"k"');
		expect(s).toContain("#111");
		expect(s).toContain("/l.png");
	});

	it("supports custom attribute, theme list and followSystem via matchMedia", () => {
		const s = themeInitScript({
			attribute: "data-bs-theme",
			themes: ["sepia", "oled"],
			defaultTheme: "sepia",
			followSystem: true,
		});
		expect(s).toContain('"data-bs-theme"');
		expect(s).toContain('["sepia","oled"]');
		expect(s).toContain("matchMedia");
		expect(s).toContain("(prefers-color-scheme: dark)");
		expect(s).toContain('"sepia"'); // fallback
	});

	it("is a single self-contained statement (safe to inline)", () => {
		const s = themeInitScript();
		expect(s.startsWith("try{")).toBe(true);
		expect(s.endsWith("}catch(e){}")).toBe(true);
	});
});

describe("DEFAULT_THEME_OPTIONS (config surface)", () => {
	it("exports every option default, frozen, matching today's behaviour", () => {
		expect(Object.isFrozen(DEFAULT_THEME_OPTIONS)).toBe(true);
		expect(Object.isFrozen(DEFAULT_THEME_OPTIONS.colors)).toBe(true);
		expect(Object.isFrozen(DEFAULT_THEME_OPTIONS.systemMap)).toBe(true);
		expect(Object.isFrozen(DEFAULT_SYSTEM_THEME_QUERIES)).toBe(true);
		expect(DEFAULT_THEME_OPTIONS.storageKey).toBe("dawn-theme");
		expect(DEFAULT_THEME_OPTIONS.attribute).toBe("data-theme");
		expect(DEFAULT_THEME_OPTIONS.themes).toBe(DEFAULT_THEMES);
		expect(DEFAULT_THEME_OPTIONS.defaultTheme).toBe(DEFAULT_THEME);
		expect(DEFAULT_THEME_OPTIONS.colors).toEqual({ dark: "#000000", light: "#ffffff" });
		expect(DEFAULT_THEME_OPTIONS.themeColorSelector).toBe('meta[name="theme-color"]');
		expect(DEFAULT_THEME_OPTIONS.faviconSelector).toBe('link[rel="icon"]');
		expect(DEFAULT_THEME_OPTIONS.root).toBeNull();
		expect(DEFAULT_THEME_OPTIONS.storage).toBeNull();
		expect(DEFAULT_THEME_OPTIONS.systemMap).toEqual({ dark: "dark", light: "light" });
		expect(Object.keys(DEFAULT_THEME_OPTIONS).sort()).toEqual(
			[
				"attribute", "colorSchemes", "colors", "darkNamePattern", "defaultTheme",
				"faviconSelector", "favicon", "followSystem", "root", "storage",
				"storageKey", "systemMap", "themeColorSelector", "themes",
			].sort(),
		);
	});

	it("the code reads the defaults object (no second copy)", () => {
		const { attrs } = stubDom();
		applyTheme("dark");
		expect(attrs.get("meta:content")).toBe(DEFAULT_THEME_OPTIONS.colors.dark);
		expect(themeInitScript()).toContain(JSON.stringify(DEFAULT_THEME_OPTIONS.themeColorSelector));
	});
});

describe("new options", () => {
	function selDom() {
		const seen: string[] = [];
		const store = new Map<string, string>();
		const el = (name: string) => ({
			setAttribute: (k: string, v: string) => seen.push(`${name}:${k}=${v}`),
		});
		vi.stubGlobal("document", {
			documentElement: { style: {}, setAttribute: () => {}, getAttribute: () => null },
			querySelector: (sel: string) => {
				seen.push(`q:${sel}`);
				return el(sel);
			},
		});
		vi.stubGlobal("window", {
			localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
		});
		return { seen, store };
	}

	it("themeColorSelector / faviconSelector pick the target elements", () => {
		const { seen } = selDom();
		applyTheme("light", {
			themeColorSelector: "meta#tc",
			faviconSelector: "link#fav",
			favicon: { light: "/l.png" },
		});
		expect(seen).toContain("q:meta#tc");
		expect(seen).toContain("meta#tc:content=#ffffff");
		expect(seen).toContain("link#fav:href=/l.png");
		expect(seen.some((x) => x.includes('meta[name="theme-color"]'))).toBe(false);
	});

	it("root: element or getter carries the attribute + color-scheme; readTheme reads it", () => {
		stubDom();
		const attrs: Record<string, string> = {};
		const box = {
			style: {} as Record<string, string>,
			setAttribute: (k: string, v: string) => void (attrs[k] = v),
			getAttribute: (k: string) => attrs[k] ?? null,
		} as unknown as Element;
		applyTheme("light", { root: box });
		expect(attrs["data-theme"]).toBe("light");
		expect((box as unknown as { style: Record<string, string> }).style.colorScheme).toBe("light");
		expect(readTheme({ root: () => box })).toBe("light");
		expect(readTheme({ root: () => null })).toBe("dark"); // missing root → default
		expect(readTheme({ root: () => { throw new Error("x"); } })).toBe("dark");
	});

	it("systemMap overrides the OS → theme mapping (JS API and head script)", () => {
		stubDom(undefined, { "(prefers-color-scheme: dark)": true });
		const opts = { themes: ["sepia", "oled", "paper"], followSystem: true, systemMap: { dark: "oled", light: "paper" } };
		expect(resolveInitialTheme(opts)).toBe("oled");
		stubDom(undefined, { "(prefers-color-scheme: light)": true });
		expect(resolveInitialTheme(opts)).toBe("paper");
		// a mapped name outside the list falls back to the positional rule
		expect(resolveInitialTheme({ ...opts, systemMap: { light: "nope" } })).toBe("oled");
		const s = themeInitScript(opts);
		expect(s).toContain('?"oled":');
		expect(s).toContain('?"paper":');
	});

	it("darkNamePattern decides color-scheme inference", () => {
		const { docEl } = stubDom();
		applyTheme("dusk", { themes: ["dusk"], darkNamePattern: /dusk/ });
		expect(docEl.style.colorScheme).toBe("dark");
		applyTheme("oled", { themes: ["oled"], darkNamePattern: /dusk/ });
		expect(docEl.style.colorScheme).toBe("light");
		// a global regex must not alternate results through lastIndex
		const g = /dark/g;
		applyTheme("dark", { darkNamePattern: g });
		expect(docEl.style.colorScheme).toBe("dark");
		applyTheme("dark", { darkNamePattern: g });
		expect(docEl.style.colorScheme).toBe("dark");
	});

	it("storage adapter replaces localStorage for read + write", () => {
		const { store } = stubDom(undefined, { "(prefers-color-scheme: dark)": true });
		const mem = new Map<string, string>([["dawn-theme", "light"]]);
		const storage: ThemeStorage = {
			getItem: (k) => mem.get(k) ?? null,
			setItem: (k, v) => void mem.set(k, v),
		};
		expect(resolveInitialTheme({ storage, followSystem: true })).toBe("light");
		applyTheme("dark", { storage });
		expect(mem.get("dawn-theme")).toBe("dark");
		expect(store.has("dawn-theme")).toBe(false); // localStorage untouched
	});

	it("themeInitScript refuses what it cannot inline (no silent mismatch)", () => {
		expect(() => themeInitScript({ root: () => null })).toThrow(/root/);
		expect(() => themeInitScript({ storage: { getItem: () => null, setItem: () => {} } })).toThrow(/inlineRead/);
		const s = themeInitScript({
			storage: { getItem: () => null, setItem: () => {}, inlineRead: "window.__read(k)" },
		});
		expect(s).toContain("window.__read(k)");
	});
});

describe("themeInitScript executes (seam: generated JS actually runs)", () => {
	function runInit(script: string, stored: Record<string, string>, mq: Record<string, boolean> = {}) {
		const attrs: Record<string, string> = {};
		const meta: Record<string, string> = {};
		const link: Record<string, string> = {};
		const r = { style: {} as Record<string, string>, setAttribute: (k: string, v: string) => void (attrs[k] = v) };
		const doc = {
			documentElement: r,
			querySelector: (sel: string) =>
				sel.startsWith("meta")
					? { setAttribute: (k: string, v: string) => void (meta[k] = v) }
					: sel.startsWith("link")
						? { setAttribute: (k: string, v: string) => void (link[k] = v) }
						: null,
		};
		const ls = { getItem: (k: string) => stored[k] ?? null };
		const win = { matchMedia: (q: string) => ({ matches: mq[q] ?? false }), __read: (k: string) => stored[`c:${k}`] ?? null };
		new Function("document", "localStorage", "window", script)(doc, ls, win);
		return { attrs, meta, link, colorScheme: r.style.colorScheme };
	}

	it("defaults: stored → attribute, color-scheme, theme-color", () => {
		const out = runInit(themeInitScript(), { "dawn-theme": "light" });
		expect(out.attrs["data-theme"]).toBe("light");
		expect(out.colorScheme).toBe("light");
		expect(out.meta.content).toBe("#ffffff");
	});

	it("followSystem + systemMap + favicon + custom selectors", () => {
		const s = themeInitScript({
			themes: ["sepia", "oled"],
			followSystem: true,
			systemMap: { dark: "oled" },
			colors: { oled: "#000000" },
			favicon: { oled: "/o.png" },
			themeColorSelector: "meta#tc",
			faviconSelector: "link#fav",
		});
		const out = runInit(s, {}, { "(prefers-color-scheme: dark)": true });
		expect(out.attrs["data-theme"]).toBe("oled");
		expect(out.colorScheme).toBe("dark");
		expect(out.meta.content).toBe("#000000");
		expect(out.link.href).toBe("/o.png");
	});

	it("custom storage via inlineRead", () => {
		const s = themeInitScript({
			storage: { getItem: () => null, setItem: () => {}, inlineRead: "window.__read(k)" },
		});
		expect(runInit(s, { "c:dawn-theme": "light" }).attrs["data-theme"]).toBe("light");
	});
});

// type-level sanity: Theme is now any string
const _t: Theme = "sepia";
void _t;
