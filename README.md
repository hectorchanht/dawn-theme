# @dawn-studio/theme

Any-theme support for Dawn Studio apps. Vanilla, zero dependencies. Extracted from Numerology.

- **Any theme names** — `"dark"`, `"light"`, `"sepia"`, `"oled"`, anything. Zero-config defaults keep working: dark default, `data-theme` attribute.
- **Everything configurable** — theme list, default, attribute, storage key and storage adapter, root element, OS mapping, per-theme browser-chrome colors and favicons (with their selectors), `color-scheme` mapping, change callback. Every default is exported (`DEFAULT_THEME_OPTIONS`).
- **Follow the OS** — `followSystem` resolves `prefers-color-scheme` when nothing is stored, in both the JS API and the inline head script.
- **SSR-safe, never throws** — every browser access is guarded.

## Install

```bash
npm i @dawn-studio/theme
```

## Wiring

**1. Inline the init script in `<head>`** — reads localStorage and sets the theme attribute *before first paint*, so the page never flashes the wrong theme:

```tsx
<script dangerouslySetInnerHTML={{ __html: themeInitScript() }} />
```

**2. Read on mount, apply on toggle:**

```ts
import { readTheme, applyTheme, nextTheme, type Theme } from "@dawn-studio/theme";

const [theme, setTheme] = useState<Theme>(() => readTheme());
const toggle = () => {
  const t = nextTheme(theme);
  applyTheme(t);
  setTheme(t);
};
```

**3. Drive your CSS from the theme attribute:**

```css
:root, [data-theme="dark"] { --bg: #000; --fg: #fff; }
[data-theme="light"] { --bg: #fff; --fg: #000; }
```

## Follow the OS preference

```ts
const opts = { followSystem: true };

// first load: stored choice → OS dark/light → "dark"
const initial = resolveInitialTheme(opts);

// same behavior before first paint — put this in <head>
themeInitScript(opts);
```

Custom themes with system mapping (system dark → the `"dark"` entry if present, else `themes[0]`; system light → the `"light"` entry if present, else `themes[1] ?? themes[0]`):

```tsx
const opts = {
  themes: ["sepia", "oled", "light"],
  defaultTheme: "sepia",
  followSystem: true, // or { darkQuery: "(prefers-color-scheme: dark)" }
  colors: { sepia: "#f4ecd8", oled: "#000000", light: "#ffffff" },
  onChange: (t) => console.log("theme →", t),
};

<script dangerouslySetInnerHTML={{ __html: themeInitScript(opts) }} />
<ThemeToggle onClick={() => { const t = nextTheme(theme, opts); applyTheme(t, opts); setTheme(t); }} />
```

## Options

Every setting is an option; every default is exported as the frozen
`DEFAULT_THEME_OPTIONS` object the code itself reads, so you spread it instead
of copying literals:

```ts
import { DEFAULT_THEME_OPTIONS, applyTheme } from "@dawn-studio/theme";
const opts = { ...DEFAULT_THEME_OPTIONS, storageKey: "my-app-theme" };
applyTheme("light", opts);
```

All functions (`applyTheme`, `readTheme`, `resolveInitialTheme`, `themeInitScript`, `nextTheme`) take the same options object.

