---
name: mutation-check
description: Prove that dawn-theme's tests fail when a feature breaks. Use in a coverage gap pass, after adding or changing a test, or before calling a seam "covered" in .planning/audits/.
---

1. `npm install --no-package-lock` if `node_modules` is missing.
2. `python3 tools/mutation-check.py`, or add a name to run a few: `python3 tools/mutation-check.py "head script"`.
   It works on a temp copy and never edits the repo.
3. Read each line:
   - `KILLED`: a test noticed. The suites named are the evidence for the audit's seam table.
   - `SURVIVED`: a real gap. Add a test, or if the break changes no behaviour, remove the entry and say why.
   - `STALE`: the source text moved. Update the entry in `MUTATIONS`.
4. New feature or new seam: add an entry to `MUTATIONS` with the test.

A suite can go red because the break does not compile. Check that before using a new entry as evidence.
Without Chrome the browser suite is skipped, so it catches nothing.
