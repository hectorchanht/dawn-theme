// Failure / fallback paths the main suite skips.
// `it.fails` marks a test that documents a known bug: it passes while the bug
// exists and turns red once the product code is fixed (then drop `.fails`).
import { describe, it, expect, vi, afterEach } from "vitest";
import {
	applyTheme,
	nextTheme,
	parseTheme,
	readTheme,
	resolveInitialTheme,
	themeInitScript,
	type ThemeStorage,
} from "../src/index.js";

afterEach(() => {
	vi.unstubAllGlobals();
});

function dom(opts: { attr?: string | null; mq?: Record<string, boolean> | "throws" | "missing" } = {}) {
	const set: Record<string, string> = {};
	const meta: Record<string, string> = {};
	const link: Record<string, string> = {};
	const root = {
		style: {} as Record<string, string>,
		getAttribute: () => opts.attr ?? null,
		setAttribute: (k: string, v: string) => void (set[k] = v),
	};
	vi.stubGlobal("document", {
		documentElement: root,
		querySelector: (sel: string) =>
			sel.includes("meta")
				? { setAttribute: (k: string, v: string) => void (meta[k] = v) }
				: sel.includes("link")
					? { setAttribute: (k: string, v: string) => void (link[k] = v) }
					: null,
	});
	const store = new Map<string, string>();
	const mq = opts.mq;
	vi.stubGlobal("window", {
		localStorage: {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, v),
		},
		...(mq === "missing"
			? {}
			: {
					matchMedia: (q: string) => {
						if (mq === "throws") throw new Error("bad query");
						return { matches: mq?.[q] ?? false };
					},
				}),
	});
	return { set, meta, link, root, store };
}

const throwingStorage: ThemeStorage = {
	getItem: () => {
		throw new Error("SecurityError");
	},
	setItem: () => {
		throw new Error("QuotaExceededError");
	},
};

const DARK_Q = "(prefers-color-scheme: dark)";
const LIGHT_Q = "(prefers-color-scheme: light)";

describe("parseTheme / nextTheme edge cases", () => {
	it("empty allowlist falls back to the default pair", () => {
		expect(parseTheme("light", [])).toBe("light");
		expect(parseTheme("sepia", [])).toBe("dark");
		expect(nextTheme("dark", [])).toBe("light");
	});

	it("explicit fallback wins over the first allowed theme", () => {
		expect(parseTheme(undefined, ["a", "b"], "b")).toBe("b");
		expect(parseTheme("", ["a", "b"])).toBe("a");
	});

	it("nextTheme from an unknown theme starts at the first entry", () => {
		expect(nextTheme("nope", ["a", "b", "c"])).toBe("a");
		expect(nextTheme("dark", { themes: [] })).toBe("light");
		expect(nextTheme("dark", {})).toBe("light");
	});
});

describe("option resolution", () => {
	it("defaultTheme outside the list → themes[0]", () => {
		dom();
		expect(resolveInitialTheme({ themes: ["sepia", "oled"], defaultTheme: "dark" })).toBe("sepia");
	});

	it("empty themes array → default pair", () => {
		const d = dom();
		d.store.set("dawn-theme", "light");
		expect(resolveInitialTheme({ themes: [] })).toBe("light");
	});
});

