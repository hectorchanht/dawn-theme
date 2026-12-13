// @dawn-studio/theme — any-theme support for Dawn Studio apps.
//
// Convention: `<html data-theme="...">` drives CSS variables; the choice
// persists in localStorage; the browser chrome (`theme-color` meta) follows.
// Any theme names work ("dark", "light", "sepia", "oled"…); dark is the default.
//
// Wiring:
//   1. In `<head>`, inline `themeInitScript()` — reads localStorage and sets
//      the theme attribute BEFORE first paint (no wrong-theme flash).
//   2. In your app shell, `readTheme()` on mount and `applyTheme(t)` on toggle.

/** Any theme name ("dark", "light", "sepia", "oled"…). */
export type Theme = string;

/** Convenience constants for the classic pair. */
export const DARK: Theme = "dark";
export const LIGHT: Theme = "light";

/** Default allowed theme list. */
export const DEFAULT_THEMES: Theme[] = [DARK, LIGHT];

/** Fallback when nothing is stored / SSR. */
export const DEFAULT_THEME: Theme = DARK;

/** System-preference matching queries. */
export interface SystemThemeQueries {
	/** @default "(prefers-color-scheme: dark)" */
	darkQuery?: string;
	/** @default "(prefers-color-scheme: light)" */
	lightQuery?: string;
}

/** Default prefers-color-scheme queries used by `followSystem: true`. */
export const DEFAULT_SYSTEM_THEME_QUERIES: Readonly<Required<SystemThemeQueries>> =
	Object.freeze({
		darkQuery: "(prefers-color-scheme: dark)",
		lightQuery: "(prefers-color-scheme: light)",
	});

/** Which theme the OS dark / light preference maps to. */
export interface SystemThemeMap {
	/** Theme for OS dark. @default "dark" (when in the list, else themes[0]) */
	dark?: Theme;
	/** Theme for OS light. @default "light" (when in the list, else themes[1] ?? themes[0]) */
	light?: Theme;
}

/**
 * Where the chosen theme persists. `getItem` / `setItem` match the Web
 * Storage API, so `sessionStorage` or any wrapper works as-is.
 */
export interface ThemeStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	/**
	 * JS expression the inline head script evaluates to read the stored
	 * theme; the storage key is in scope as `k`. Required for
	 * `themeInitScript` with a custom storage (it cannot call your object).
	 * Example (cookie): `(document.cookie.match(new RegExp("(?:^|; )"+k+"=([^;]*)"))||[])[1]||null`
	 */
	inlineRead?: string;
}

export interface ThemeOptions {
	/** Storage key. @default "dawn-theme" */
	storageKey?: string;
	/** Theme attribute on the root element. @default "data-theme" */
	attribute?: string;
	/** Allowed theme names (cycle order for nextTheme). @default ["dark", "light"] */
	themes?: string[];
	/** Fallback theme. @default "dark" (or themes[0] when custom) */
	defaultTheme?: string;
	/**
	 * Follow the OS preference when nothing is stored (mapping: `systemMap`).
	 * `true` uses DEFAULT_SYSTEM_THEME_QUERIES; pass an object for custom
	 * queries. @default false
	 */
	followSystem?: boolean | SystemThemeQueries;
	/** Browser chrome color per theme (theme-color meta). @default { dark: "#000000", light: "#ffffff" } */
	colors?: Record<string, string>;
	/**
	 * Favicon swap per theme. @default null (don't touch the favicon).
	 * Example: { dark: "/favicon.png", light: "/favicon-light.png" }
	 */
	favicon?: Record<string, string> | null;
	/**
	 * CSS color-scheme per theme. @default {} (inferred from the name via
	 * `darkNamePattern`). Example: { sepia: "light", oled: "dark" }
	 */
	colorSchemes?: Record<string, string>;
	/** Selector of the element whose `content` gets the theme color. @default 'meta[name="theme-color"]' */
	themeColorSelector?: string;
	/** Selector of the element whose `href` gets the favicon. @default 'link[rel="icon"]' */
	faviconSelector?: string;
	/**
	 * Element that carries the theme attribute + color-scheme (or a getter
	 * for it). @default null (= document.documentElement). The inline head
	 * script can only target <html>, so themeInitScript rejects a custom root.
	 */
	root?: Element | (() => Element | null) | null;
	/** OS dark / light → theme name. A name not in `themes` falls back to the positional rule. @default { dark: "dark", light: "light" } */
	systemMap?: SystemThemeMap;
	/** Theme names matching this get color-scheme "dark" (unless in colorSchemes). @default /dark|oled|night|black/i */
	darkNamePattern?: RegExp;
	/** Persistence adapter. @default null (= window.localStorage) */
	storage?: ThemeStorage | null;
	/** Called by applyTheme after the theme is applied. */
	onChange?: (theme: Theme) => void;
}

