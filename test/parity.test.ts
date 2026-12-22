// Two things line coverage cannot show:
//  1. parity: the inline head script and the JS API are separate
//     implementations of the same rules; if they drift, the page flashes.
//  2. optional DOM parts (meta, favicon, colour) must not stop persistence.
// `it.fails` documents a known bug: drop `.fails` once product code is fixed.
import { describe, it, expect, vi, afterEach } from "vitest";
import {
	applyTheme,
	DEFAULT_THEMES,
	readTheme,
	resolveInitialTheme,
	themeInitScript,
	type ThemeOptions,
} from "../src/index.js";

afterEach(() => {
	vi.unstubAllGlobals();
});

type Attrs = Record<string, string>;
interface Env {
	stored?: string;
	cookie?: string;
	/** Which media queries match, or "throws". */
	mq?: string[] | "throws";
	/** Selectors with no matching element. */
	missing?: string[];
}

const DARK_Q = "(prefers-color-scheme: dark)";
const LIGHT_Q = "(prefers-color-scheme: light)";
const META = 'meta[name="theme-color"]';
const ICON = 'link[rel="icon"]';

/** Fresh fake page; stubs the globals both implementations use. */
function page(env: Env = {}) {
	const attrs: Attrs = {};
	const els: Record<string, Attrs> = {};
	const style: Attrs = {};
	const store = new Map<string, string>();
	if (env.stored != null) store.set("dawn-theme", env.stored);
	const localStorage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
	};
	vi.stubGlobal("document", {
		cookie: env.cookie ?? "",
		documentElement: {
			style,
			getAttribute: (k: string) => attrs[k] ?? null,
			setAttribute: (k: string, v: string) => void (attrs[k] = v),
		},
		querySelector: (sel: string) =>
			env.missing?.includes(sel)
				? null
				: { setAttribute: (k: string, v: string) => void ((els[sel] ??= {})[k] = v) },
	});
	vi.stubGlobal("localStorage", localStorage);
	vi.stubGlobal("window", {
		localStorage,
		matchMedia: (q: string) => {
			if (env.mq === "throws") throw new Error("bad query");
			return { matches: env.mq?.includes(q) ?? false };
		},
	});
	return { attrs, els, style, store };
}

const viaScript = (o: ThemeOptions, env: Env) => {
	const p = page(env);
	new Function(themeInitScript(o))();
	return { attrs: p.attrs, els: p.els, style: p.style };
};
const viaApi = (o: ThemeOptions, env: Env) => {
	const p = page(env);
	applyTheme(resolveInitialTheme(o), o);
	return { attrs: p.attrs, els: p.els, style: p.style };
};