describe("resolveInitialTheme fallbacks", () => {
	it("stored value outside the list is ignored → OS preference", () => {
		const d = dom({ mq: { [LIGHT_Q]: true } });
		d.store.set("dawn-theme", "sepia");
		expect(resolveInitialTheme({ followSystem: true })).toBe("light");
	});

	it("followSystem off ignores the OS", () => {
		dom({ mq: { [LIGHT_Q]: true } });
		expect(resolveInitialTheme()).toBe("dark");
	});

	it("custom followSystem queries are used", () => {
		dom({ mq: { "(x-dark)": false, "(x-light)": true } });
		expect(resolveInitialTheme({ followSystem: { darkQuery: "(x-dark)", lightQuery: "(x-light)" } })).toBe("light");
	});

	it("neither query matches → defaultTheme", () => {
		dom({ mq: {} });
		expect(resolveInitialTheme({ followSystem: true, defaultTheme: "light" })).toBe("light");
	});

	it("matchMedia missing or throwing → defaultTheme, never throws", () => {
		dom({ mq: "missing" });
		expect(resolveInitialTheme({ followSystem: true })).toBe("dark");
		dom({ mq: "throws" });
		expect(resolveInitialTheme({ followSystem: true })).toBe("dark");
	});

	it("restricted storage (getItem throws) never throws", () => {
		dom();
		expect(resolveInitialTheme({ storage: throwingStorage })).toBe("dark");
	});

	// BUG: the getItem throw skips the OS step (systemTheme sits inside the
	// same try), so Safari-private / blocked-storage users with an OS light
	// preference get defaultTheme. Docs promise stored → OS → default.
	it.fails("restricted storage still follows the OS preference", () => {
		dom({ mq: { [LIGHT_Q]: true } });
		expect(resolveInitialTheme({ followSystem: true, storage: throwingStorage })).toBe("light");
	});
});

describe("readTheme fallbacks", () => {
	it("attribute value outside the list → defaultTheme", () => {
		dom({ attr: "sepia" });
		expect(readTheme()).toBe("dark");
	});

	it("root getter that throws or returns null → defaultTheme", () => {
		dom({ attr: "light" });
		expect(
			readTheme({
				root: () => {
					throw new Error("boom");
				},
			}),
		).toBe("dark");
		expect(readTheme({ root: () => null, defaultTheme: "light" })).toBe("light");
	});
});

describe("applyTheme failure paths", () => {
	it("no document (SSR) → no throw, no onChange", () => {
		const onChange = vi.fn();
		expect(() => applyTheme("light", { onChange })).not.toThrow();
		expect(onChange).not.toHaveBeenCalled();
	});

	it("throwing onChange does not break theming or persistence", () => {
		const d = dom();
		applyTheme("light", {
			onChange: () => {
				throw new Error("user bug");
			},
		});
		expect(d.set["data-theme"]).toBe("light");
		expect(d.store.get("dawn-theme")).toBe("light");
	});

	it("unknown theme colour falls back to the defaultTheme colour", () => {
		const d = dom();
		applyTheme("sepia");
		expect(d.meta.content).toBe("#000000");
		expect(d.root.style.colorScheme).toBe("light");
	});

	it("missing meta / link elements are tolerated", () => {
		const d = dom();
		applyTheme("light", { themeColorSelector: "#none", faviconSelector: "#none", favicon: { light: "/l.png" } });
		expect(d.set["data-theme"]).toBe("light");
	});

	it("global-flag darkNamePattern gives the same answer every call", () => {
		const d = dom();
		const darkNamePattern = /dark/g;
		applyTheme("dark", { darkNamePattern });
		expect(d.root.style.colorScheme).toBe("dark");
		applyTheme("dark", { darkNamePattern });
		expect(d.root.style.colorScheme).toBe("dark");
	});

	it("restricted storage (setItem throws) still applies the DOM theme", () => {
		const d = dom();
		applyTheme("light", { storage: throwingStorage });
		expect(d.set["data-theme"]).toBe("light");
		expect(d.root.style.colorScheme).toBe("light");
	});

	// BUG: setItem throws before onChange runs, so the app's own state never
	// hears about a theme that IS on screen (React toggle desyncs in
	// Safari-private / quota-full). Docs: "writes localStorage, then calls onChange".
	it.fails("restricted storage still calls onChange", () => {
		dom();
		const onChange = vi.fn();
		applyTheme("light", { storage: throwingStorage, onChange });
		expect(onChange).toHaveBeenCalledWith("light");
	});
});