/**
 * Every option default, frozen; the code reads these (no second copy).
 * `onChange` has no default (undefined).
 */
export const DEFAULT_THEME_OPTIONS = Object.freeze({
	storageKey: "dawn-theme",
	attribute: "data-theme",
	themes: DEFAULT_THEMES,
	defaultTheme: DEFAULT_THEME,
	followSystem: false as boolean | SystemThemeQueries,
	colors: Object.freeze({ dark: "#000000", light: "#ffffff" }) as Readonly<
		Record<string, string>
	>,
	favicon: null as Readonly<Record<string, string>> | null,
	colorSchemes: Object.freeze({}) as Readonly<Record<string, string>>,
	themeColorSelector: 'meta[name="theme-color"]',
	faviconSelector: 'link[rel="icon"]',
	root: null as ThemeOptions["root"],
	systemMap: Object.freeze({ dark: DARK, light: LIGHT }) as Readonly<
		Required<SystemThemeMap>
	>,
	darkNamePattern: /dark|oled|night|black/i as RegExp,
	storage: null as ThemeStorage | null,
});

interface ResolvedOptions {
	storageKey: string;
	attribute: string;
	themes: string[];
	defaultTheme: string;
	followSystem: boolean | SystemThemeQueries;
	colors: Readonly<Record<string, string>>;
	favicon: Readonly<Record<string, string>> | null;
	colorSchemes: Readonly<Record<string, string>>;
	themeColorSelector: string;
	faviconSelector: string;
	root: ThemeOptions["root"];
	systemMap: SystemThemeMap;
	darkNamePattern: RegExp;
	storage: ThemeStorage | null;
	onChange?: (theme: Theme) => void;
}

function resolveOpts(o: ThemeOptions = {}): ResolvedOptions {
	const D = DEFAULT_THEME_OPTIONS;
	const themes = o.themes && o.themes.length > 0 ? o.themes : D.themes;
	return {
		storageKey: o.storageKey ?? D.storageKey,
		attribute: o.attribute ?? D.attribute,
		themes,
		defaultTheme:
			o.defaultTheme && themes.includes(o.defaultTheme)
				? o.defaultTheme
				: (themes[0] ?? D.defaultTheme),
		followSystem: o.followSystem ?? D.followSystem,
		colors: o.colors ?? D.colors,
		favicon: o.favicon ?? D.favicon,
		colorSchemes: o.colorSchemes ?? D.colorSchemes,
		themeColorSelector: o.themeColorSelector ?? D.themeColorSelector,
		faviconSelector: o.faviconSelector ?? D.faviconSelector,
		root: o.root ?? D.root,
		systemMap: { ...D.systemMap, ...o.systemMap },
		darkNamePattern: o.darkNamePattern ?? D.darkNamePattern,
		storage: o.storage ?? D.storage,
		onChange: o.onChange,
	};
}

/** Root element: custom root/getter, else <html>. Throws only when no document (callers guard). */
function rootEl(c: ResolvedOptions): Element | null {
	const r = c.root;
	if (typeof r === "function") return r();
	return r ?? document.documentElement;
}

function storageOf(c: ResolvedOptions): ThemeStorage {
	return c.storage ?? window.localStorage;
}