describe("head script and JS API paint the same page", () => {
	const custom: ThemeOptions = {
		themes: ["sepia", "oled", "paper"],
		defaultTheme: "paper",
		attribute: "data-bs-theme",
		followSystem: true,
		systemMap: { dark: "oled", light: "sepia" },
		colors: { sepia: "#f4ecd8", paper: "#ffffff" }, // oled → default colour
		favicon: { oled: "/oled.png" },
		colorSchemes: { sepia: "dark" },
	};
	const optionSets: Record<string, [ThemeOptions, string[]]> = {
		// expected theme per env below: none, OS dark, OS light, both, stored light, stored oled, garbage
		defaults: [{}, ["dark", "dark", "dark", "dark", "light", "dark", "dark"]],
		followSystem: [
			{ followSystem: true, defaultTheme: "light" },
			["light", "dark", "light", "dark", "light", "light", "light"],
		],
		custom: [custom, ["paper", "oled", "sepia", "oled", "paper", "oled", "paper"]],
		"systemMap outside the list": [
			{ themes: ["a", "b", "c"], defaultTheme: "c", followSystem: true, systemMap: { dark: "x", light: "y" } },
			["c", "a", "b", "a", "c", "c", "c"],
		],
		"single theme": [
			{ themes: ["night"], followSystem: true },
			["night", "night", "night", "night", "night", "night", "night"],
		],
		"partial custom queries": [
			{ followSystem: { darkQuery: "(x-dark)" }, defaultTheme: "dark" },
			["dark", "dark", "light", "light", "light", "dark", "dark"],
		],
	};
	const envs: Env[] = [
		{},
		{ mq: [DARK_Q] },
		{ mq: [LIGHT_Q] },
		{ mq: [DARK_Q, LIGHT_Q] },
		{ stored: "light" },
		{ stored: "oled" },
		{ stored: "garbage" },
	];
	for (const [name, [opts, expected]] of Object.entries(optionSets)) {
		envs.forEach((env, i) => {
			it(`${name} / ${JSON.stringify(env)} → ${expected[i]}`, () => {
				const script = viaScript(opts, env);
				expect(script.attrs).toEqual({ [opts.attribute ?? "data-theme"]: expected[i] });
				expect(script).toEqual(viaApi(opts, env));
			});
		});
	}

	it("a theme applied by the API is what the script paints on reload", () => {
		const p = page();
		applyTheme("light");
		expect(viaScript({}, { stored: p.store.get("dawn-theme") }).attrs["data-theme"]).toBe("light");
	});

	it("readTheme reads the configured attribute, whoever wrote it", () => {
		const o: ThemeOptions = { attribute: "data-bs-theme" };
		page();
		applyTheme("light", o);
		expect(readTheme(o)).toBe("light");
		expect(readTheme()).toBe("dark"); // data-theme was never set
		page({ stored: "light" });
		new Function(themeInitScript(o))();
		expect(readTheme(o)).toBe("light");
	});

	it("the cookie inlineRead from the ThemeStorage docs works", () => {
		const o: ThemeOptions = {
			storage: {
				getItem: () => null,
				setItem: () => {},
				inlineRead: '(document.cookie.match(new RegExp("(?:^|; )"+k+"=([^;]*)"))||[])[1]||null',
			},
		};
		expect(viaScript(o, { cookie: "a=1; dawn-theme=light; b=2" }).attrs["data-theme"]).toBe("light");
		expect(viaScript(o, { cookie: "not-dawn-theme=light" }).attrs["data-theme"]).toBe("dark");
		expect(viaScript(o, {}).attrs["data-theme"]).toBe("dark");
	});

	// BUG: a throwing matchMedia aborts the whole head script (one outer try),
	// so nothing is painted; resolveInitialTheme returns defaultTheme.
	it.fails("throwing matchMedia paints the default theme", () => {
		const o: ThemeOptions = { followSystem: true, defaultTheme: "light" };
		expect(viaScript(o, { mq: "throws" })).toEqual(viaApi(o, { mq: "throws" }));
	});
});

describe("optional DOM parts never block persistence or onChange", () => {
	const favicon = { light: "/l.png" };
	it.each([
		["theme-color meta missing", { missing: [META] }, { favicon }],
		["favicon link missing", { missing: [ICON] }, { favicon }],
		["both missing", { missing: [META, ICON] }, { favicon }],
	] as [string, Env, ThemeOptions][])("%s", (_name, env, o) => {
		const p = page(env);
		const onChange = vi.fn();
		applyTheme("light", { ...o, onChange });
		expect(p.attrs["data-theme"]).toBe("light");
		expect(p.store.get("dawn-theme")).toBe("light");
		expect(onChange.mock.calls).toEqual([["light"]]);
	});

	// BUG (low): an invalid selector makes querySelector throw before setItem, so
	// the theme shows but is neither saved nor reported. A selector that merely
	// matches nothing is fine (cases above).
	it.fails("invalid themeColorSelector still persists the theme", () => {
		const p = page();
		const query = document.querySelector;
		document.querySelector = ((sel: string) => {
			if (sel === "meta[") throw new SyntaxError("not a valid selector");
			return query(sel);
		}) as typeof document.querySelector;
		applyTheme("light", { themeColorSelector: "meta[" });
		expect(p.store.get("dawn-theme")).toBe("light");
	});

	it("no colour for the theme or the default → meta left untouched", () => {
		const p = page();
		applyTheme("light", { colors: {} });
		expect(p.els).toEqual({});
		expect(p.store.get("dawn-theme")).toBe("light");
		expect(viaScript({ colors: {} }, { stored: "light" }).els).toEqual({});
	});

	it("theme without a favicon entry leaves the current favicon", () => {
		const p = page();
		applyTheme("dark", { favicon });
		expect(p.els[ICON]).toBeUndefined();
	});
});

describe("defaults cannot be changed by a consumer", () => {
	// BUG (low): docs say every option default is frozen, but the themes array
	// is not; one consumer's push/sort changes the defaults for the whole page.
	it.fails("DEFAULT_THEMES is frozen", () => {
		expect(Object.isFrozen(DEFAULT_THEMES)).toBe(true);
	});
});