describe("themeInitScript runtime fallbacks", () => {
	function run(script: string, ls: { getItem: (k: string) => string | null }, win: Record<string, unknown> = {}) {
		const attrs: Record<string, string> = {};
		const r = { style: {} as Record<string, string>, setAttribute: (k: string, v: string) => void (attrs[k] = v) };
		const doc = { documentElement: r, querySelector: () => null };
		new Function("document", "localStorage", "window", script)(doc, ls, win);
		return { attrs, colorScheme: r.style.colorScheme };
	}

	it("stored value outside the list → fallback theme", () => {
		const out = run(themeInitScript(), { getItem: () => "sepia" });
		expect(out.attrs["data-theme"]).toBe("dark");
		expect(out.colorScheme).toBe("dark");
	});

	it("followSystem without matchMedia → fallback, no throw", () => {
		const out = run(themeInitScript({ followSystem: true, defaultTheme: "light" }), { getItem: () => null });
		expect(out.attrs["data-theme"]).toBe("light");
	});

	it("throwing localStorage is swallowed (no attribute set)", () => {
		const s = themeInitScript();
		expect(() =>
			run(s, {
				getItem: () => {
					throw new Error("SecurityError");
				},
			}),
		).not.toThrow();
	});

	it("agrees with resolveInitialTheme on OS light", () => {
		const opts = { followSystem: true, themes: ["night", "paper"] };
		dom({ mq: { [LIGHT_Q]: true, [DARK_Q]: false } });
		const js = resolveInitialTheme(opts);
		const out = run(themeInitScript(opts), { getItem: () => null }, {
			matchMedia: (q: string) => ({ matches: q === LIGHT_Q }),
		});
		expect(out.attrs["data-theme"]).toBe(js);
		expect(js).toBe("paper");
	});

	// BUG (low, dev-controlled input): JSON.stringify does not escape "<", so
	// a storageKey / colour / favicon value containing "</script>" ends the
	// inline <script> tag early when embedded via dangerouslySetInnerHTML.
	it.fails("output never contains a closing script tag", () => {
		expect(themeInitScript({ storageKey: "x</script><script>alert(1)//" })).not.toMatch(/<\/script/i);
	});

	it("explicit colorSchemes beat the name heuristic, same as applyTheme", () => {
		const opts = { themes: ["midday", "oled"], colorSchemes: { midday: "dark", oled: "light" } };
		for (const [theme, scheme] of Object.entries(opts.colorSchemes)) {
			const d = dom();
			applyTheme(theme, opts);
			expect(d.root.style.colorScheme).toBe(scheme);
			expect(run(themeInitScript(opts), { getItem: () => theme }).colorScheme).toBe(scheme);
		}
	});

	// BUG: one try wraps the whole script, so a blocked localStorage skips
	// every step: no theme attribute, no color-scheme, no OS preference, even
	// though resolveInitialTheme returns defaultTheme for the same visitor.
	it.fails("blocked localStorage still paints the default theme", () => {
		const out = run(themeInitScript({ defaultTheme: "light" }), {
			getItem: () => {
				throw new Error("SecurityError");
			},
		});
		expect(out.attrs["data-theme"]).toBe("light");
	});
});

describe("blocked browser access", () => {
	it("a localStorage getter that throws never breaks the JS API", () => {
		const d = dom();
		vi.stubGlobal("window", {
			get localStorage() {
				throw new Error("SecurityError");
			},
		});
		expect(resolveInitialTheme({ defaultTheme: "light" })).toBe("light");
		expect(() => applyTheme("light")).not.toThrow();
		expect(d.set["data-theme"]).toBe("light");
	});

	it("root getter returning null still updates browser chrome and persists", () => {
		const d = dom();
		applyTheme("light", { root: () => null });
		expect(d.set).toEqual({});
		expect(d.meta.content).toBe("#ffffff");
		expect(d.store.get("dawn-theme")).toBe("light");
	});
});