/** System dark → theme: systemMap.dark when allowed, else themes[0]. */
function systemDarkTheme(c: ResolvedOptions): Theme {
	const m = c.systemMap.dark;
	return m != null && c.themes.includes(m) ? m : (c.themes[0] ?? DEFAULT_THEME);
}

/** System light → theme: systemMap.light when allowed, else themes[1] ?? themes[0]. */
function systemLightTheme(c: ResolvedOptions): Theme {
	const m = c.systemMap.light;
	return m != null && c.themes.includes(m)
		? m
		: (c.themes[1] ?? c.themes[0] ?? DEFAULT_THEME);
}

function systemQueries(c: ResolvedOptions): Required<SystemThemeQueries> {
	const q: SystemThemeQueries =
		typeof c.followSystem === "object" ? c.followSystem : {};
	return {
		darkQuery: q.darkQuery ?? DEFAULT_SYSTEM_THEME_QUERIES.darkQuery,
		lightQuery: q.lightQuery ?? DEFAULT_SYSTEM_THEME_QUERIES.lightQuery,
	};
}

/**
 * Parse a stored value against an allowlist; anything unrecognized →
 * fallback (default: first allowed theme, or "dark").
 */
export function parseTheme(
	v: string | null | undefined,
	allowed: string[] = DEFAULT_THEMES,
	fallback?: string,
): Theme {
	const list = allowed.length > 0 ? allowed : DEFAULT_THEMES;
	const fb = fallback ?? list[0] ?? DEFAULT_THEME;
	return v != null && list.includes(v) ? v : fb;
}

/**
 * Cycle to the next theme in the allowed list (wraps around).
 * Keeps the classic dark ↔ light flip for the default pair.
 */
export function nextTheme(
	t: Theme,
	themesOrOpts: string[] | { themes?: string[] } = DEFAULT_THEMES,
): Theme {
	const given = Array.isArray(themesOrOpts)
		? themesOrOpts
		: (themesOrOpts.themes ?? DEFAULT_THEMES);
	const list = given.length > 0 ? given : DEFAULT_THEMES;
	return list[(list.indexOf(t) + 1) % list.length]!;
}

/** CSS color-scheme for a theme: explicit map → name heuristic. */
function colorSchemeFor(t: string, c: ResolvedOptions): string {
	const mapped = c.colorSchemes[t];
	if (mapped) return mapped;
	c.darkNamePattern.lastIndex = 0;
	return c.darkNamePattern.test(t) ? "dark" : "light";
}

/**
 * Resolve the OS-preferred theme (null when followSystem is off or
 * matchMedia is unavailable). Mapping: system dark → the "dark" entry if
 * present, else themes[0]; system light → the "light" entry if present,
 * else themes[1] ?? themes[0].
 */
function systemTheme(c: ResolvedOptions): Theme | null {
	if (!c.followSystem) return null;
	if (typeof window === "undefined" || typeof window.matchMedia !== "function")
		return null;
	const { darkQuery, lightQuery } = systemQueries(c);
	try {
		if (window.matchMedia(darkQuery).matches) return systemDarkTheme(c);
		if (window.matchMedia(lightQuery).matches) return systemLightTheme(c);
	} catch {
		return null;
	}
	return null;
}

/**
 * Resolve the theme to use on first load: stored value → OS preference
 * (when followSystem) → defaultTheme. Never throws; SSR → defaultTheme.
 */
export function resolveInitialTheme(o: ThemeOptions = {}): Theme {
	const c = resolveOpts(o);
	try {
		const stored = storageOf(c).getItem(c.storageKey);
		if (stored && c.themes.includes(stored)) return stored;
		const sys = systemTheme(c);
		if (sys) return sys;
	} catch {
		/* restricted storage / SSR: fall through to default */
	}
	return c.defaultTheme;
}

/** Read the current theme from the DOM (source of truth); SSR → defaultTheme. */
export function readTheme(o: ThemeOptions = {}): Theme {
	const c = resolveOpts(o);
	if (typeof document === "undefined") return c.defaultTheme;
	let el: Element | null = null;
	try {
		el = rootEl(c);
	} catch {
		/* custom root getter threw: treat as missing */
	}
	return parseTheme(
		el?.getAttribute(c.attribute),
		c.themes,
		c.defaultTheme,
	);
}