| option | type | default | why |
|---|---|---|---|
| `storageKey` | `string` | `"dawn-theme"` | key the choice persists under; give each app its own to avoid cross-app bleed on one origin |
| `attribute` | `string` | `"data-theme"` | attribute your CSS selects on (`data-bs-theme` for Bootstrap, …) |
| `themes` | `string[]` | `["dark", "light"]` (`DEFAULT_THEMES`) | allowlist + `nextTheme` cycle order; anything else stored is ignored |
| `defaultTheme` | `string` | `"dark"` (or `themes[0]` when custom) | fallback when nothing valid is stored / SSR |
| `followSystem` | `boolean \| { darkQuery?, lightQuery? }` | `false` | follow the OS when nothing is stored; queries default to `DEFAULT_SYSTEM_THEME_QUERIES` (`prefers-color-scheme`) |
| `systemMap` | `{ dark?, light? }` | `{ dark: "dark", light: "light" }` | which theme the OS dark / light preference picks; a name not in `themes` falls back to `themes[0]` / `themes[1] ?? themes[0]` |
| `colors` | `Record<theme, color>` | `{ dark: "#000000", light: "#ffffff" }` | browser-chrome color (theme-color meta) per theme |
| `themeColorSelector` | `string` | `'meta[name="theme-color"]'` | element whose `content` gets the color (e.g. a media-scoped meta) |
| `favicon` | `Record<theme, url> \| null` | `null` | favicon swap per theme; `null` leaves the favicon alone |
| `faviconSelector` | `string` | `'link[rel="icon"]'` | element whose `href` gets the favicon |
| `colorSchemes` | `Record<theme, "dark" \| "light">` | `{}` | CSS `color-scheme` per theme; unlisted themes use `darkNamePattern` |
| `darkNamePattern` | `RegExp` | `/dark\|oled\|night\|black/i` | theme names matching it get `color-scheme: dark` |
| `root` | `Element \| () => Element \| null \| null` | `null` (= `<html>`) | element carrying the attribute + `color-scheme` (an embed, a shadow host). `themeInitScript` throws on a custom root: before first paint only `<html>` exists |
| `storage` | `ThemeStorage \| null` | `null` (= `localStorage`) | persistence adapter (`getItem` / `setItem`: `sessionStorage`, cookies, memory). For `themeInitScript` give `inlineRead`, a JS expression reading key `k`; without it the head script throws instead of silently reading `localStorage` |
| `onChange` | `(theme) => void` | none | called after `applyTheme` applied the theme; errors in it are swallowed |

Example with everything set:

```ts
applyTheme("oled", {
  storageKey: "my-app-theme",
  attribute: "data-bs-theme",
  themes: ["sepia", "oled", "paper"],
  defaultTheme: "sepia",
  followSystem: true,
  systemMap: { dark: "oled", light: "paper" },
  colors: { sepia: "#f4ecd8", oled: "#000000", paper: "#ffffff" },
  themeColorSelector: 'meta[name="theme-color"]:not([media])',
  favicon: { sepia: "/f-sepia.png", oled: "/f-oled.png" },
  faviconSelector: 'link[rel="icon"][type="image/png"]',
  colorSchemes: { sepia: "light" },
  darkNamePattern: /oled|dusk/i,
  storage: sessionStorage,
  onChange: (t) => track("theme", t),
});
```

## API

| Export | Description |
|---|---|
| `themeInitScript(opts?)` | Inline `<head>` script: localStorage → theme attribute + `color-scheme` + `theme-color` (+ favicon), synchronously before paint. Honors `themes`, `defaultTheme`, `followSystem` (via `matchMedia`), `attribute`, `colors`, `favicon`, `colorSchemes`. |
| `readTheme(opts?)` | Current theme from the DOM (source of truth); SSR-safe → `defaultTheme`. |
| `resolveInitialTheme(opts?)` | First-load resolution: stored → OS preference (`followSystem`) → `defaultTheme`. Never throws; SSR-safe. |
| `applyTheme(t, opts?)` | Sets the attribute, `color-scheme`, `theme-color` meta, optional favicon swap, persists to localStorage, then calls `onChange`. Never throws. |
| `parseTheme(v, allowed?, fallback?)` | Validates against an allowlist; garbage → `fallback` (default: `allowed[0]`, else `"dark"`). |
| `nextTheme(t, themesOrOpts?)` | Cycles through the theme list (wraps); dark ↔ light for the default pair. |
| `DEFAULT_THEME_OPTIONS` | Frozen default of every option (see Options). |
| `DEFAULT_SYSTEM_THEME_QUERIES` | `{ darkQuery: "(prefers-color-scheme: dark)", lightQuery: "(prefers-color-scheme: light)" }` |
| `DEFAULT_THEME` | `"dark"` |
| `DEFAULT_THEMES` | `["dark", "light"]` |
| `DARK`, `LIGHT` | `"dark"`, `"light"` |
