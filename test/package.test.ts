// The seam consumers touch: the built, packed package, not src/.
// Everything is built into a temp dir, so a stale or missing dist/ cannot
// hide a break and the repo's own dist/ is never written.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as src from "../src/index.js";

const repo = fileURLToPath(new URL("..", import.meta.url));
const tsc = join(repo, "node_modules/typescript/bin/tsc");
const readme = readFileSync(join(repo, "README.md"), "utf8");

let app: string; // fake consumer app
let pkg: string; // the package installed in it

const node = (args: string[], cwd = app) =>
	execFileSync(process.execPath, args, { cwd, encoding: "utf8", stdio: "pipe" });

/** Compiler output for one consumer file; "" when it type-checks. */
function typecheck(name: string, code: string, resolution: "bundler" | "nodenext"): string {
	writeFileSync(join(app, name), code);
	const module = resolution === "bundler" ? "esnext" : "nodenext";
	try {
		return node([
			tsc, "--noEmit", "--strict", "--target", "es2022", "--lib", "es2022,dom",
			"--module", module, "--moduleResolution", resolution, name,
		]);
	} catch (e) {
		return (e as { stdout: string }).stdout || String(e);
	}
}

beforeAll(() => {
	app = mkdtempSync(join(tmpdir(), "dawn-theme-pkg-"));
	pkg = join(app, "node_modules/@dawn-studio/theme");
	mkdirSync(pkg, { recursive: true });
	writeFileSync(join(app, "package.json"), '{"type":"module"}');
	for (const f of ["package.json", "README.md", "LICENSE", "src"])
		cpSync(join(repo, f), join(pkg, f), { recursive: true });
	node([tsc, "-p", join(repo, "tsconfig.json"), "--outDir", join(pkg, "dist")], repo);
}, 60_000);

afterAll(() => {
	if (app) rmSync(app, { recursive: true, force: true });
});

describe("built package", () => {
	it("imports by name in plain Node (SSR) with the same exports as src", () => {
		const out = node([
			"--input-type=module",
			"-e",
			`import * as m from "@dawn-studio/theme";
			m.applyTheme("light");
			console.log(JSON.stringify({ keys: Object.keys(m).sort(), read: m.readTheme(), first: m.resolveInitialTheme({ followSystem: true }), script: m.themeInitScript() }));`,
		]);
		expect(JSON.parse(out)).toEqual({
			keys: Object.keys(src).sort(),
			read: "dark",
			first: "dark",
			script: src.themeInitScript(),
		});
	});

	it.each(["bundler", "nodenext"] as const)("ships working types (%s resolution)", (resolution) => {
		const good = `import { applyTheme, readTheme, type Theme, type ThemeOptions, type ThemeStorage, type SystemThemeMap, type SystemThemeQueries } from "@dawn-studio/theme";
const storage: ThemeStorage = sessionStorage;
const systemMap: SystemThemeMap = { dark: "oled" };
const followSystem: SystemThemeQueries = { darkQuery: "(x)" };
const o: ThemeOptions = { storage, systemMap, followSystem };
const t: Theme = readTheme(o);
applyTheme(t, o);
`;
		expect(typecheck("good.ts", good, resolution)).toBe("");
		// A package whose types resolve to `any` would accept this too.
		const bad = `import { applyTheme } from "@dawn-studio/theme";\napplyTheme("dark", { storageKey: 1 });\n`;
		expect(typecheck("bad.ts", bad, resolution)).toContain("TS2322");
	}, 60_000);

	it("every entry path in package.json exists after a build", () => {
		const { main, types, exports } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
		const paths: string[] = [main, types, ...Object.values<string>(exports["."])];
		expect(paths.length).toBeGreaterThanOrEqual(4);
		expect(paths.filter((p) => !existsSync(join(pkg, p)))).toEqual([]);
	});

	it("tarball holds dist, README, LICENSE and nothing else", () => {
		const out = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
			cwd: pkg,
			encoding: "utf8",
			stdio: "pipe",
		});
		const parsed = JSON.parse(out);
		// npm <= 11 prints an array, newer npm an object keyed by package name.
		const [info] = (Array.isArray(parsed) ? parsed : Object.values(parsed)) as { files: { path: string }[] }[];
		expect(info!.files.map((f) => f.path).sort()).toEqual([
			"LICENSE",
			"README.md",
			"dist/index.d.ts",
			"dist/index.d.ts.map",
			"dist/index.js",
			"dist/index.js.map",
			"package.json",
		]);
	}, 60_000);
});

describe("README matches the code", () => {
	/** Table rows of one "## heading" section, as raw first/third cells. */
	const rows = (heading: string) =>
		readme
			.split(`\n## ${heading}\n`)[1]!
			.split("\n## ")[0]!
			.split("\n")
			.filter((l) => l.startsWith("| `"))
			.map((l) => l.split(/(?<!\\)\|/).map((c) => c.trim()));

	it("API table lists exactly the exported names", () => {
		const listed = rows("API").flatMap((r) => [...r[1]!.matchAll(/`(\w+)/g)].map((m) => m[1]!));
		expect(listed.sort()).toEqual(Object.keys(src).sort());
	});

	it("Options table lists every option with its real string default", () => {
		const table = new Map(rows("Options").map((r) => [r[1]!.replaceAll("`", ""), r[3]!]));
		const defaults = src.DEFAULT_THEME_OPTIONS;
		expect([...table.keys()].sort()).toEqual([...Object.keys(defaults), "onChange"].sort());
		for (const key of ["storageKey", "attribute", "defaultTheme"] as const)
			expect(table.get(key)).toContain(`\`"${defaults[key]}"\``);
		for (const key of ["themeColorSelector", "faviconSelector"] as const)
			expect(table.get(key)).toBe(`\`'${defaults[key]}'\``);
	});

	it("the every-option example type-checks against the built package", () => {
		const block = readme.split("Example with everything set:")[1]!.match(/```ts\n([\s\S]*?)```/)![1]!;
		const code = `import { applyTheme } from "@dawn-studio/theme";\ndeclare function track(e: string, t: string): void;\n${block}`;
		expect(typecheck("readme.ts", code, "bundler")).toBe("");
	}, 60_000);
});