/**
 * Apply + persist a theme: sets the theme attribute, `color-scheme`, the
 * theme-color meta, optionally swaps the favicon, writes localStorage, then
 * calls onChange. Never throws.
 */
export function applyTheme(t: Theme, o: ThemeOptions = {}): void {
	const c = resolveOpts(o);
	try {
		const root = rootEl(c);
		if (root) {
			root.setAttribute(c.attribute, t);
			(root as HTMLElement).style.colorScheme = colorSchemeFor(t, c);
		}
		const col = c.colors[t] ?? c.colors[c.defaultTheme];
		if (col) {
			document
				.querySelector(c.themeColorSelector)
				?.setAttribute("content", col);
		}
		const fav = c.favicon?.[t];
		if (fav) {
			document.querySelector(c.faviconSelector)?.setAttribute("href", fav);
		}
		storageOf(c).setItem(c.storageKey, t);
		try {
			c.onChange?.(t);
		} catch {
			/* user callback must not break theming */
		}
	} catch {
		/* SSR or restricted storage: theme just won't persist */
	}
}

/**
 * Inline `<head>` script (run before first paint): reads localStorage →
 * sets the theme attribute + color-scheme + theme-color (+ favicon)
 * synchronously, so the page never flashes the wrong theme. Embed verbatim:
 *
 *   <script dangerouslySetInnerHTML={{ __html: themeInitScript() }} />
 *
 * Accepts the same options. Two can't be inlined and throw here (a build /
 * SSR-time error, never at runtime): a custom `root` (before first paint only
 * <html> exists), and a custom `storage` without `inlineRead`.
 */
export function themeInitScript(o: ThemeOptions = {}): string {
	const c = resolveOpts(o);
	if (c.root != null)
		throw new Error(
			"@dawn-studio/theme: themeInitScript cannot target a custom `root` (only <html> exists before first paint); omit `root` for the head script",
		);
	if (c.storage != null && !c.storage.inlineRead)
		throw new Error(
			"@dawn-studio/theme: themeInitScript needs `storage.inlineRead` (a JS expression reading key `k`) to use a custom storage",
		);
	const read = c.storage?.inlineRead ?? "localStorage.getItem(k)";
	const key = JSON.stringify(c.storageKey);
	const attr = JSON.stringify(c.attribute);
	const themes = JSON.stringify(c.themes);
	const fallback = JSON.stringify(c.defaultTheme);
	const mapDark = JSON.stringify(systemDarkTheme(c));
	const mapLight = JSON.stringify(systemLightTheme(c));
	const cs: Record<string, string> = {};
	for (const t of c.themes) cs[t] = colorSchemeFor(t, c);
	const colorSchemes = JSON.stringify(cs);
	const colors = JSON.stringify(c.colors);
	const favicons = JSON.stringify(c.favicon ?? {});
	const { darkQuery, lightQuery } = systemQueries(c);
	const metaSel = JSON.stringify(c.themeColorSelector);
	const favSel = JSON.stringify(c.faviconSelector);
	const systemPick = c.followSystem
		? `var mm=window.matchMedia;` +
			`t=(mm&&mm(${JSON.stringify(darkQuery)}).matches)?${mapDark}:` +
			`(mm&&mm(${JSON.stringify(lightQuery)}).matches)?${mapLight}:${fallback};`
		: `t=${fallback};`;
	return (
		`try{var k=${key};var t=(${read});` +
		`if(${themes}.indexOf(t)<0){` +
		systemPick +
		`}` +
		`var r=document.documentElement;r.setAttribute(${attr},t);` +
		`r.style.colorScheme=(${colorSchemes}[t]||"light");` +
		`var m=document.querySelector(${metaSel});` +
		`if(m){var col=(${colors}[t]||${colors}[${fallback}]);if(col)m.setAttribute("content",col);}` +
		`var fav=(${favicons}[t]);` +
		`if(fav){var l=document.querySelector(${favSel});if(l)l.setAttribute("href",fav);}` +
		`}catch(e){}`
	);
}
