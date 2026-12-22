// The other suites fake document/window. This one runs the shipped code in a
// real headless Chrome: real HTML parsing, localStorage, matchMedia, CSS.
// Needs Chrome (or CHROME_PATH); without it the suite shows as skipped, so a
// skipped run proves nothing about this seam.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { themeInitScript, type ThemeOptions } from "../src/index.js";

const chrome = [
	process.env.CHROME_PATH,
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/usr/bin/google-chrome",
	"/usr/bin/chromium",
	"/usr/bin/chromium-browser",
].find((p) => p && existsSync(p));

const repo = fileURLToPath(new URL("..", import.meta.url));
const pages = new Map<string, string>();
let tmp: string;
let server: Server;
let origin: string;

beforeAll(async () => {
	if (!chrome) return;
	tmp = mkdtempSync(join(tmpdir(), "dawn-theme-browser-"));
	execFileSync(process.execPath, [
		join(repo, "node_modules/typescript/bin/tsc"), "-p", join(repo, "tsconfig.json"), "--outDir", join(tmp, "dist"),
	]);
	const lib = readFileSync(join(tmp, "dist/index.js"), "utf8");
	server = createServer((req, res) => {
		const js = req.url === "/theme.js";
		const body = js ? lib : pages.get(req.url ?? "");
		res.writeHead(body == null ? 404 : 200, { "content-type": js ? "text/javascript" : "text/html; charset=utf-8" });
		res.end(body ?? "");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(async () => {
	if (server) await new Promise((done) => server.close(done));
	if (tmp) rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** Page whose <head> inlines the script; `before` runs first, `after` once the body exists. */
const html = (o: ThemeOptions, { before = "", after = "" } = {}) => `<!doctype html><html><head>
<meta name="theme-color" content="#123456"><link rel="icon" href="data:,">
<style>[data-theme="light"] body{color:rgb(1,2,3)}[data-theme="dark"] body{color:rgb(4,5,6)}</style>
<script>${before}</script><script>${themeInitScript(o)}</script>
<script>window.early={theme:document.documentElement.getAttribute("data-theme"),body:document.body!==null};</script>
</head><body><pre id="out"></pre><script type="module">
import * as T from "/theme.js";
const out = (v) => { document.getElementById("out").textContent = JSON.stringify(v); };
const state = () => ({
	early: window.early,
	theme: document.documentElement.getAttribute("data-theme"),
	scheme: getComputedStyle(document.documentElement).colorScheme,
	color: getComputedStyle(document.body).color,
	meta: document.querySelector("meta[name=theme-color]").content,
});
${after || "out(state());"}
</script></body></html>`;

let profile = 0;
/** Load a page in a fresh Chrome profile and return what it wrote to #out. */
async function load(path: string, page: string, os: "dark" | "light" = "light") {
	pages.set(path, page);
	const { stdout } = await promisify(execFile)(
		chrome!,
		[
			"--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
			"--disable-background-networking", "--use-mock-keychain",
			`--user-data-dir=${join(tmp, `profile-${profile++}`)}`,
			`--blink-settings=preferredColorScheme=${os === "dark" ? 0 : 1}`,
			"--virtual-time-budget=5000", "--dump-dom", origin + path,
		],
		{ timeout: 45_000, maxBuffer: 1 << 24 },
	);
	const text = stdout.match(/<pre id="out">([\s\S]*?)<\/pre>/)?.[1];
	if (!text) throw new Error(`page wrote no result:\n${stdout.slice(0, 2000)}`);
	return JSON.parse(text);
}

const DARK = { theme: "dark", scheme: "dark", color: "rgb(4, 5, 6)", meta: "#000000" };
const LIGHT = { theme: "light", scheme: "light", color: "rgb(1, 2, 3)", meta: "#ffffff" };

describe.skipIf(!chrome)("real Chrome", () => {
	it("stored theme is on <html> before <body> exists, and CSS uses it", async () => {
		const page = html({}, { before: `localStorage.setItem("dawn-theme","light")` });
		expect(await load("/stored", page)).toEqual({ early: { theme: "light", body: false }, ...LIGHT });
	}, 60_000);

	it.each([
		["dark", DARK],
		["light", LIGHT],
	] as const)("followSystem reads the real OS preference (%s); JS API agrees", async (os, expected) => {
		const opts: ThemeOptions = { followSystem: true, defaultTheme: os === "dark" ? "light" : "dark" };
		const after = `out({ ...state(), api: T.resolveInitialTheme(${JSON.stringify(opts)}) });`;
		expect(await load(`/os-${os}`, html(opts, { after }), os)).toEqual({
			early: { theme: os, body: false },
			...expected,
			api: os,
		});
	}, 60_000);

	it("toggle, then a new page load paints the toggled theme", async () => {
		pages.set("/reload", html({}));
		const after = `
			const first = T.readTheme();
			T.applyTheme(T.nextTheme(first));
			const f = document.createElement("iframe");
			f.onload = () => out({ first, now: state(), reloaded: f.contentWindow.early });
			f.src = "/reload";
			document.body.append(f);`;
		expect(await load("/toggle", html({}, { after }))).toEqual({
			first: "dark",
			now: { early: { theme: "dark", body: false }, ...LIGHT },
			reloaded: { theme: "light", body: false },
		});
	}, 60_000);

	/** Run the page in a sandboxed iframe, where Chrome really blocks localStorage. */
	const blocked = (path: string) => {
		pages.set(
			path,
			`<!doctype html><html><head><script>${themeInitScript({ defaultTheme: "light" })}</script></head><body><script>
			let storage = "open"; try { localStorage } catch (e) { storage = e.name }
			parent.postMessage({ storage, theme: document.documentElement.getAttribute("data-theme") }, "*");
			</script></body></html>`,
		);
		return html({}, {
			after: `addEventListener("message", (e) => out(e.data));
			const f = document.createElement("iframe");
			f.sandbox = "allow-scripts"; f.src = "${path}"; document.body.append(f);`,
		});
	};

	it("blocked storage: the sandbox setup really blocks localStorage", async () => {
		expect((await load("/blocked", blocked("/blocked-frame"))).storage).toBe("SecurityError");
	}, 60_000);

	// BUG (same as edge-cases "blocked localStorage still paints the default
	// theme"), here confirmed in a real browser: no theme attribute at all.
	it.fails("blocked storage: head script still paints the default theme", async () => {
		expect((await load("/blocked2", blocked("/blocked-frame2"))).theme).toBe("light");
	}, 60_000);
});
