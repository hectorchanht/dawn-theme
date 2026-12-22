#!/usr/bin/env python3
"""Break each feature on purpose and check that a test goes red.

Usage: python3 tools/mutation-check.py [name filter]
Works on a temp copy; the repo is never edited. Exit 1 if a break goes
unnoticed (SURVIVED) or its source text no longer matches (STALE).
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SRC = "src/index.ts"
PKG = "package.json"
DOC = "README.md"

# (name, file, text that occurs exactly once, broken replacement)
MUTATIONS = [
    ("parseTheme allowlist", SRC, "v != null && list.includes(v) ? v : fb", "v != null ? v : fb"),
    ("nextTheme wrap", SRC, "(list.indexOf(t) + 1) % list.length", "Math.min(list.indexOf(t) + 1, list.length - 1)"),
    ("readTheme attribute", SRC, "el?.getAttribute(c.attribute)", 'el?.getAttribute("data-theme")'),
    ("resolveInitialTheme stored", SRC, "if (stored && c.themes.includes(stored)) return stored;", ""),
    ("resolveInitialTheme OS", SRC, "if (sys) return sys;", ""),
    ("systemMap", SRC, "const m = c.systemMap.light;", "const m = null as string | null;"),
    ("applyTheme attribute", SRC, "root.setAttribute(c.attribute, t);", ""),
    ("applyTheme color-scheme", SRC, "(root as HTMLElement).style.colorScheme = colorSchemeFor(t, c);", ""),
    ("applyTheme meta colour", SRC, '?.setAttribute("content", col);', '?.setAttribute("x", col);'),
    ("applyTheme favicon", SRC, '?.setAttribute("href", fav)', '?.setAttribute("x", fav)'),
    ("applyTheme persist", SRC, "storageOf(c).setItem(c.storageKey, t);", ""),
    ("applyTheme onChange", SRC, "c.onChange?.(t);", ""),
    ("custom storage", SRC, "return c.storage ?? window.localStorage", "return window.localStorage"),
    ("custom root", SRC, 'if (typeof r === "function") return r();\n\treturn r ?? document.documentElement;', "return document.documentElement;"),
    ("head script attribute", SRC, "r.setAttribute(${attr},t);`", "`"),
    ("head script color-scheme", SRC, '`r.style.colorScheme=(${colorSchemes}[t]||"light");` +', ""),
    ("head script OS", SRC, "(mm&&mm(${JSON.stringify(darkQuery)}).matches)", "(false)"),
    ("head script inlineRead", SRC, 'c.storage?.inlineRead ?? "localStorage.getItem(k)"', '"localStorage.getItem(k)"'),
    ("head script refuses root", SRC, "if (c.root != null)", "if (false)"),
    ("head script try", SRC, "`}catch(e){}`", "`}finally{}`"),
    ("defaults frozen", SRC, "DEFAULT_THEME_OPTIONS = Object.freeze({", "DEFAULT_THEME_OPTIONS = ({"),
    ("SSR import", SRC, 'export const DARK: Theme = "dark";', 'export const DARK: Theme = "dark";\nwindow.name;'),
    ("exports path", PKG, '"default": "./dist/index.js"', '"default": "./dist/main.js"'),
    ("types path", PKG, '"types": "./dist/index.d.ts"\n    }', '"types": "./dist/x.d.ts"\n    }'),
    ("files list", PKG, '    "dist",\n    "README.md"', '    "README.md"'),
    ("README API row", DOC, "| `nextTheme(t, themesOrOpts?)`", "| `nxtTheme(t, themesOrOpts?)`"),
    ("README option default", DOC, '| `string` | `"dawn-theme"` |', '| `string` | `"theme"` |'),
    ("README example", DOC, "darkNamePattern: /oled|dusk/i", "darkPattern: /oled|dusk/i"),
]


def run_tests(copy: Path) -> list[str]:
    """Names of the suites that failed."""
    report = copy / "report.json"
    report.unlink(missing_ok=True)
    subprocess.run(
        ["node", "node_modules/vitest/vitest.mjs", "run", "--reporter=json", f"--outputFile={report}"],
        cwd=copy, capture_output=True, timeout=300,
    )
    results = json.loads(report.read_text())["testResults"]
    return sorted(Path(r["name"]).name for r in results if r["status"] == "failed")


def main() -> int:
    wanted = sys.argv[1].lower() if len(sys.argv) > 1 else ""
    chosen = [m for m in MUTATIONS if wanted in m[0].lower()]
    if not chosen:
        sys.exit(f"no mutation matches {wanted!r}")
    if not (REPO / "node_modules").exists():
        sys.exit("run `npm install --no-package-lock` first")
    bad = 0
    with tempfile.TemporaryDirectory(prefix="dawn-theme-mut-") as tmp:
        copy = Path(tmp).resolve() / "repo"
        copy.mkdir()
        for name in ("src", "test"):
            shutil.copytree(REPO / name, copy / name)
        for name in (PKG, DOC, "LICENSE", "tsconfig.json"):
            shutil.copy(REPO / name, copy / name)
        os.symlink(REPO / "node_modules", copy / "node_modules")
        if failed := run_tests(copy):
            sys.exit(f"tests already fail without any break: {failed}")
        for name, file, old, new in chosen:
            path = copy / file
            original = path.read_text()
            if original.count(old) != 1:
                print(f"STALE     {name}: source text found {original.count(old)} times", flush=True)
                bad += 1
                continue
            path.write_text(original.replace(old, new))
            failed = run_tests(copy)
            path.write_text(original)
            print(f"{'KILLED  ' if failed else 'SURVIVED'}  {name}: {', '.join(failed) or 'no test noticed'}", flush=True)
            bad += not failed
    print(f"{len(chosen) - bad}/{len(chosen)} breaks caught")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
