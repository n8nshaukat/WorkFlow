# WORKFLOW - LIVING PROJECT STATE
**Version:** 0.11
**Last Updated:** 2026-12-13
**Auto-Update:** Every session close

---

## Session Start Protocol

**Read this file first.** Then, only if you need deeper context:
- `docs/PROJECT_SPEC.md` §3 (MVP scope) — the mockup covers it, plus more (see "Scope Grown Beyond Spec" below).
- `docs/LESSONS_LEARNED.md` — skim headers, don't read in full. LL-013/LL-014/LL-015 (CSS-positioning bugs: hit-area/z-index conflicts, a stale hardcoded pixel value, `position:sticky` failing again after already being "fixed" once) before touching drag hit-areas, anything computing pixel offsets from `--label-w`, or anything relying on `position:sticky`. LL-007–LL-009 and LL-011 before touching drag/CSS-positioning code generally or restructuring a function with an early exit. LL-010/LL-012 before hand-editing `app.js`/`style.css` together. LL-016 (check `df -h` before assuming an `ENOSPC`/odd file-read failure is a tool bug) before troubleshooting any local CLI (Netlify, npm, git) that fails strangely inside this Drive-synced folder.

**The interactive mockup is the current source of truth for UX decisions**, not this doc's prose:
**https://claude.ai/artifact/VG8GFdUXphmBCDqUa9sSgv** — currently **v46**, matches the in-app build tag (sidebar, bottom-left). **A source snapshot lives in this repo at `mockup/`** (same 5 files as the live artifact) — edits are made there first, then published to the artifact.

**Not fully browser-tested end-to-end.** No browser tool was available this session — every change was verified by reading code (`node --check` for syntax) and by fixing the specific bugs the user found via screenshots. Several real bugs were only caught this way (LL-013/14/15) and needed more than one round each to actually fix. Treat anything below as "should work, unconfirmed" until the user has actually clicked through it.

**Known unresolved (platform-level, not a code bug):** the "sample" (AI-interpret) capability is stuck `not_granted` in the user's browser for this artifact — affects the AI-interpret fallback for unstructured pasted text and non-deterministic PDF imports. Deterministic WBS-table parsing, Excel/CSV, and the deterministic resource-file pattern all work without it. Worth asking the user to retry (different browser/incognito) before assuming it's still stuck.

**Immediate next actions, in order:**
1. **Clear space on the H: drive (Google Drive sync mount) — it's completely full (0 bytes free as of 2026-10-12), see LL-016.** Blocks the Netlify CLI and likely any other local build/deploy tooling until resolved; nothing in "External Stakeholder Review Hosting" below can proceed until this is cleared.
2. **User verifies v46 in an actual browser** — specifically: the Transfers/POB freeze (scroll down with both shown, they should now stay pinned — rebuilt without `position:sticky`, see LL-015), the reorder-vs-group drag split, and the Dashboard tab's numbers against a real schedule.
3. If the user's real schedule PDF's full extracted text becomes available: it's a **Gantt/timeline-view export** (not the WBS/Duration/Start/Finish table format the deterministic parser handles) — build a dedicated parser for it. Deferred until then per LL-006's discipline (don't guess a format from a preview).
4. **Resolve the open distribution/architecture decision** (below) before starting any real Supabase/Netlify/Electron work — a rough Electron size/cost estimate was given this session (see that section) but nothing decided yet.
5. Share the mockup with coworkers via **email invite** (resolved as the right approach, not yet actually done — see "Sharing with Coworkers" below).
6. Once drive space is free: set up the new, separate Netlify account and deploy `mockup/` as the external-stakeholder review copy — see "External Stakeholder Review — Hosting & Access" below.
7. Decide whether "↺ Load demo data" (sidebar) survives to real launch, or comes out once the app is live.
8. Fold "Scope Grown Beyond Spec" (below) into `PROJECT_SPEC.md` once the mockup phase feels done.

---

## STANDALONE PORT - IN PROGRESS (2026-12-11, handoff from samoverse-site session)

Direction (agreed with user): replace the Claude artifact with a **standalone, public, static app** on its own free **Cloudflare Pages** project (+ a Worker later for the chat assistant). Separate from samoverse `site/` and `lab-site/`; no Cloudflare Access; nothing private in it. Handoff source: `c:\dev\samoverse-site\docs\WORKFLOW_APP_HANDOFF.md`. **Supersedes the Netlify/Supabase and Electron parts below** (update PROJECT_SPEC §4 + CLAUDE.md once user confirms Cloudflare).
- **Decided:** plans private per user (localStorage + JSON export/import, nothing stored server-side). Build = static port of `mockup/` (option A), not a React rebuild.
- **Planned later:** chat/feedback assistant via a stateless Cloudflare Worker (holds API key; Turnstile + per-IP rate limit + daily spend cap; no logging; UI must disclose chat/project text goes to the AI provider). Feedback capture opt-in only. Then an Opus security review.
- **Done:** `app/` = copy of `mockup/` (v46) with `db` -> localStorage shim (`lsDoc`, app.js) and `downloads` -> Blob download; added doctype/charset/viewport to index.html (garbled symbols); themed file-input buttons; `plausibleResourceName` guard in import.js. `sample` (AI-interpret) is a null stub until the Worker exists. `mockup/` untouched. **All uncommitted.**
- **Verified so far:** user ran it via `python -m http.server 8765` in `app/`; renders. Not yet confirmed: persistence across refresh, JSON export/import round-trip, artifact-backup import.
- **Open:** (1) Excel import said "could not find Name and Start Date column" on user's real file - need its header row + 2-3 rows (LL-006: don't guess). (2) The "resource list" file was a POB-by-effective-date table, not a roster - decide whether to build a POB-by-date import. (3) Confirm Cloudflare account setup (user does it; never ask for tokens in chat). (4) A local http.server on :8765 may still be running. (5) H: drive now has ~12G free (LL-016 resolved).
- **Import redesign — WIRED INTO `app/` 2026-12-12 (code + jsdom tests only; NOT yet clicked through in a real browser):** `app/mapper.js` is the single engine (header-row finder, header+value column mapping, source classifier, readiness, working-vs-calendar durations, MS Project/P6 link syntax); `app/import-map.js` = Excel/CSV flow + mapping panel; `import.js` commit now writes dependencies (plain FS between imported leaves; group/skipped/cyclic targets dropped + counted), milestones, % -> status, groups from outline level (one level only), and the resource-file reader rejects tracking tables instead of reading them as a roster. Old `buildStagedFromExcelRows`/`findCol` path is dead code (left in import.js). `design/` = mockup + 12 invented fixtures + tests (`test-mapper.js`, `e2e-importer.cjs`, `e2e-xlsx.cjs` need jsdom/xlsx via NODE_PATH). Rules: Gantt = task name + any 2 of {Start, Finish, Duration}; 1 date -> flagged 1-day bars; Duration+Preds+project start -> sequenced; nothing -> optional "unscheduled" placeholder import. Mapping is remembered per header layout (localStorage `workflow_map:`).
- **Decision B (2026-12-12): constraints are generic "tracking lanes"** (name, unit, limit that may vary over time), soft warnings only, never blocks. Offshore = first preset (the built-in POB + Transfers + shifts + phases ARE it; no preset button). No theme picker until a 2nd project type exists.
- **Tracking lanes - BUILT 2026-12-13** (jsdom-tested): global `LANES` (`{id,name,unit,limit,steps:[{from,limit}],hidden}`), per-day values in `proj.series[laneId]={dayNum:value}`; saved in config/main + project docs, undo snapshots, JSON export/import. Shown as frozen Gantt rows, Resources rows, the warning banner and a 'Tracking lanes' card (rename/unit/limit/show/delete, **manual entry**: date range + value, limit-change-from-date, + New lane). Tracking files import via the mapping panel (`applyLanePoints`). Built-in POB lane unchanged (fixed `POB_CAP`). Lane data extends the timeline range.
- **Excel export - BUILT 2026-12-13:** formatted .xlsx (Instructions / Tasks / Resources / Tracking lanes / Transfers); uses the `xlsx-js-style` CDN build (replaced SheetJS 0.18.5; same `XLSX` global). Milestones export Duration 0 so they round-trip. Active tab restyled as a filled tab.
- **DEPLOYED 2026-12-13:** Cloudflare Pages project `workflow-app` (account samo5erse@gmail.com) at https://workflow-app-ov3.pages.dev. Redeploy: `npx wrangler pages deploy app --project-name workflow-app --branch main` (`--force` was only needed to create the project; wrangler 4.170 otherwise delegates Pages to Workers). Demo data is an invented sample (real names removed before going public); `app/_headers` sets nosniff / no-frame / no-referrer. **Rule: no real project data in `app/`.** Still loads xlsx-js-style, pdf.js and Google Fonts from CDNs. Git: local commits 332088d, c11d014, 1a54dc5, b01ae84, 33241a4, 805b236 NOT pushed - user pushes.
- **Tests (design/, need jsdom + xlsx-js-style via NODE_PATH):** e2e-importer, e2e-xlsx, e2e-lanes, e2e-manual, e2e-export (round trip in 3 timezones), e2e-demo, test-mapper. All pass; none replace a real-browser check.
- **Known limits:** link type/lag simplified to plain finish-to-start; links to/from WBS groups dropped; tracking-lane limit steps are not editable except via "change limit from date"; built-in POB limit is one fixed number; working-day calendar Mon-Fri, no holidays; `.xls`, PDF and paste import paths not re-tested after the importer rewrite; "sample" AI-interpret is a null stub until the Worker exists.
- **NEXT STEPS (in order):**
  0. **Old Claude artifact still exists, unchanged** (claude.ai/artifact/VG8GFdUXphmBCDqUa9sSgv, v46, still holds the original demo data). It is NOT the new site; the new app is only at https://workflow-app-ov3.pages.dev. Decide: leave it, or retire it / add a 'moved to ...' notice once the new site is trusted. Do not touch the samocapture link or any samoverse page linking to either until Ali says so.
  1. **User click-through on the NEW site** (a Playwright/Edge smoke test now exists, but PDF import and the user's own files still need a human) (use the workflow-app-ov3.pages.dev address, not the artifact tab) (https://workflow-app-ov3.pages.dev): Import (own Excel/CSV), Export .xlsx opened in real Excel, a tracking lane, Load demo data, refresh-persistence, JSON export/import round trip, import of the old artifact's JSON backup, light/dark active-tab look.
  2. **User supplies the header row + 2-3 anonymised rows of the Excel file that failed** (LL-006: don't guess) to confirm the engine handles it.
  3. **User pushes git** (`git pull --no-rebase`, then `git push`).
  4. Fix whatever step 1 turns up (layout/styling was never seen in a real browser).
  5. ~~Blank Excel template~~ DONE and deployed 2026-12-13 (805b236): Export dialog + Import dialog link -> `workflow-template.xlsx` (Instructions / Tasks / Resources / Tracking lanes / Example tabs; Example is ignored by Import; test `design/e2e-template.cjs`).
  6. Smarter links to/from WBS groups (remap to children instead of dropping).
  7. ~~Self-host CDN deps~~ BUILT (not yet deployed): `app/vendor/` holds xlsx-js-style 1.2.0, pdf.js 6.3.289 (min + worker) and latin woff2 fonts (Big Shoulders Display 600/700, IBM Plex Sans 400/500/600, IBM Plex Mono 400/500) + `fonts/fonts.css` + `LICENSES.txt`; index.html and import.js point at them, no external requests remain. NOT browser-verified (pdf.js loading and font rendering). **CSP ADDED 2026-12-13 in `app/_headers`** (default-src 'self'; script/style 'self' 'unsafe-inline' because of inline handlers; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'). Verified in REAL Edge (Playwright, `design/e2e-browser.py`): no CSP violations, fonts load, active tab filled, xlsx export + template download + import of the export all work. Not yet exercised under CSP: PDF import (pdf.js wasm/font data files are not vendored - only affects JPEG2000/non-embedded-font PDFs). **When the chat Worker is added, add its origin to connect-src.** To upgrade a lib: re-copy from npm and update LICENSES.txt.
  8. Chat/feedback assistant: stateless Cloudflare Worker (API key held there, Turnstile, per-IP rate limit, daily spend cap, no message logging, UI discloses text goes to the AI provider, feedback capture opt-in).
  9. Opus security review of the public app + Worker (handoff phase 3).
  10. Housekeeping: supersede the stale Netlify/Supabase/Electron/stakeholder-hosting sections below, update `PROJECT_SPEC.md` s4 and `CLAUDE.md` from Netlify to Cloudflare, confirm `mockup/` matches v46 (its README says v35), optional: delete dead `buildStagedFromExcelRows`/`findCol` in import.js.
- Rules from handoff: free first; one step at a time; don't touch the samocapture link; user runs git (`git pull --no-rebase` before push).

---

## What The Mockup Does Today

Multi-file Artifact (`index.html`, `style.css`, `data.js`, `app.js`, `import.js`), **0% of the real app built** (no Vite/React/Supabase/Electron work started) — this is a high-fidelity, clickable spec, not throwaway.

- **Gantt tab** — phase-grouped tasks/milestones/WBS groups; drag to reschedule, drag edge to resize, drag either end's knob (bottom corners of the bar) to link a dependency; a Start/End/Days anchor-pin system in the task drawer; optional inline columns (Start/End/Days/%/Status/WBS/Source-duration), both the Task/Phase column AND each inline column independently resizable via drag handles in the header; undo/redo (Ctrl+Z/Y or toolbar buttons); a searchable predecessor typeahead; a Personnel Transfers lane and a toggleable POB lane, each independently shown/hidden via a toolbar chip and **genuinely frozen above the scroll area** when shown (not CSS-sticky — see LL-015); Day/Week/Month zoom; phase colors are clickable/resettable and now show through on every task bar as a translucent wash (not just the swatch); collapse/expand uses an explicit +/− glyph.
- **Resources tab** — full roster, shift patterns, per-resource utilization heatmap, POB cap.
- **Network tab** — auto-generated critical-path (CPM) diagram — the actual computation dependency-arrows/Dashboard's "on critical path" KPI both reuse (`computeCPM`: forward/backward pass, `float = LateStart − EarlyStart`, zero float = critical; based purely on dependencies+durations, independent of a task's Status field).
- **Dashboard tab** (new this session, v45/v46) — live summary computed from the current project (no separate data model): % complete, finish date, on-critical-path count, upcoming milestones, phase timeline (shows real overlap), phase progress with real hold/critical task names on hover, POB trend with a heli/boat transfer-marker toggle, per-resource utilization heat-strip over time, flagged/at-risk list.
- **Guide tab** — in-app onboarding flow.
- **Projects** — full lifecycle (create/rename/status/delete).
- **Persistence** — the artifact's own bundled `db` capability (shared JSON doc store, no external backend, last-writer-wins, no live sync). See "Sharing with Coworkers" below for what this does/doesn't cover.
- **Import** — WorkFlow JSON backup; Excel/CSV; a from-scratch deterministic parser for MS Project/Primavera-style WBS-table PDFs (rebuilds the source's own group/summary structure); resource name-matching from a Resource column, a resource sheet, or a separate resource file (Excel/CSV/PDF); falls back to AI-interpret for unstructured text (blocked — see "Known unresolved" above).
- **Export/Print** — `.json` round-trip, `.csv`, browser print.
- **WBS grouping** — see dedicated section below.
- **Grouping/reordering (redesigned this session)** — dragging a task's grip onto another task/milestone is now *always* a reorder (top half of target = before, bottom half = after); dragging onto a group or phase header still groups/moves. Creating a new group from two loose tasks goes through the ⇥ indent button or checkbox multi-select + "New group", not drag — removes an earlier fragile pixel-zone split that made "does this group or reorder" unpredictable.
- **Theme toggle** — Light/Dark/System, visible text label + accent styling (was a near-invisible icon), remembered per-device.
- **Milestone toggle** — the edit drawer (not just task creation) can convert a task to/from a milestone.
- **Clear all data** — sidebar button, same 3-second arm-to-confirm pattern as demo-load/task-delete.
- **Demo data** — anonymized (see below); toggled in via "↺ Load demo data".

**Critical rule reversed 2026-09-22:** direct-manipulation editing (drag to resize/reschedule/link) is the intended interaction model, not click-to-edit-only. Every drag writes a dated history entry. See LL-003.

---

## WBS Grouping Model

A group is a task row (`group:true`, one level of nesting, `.parent` always null on the group itself); a leaf points at its group via `.parent`. Dates are never stored on a group, always computed live from its children (`rollupOf`). Dependencies are leaf-only. Phase headers are also a valid grouping/reparent target, same as a user-created group.

Three ways to reparent: checkbox multi-select + action bar (+New group / Move to ▾ / Remove from group); one-click **Indent (⇥)** (joins whatever sits immediately above it); **drag-and-drop** via the grip (⠿) onto a group or phase header (task-onto-task now always reorders instead — see "Grouping/reordering redesigned" above). The ✕ button on a grouped task removes it from its group.

The PDF/WBS-table importer rebuilds groups from the source schedule's own outline instead of discarding it.

Defaults: single-level nesting only; dependencies never attach to a summary task; collapse state is a plain task-object field (persists via normal autosave).

---

## Known Real, Not-Yet-Built Gaps

- **Whether "Load demo data" survives to real launch** — convenience for testing now that the app boots blank by default; TBD once live.
- **Predecessor-column import** (e.g. Primavera's `12FS+2d` syntax) — no real document with this column seen yet; deferred per LL-006.
- **Per-project custom phases** — importer's phase-guessing still maps into a fixed 6-item global `PHASES` list (`data.js`). WBS grouping covers some of this need already; worth revisiting whether it's now sufficient before building custom phases too.
- **PDF/WBS-table resource import** — the deterministic parser still doesn't capture a resource column (no real Primavera sample with one seen); works today via the separate optional resource-file upload instead.
- **Bar color: status vs. phase-driven** — previously "settled, don't revisit"; **that was revisited this session** with new input and a translucent phase-color wash was added on top of the status fill (both now show). Update: it's no longer a single either/or.

---

## Sharing the Mockup with Coworkers (resolved, not yet executed)

Near-term goal: internal use, side project, not monetized — each coworker uses their **own separate project**, independently (not co-editing one shared schedule). The `db` capability is shared-by-default with no live sync/transactions, but since each coworker uses a separate project document, that collision risk barely applies.

**Decision: share via the artifact's email-invite option**, not the bare public link (their coworkers are outside the org; email invite avoids a read-only cap the plain link may impose). Not yet actually sent.

**Worth remembering:** a standalone Electron app is the *wrong* direction for a future "collaborative planning — stitch scopes together" feature (each person gets an isolated local copy, zero built-in sharing) — that future feature points toward hosted (Netlify+Supabase) instead.

---

## External Stakeholder Review — Hosting & Access (decided 2026-10-12, not yet built)

> **SUPERSEDED 2026-12-13** by the standalone public Cloudflare Pages app (see STANDALONE PORT above). Kept for history; do not act on it without re-deciding.

Second audience, distinct from "Sharing with Coworkers" above: external project stakeholders (contractors/reps across 2-3 companies, NDA-authorized) reviewing the **real** schedule, view/comment only — not internal coworkers test-driving the app with demo data.

**Decided:** deploy `mockup/` to Netlify under a **new, separate account** — independent of SAL Operations' Netlify, the company Google Workspace, and any future production deployment (different codebase). Rationale: still the user's own side project, not company-adopted; keeping it separate avoids IT sign-off and keeps ownership unambiguous. Netlify free-tier limits pool per *account*, not per site, so this must be a real separate account to get its own allotment. Google Drive ruled out (doesn't execute HTML/JS — would just force-download or show source). Google Apps Script Web App considered and declined (reintroduces a pattern WorkFlow's spec already moved away from, plus likely CSP conflicts with the app's CDN scripts). Page content can be fully SAL Consulting-branded; the hosting domain/chrome cannot be (a claude.ai link always shows as claude.ai) — a real custom domain needs this actual separate deployment.

**Still open:** site access mechanism (shared password vs. per-person login — password suggested as the simpler default); whether the review copy is read-only or keeps full interactivity (moot either way for persistence — a static Netlify deploy has no `db` capability, so edits won't survive a refresh regardless); and the multi-company NDA structure (multi-party vs. bilateral — bilateral would mean a single shared stakeholder group could over-expose one company's data to another, worth the user confirming). A running access log (who/company/agreement/which artifacts) was proposed, not yet built.

---

## Open Decision: Distribution & Backend Architecture

> **SUPERSEDED 2026-12-13** by the standalone public Cloudflare Pages app (see STANDALONE PORT above). Kept for history; do not act on it without re-deciding.

**Not yet committed — resolve before any real build work starts.**

| | Hosted (original spec: Netlify + Supabase/Postgres) | Standalone (Electron) |
|---|---|---|
| Install | none, share a link | real installer, packaging/signing needed |
| Data | Postgres, multi-device/multi-user sync | SQLite/JSON, single-device unless sync built separately |
| Offline | no | yes |
| Fits coworker-sharing / future collaboration | yes — this is what it's for | actively works against it |
| **Prerequisites (user has none installed today)** | none beyond a browser | Node.js/npm (~30-70MB) at minimum; Rust toolchain if Tauri instead of Electron |
| **Installer/program size** | n/a (web) | Electron: ~60-150MB installer, ~150-350MB installed (bundles full Chromium+Node regardless of app size). Tauri: ~3-10MB installer (uses OS's native webview) but needs Rust instead of Node to build |
| **Est. effort to first working build** | not scoped | rough order-of-magnitude: several dedicated sessions, real uncertainty — packaging/signing/IPC issues need the user to actually run it and report back, which drives cost more than code volume |

Coworker-sharing (resolved above) and the future collaboration feature both lean toward hosted. **Still not explicitly decided with the user.** If standalone is chosen anyway, update `PROJECT_SPEC.md` §4 (documents Supabase as deliberate) first.

---

## Scope Grown Beyond Original Spec

Came from user feedback during mockup iteration, not `PROJECT_SPEC.md`'s original MVP list — fold into the spec once the mockup phase closes: Network/critical-path view, personnel transfer logistics (heli/boat), POB capacity tracking, shift patterns, import/export/print tooling, WBS grouping, Dashboard/Analytics tab.

---

## Completed Work

- **2026-09-20:** Project spun off from SAL Operations. Spec written, repo scaffolded.
- **2026-09-21:** Design discussion — confirmed mockup-first approach.
- **2026-09-22 (×2 sessions):** Mockup built out: full CRUD, direct manipulation, Network/CPM, POB tracking, transfers, shift patterns, Guide tab, bundled-db persistence, import/export/print, project lifecycle, PDF/WBS-table importer, ten rounds of live-tested UX fixes, coworker-sharing and architecture questions substantively discussed. See LL-001–LL-009. Mockup → v29.
- **2026-09-26:** WBS grouping — standalone prototype → approved → built into the real Gantt across three rounds. See LL-010. Mockup → v35.
- **2026-09-28:** Source snapshot checked into repo (`mockup/`). Real PDF-import crash fixed (LL-011). Resource-aware import + theme toggle built. Mockup → v37.
- **2026-09-29 (session 1):** Blank-by-default boot; dark-mode chip contrast fixed (LL-012); PDF-import complaint diagnosed to two root causes (Gantt-view PDF format + stuck AI permission). Mockup → v39.
- **2026-09-29 (session 2):** Large UX feedback batch across several rounds — undo/redo, clear-all-data, drag-to-reorder (redesigned twice — see below), resize-handle/link-knob conflict (found + fixed twice — LL-013, then moved knobs to bottom corners), Transfers/POB freeze (rebuilt from `position:sticky` to a non-sticky frozen container after sticky failed again — LL-015), theme toggle visibility, milestone toggle in the edit drawer, Task/Phase + per-column resize, phase color click-to-set/reset (+ now washes onto task bars, not just swatches), demo-data anonymization (real field/vendor/personal names → fictional), dependency-arrow display bugs found and fixed (phase-collapse not re-anchoring; a stale hardcoded `280px` — LL-014), Dashboard/Analytics built first as a standalone prototype then integrated as a real 5th tab wired to live data (v45), grouping/reordering redesigned for consistency (drag-onto-task always reorders now). See LL-013–LL-015. Mockup → **v46**. Also scoped (not built) what a standalone Electron/Tauri build would cost in setup, effort, and installer size.
- **2026-10-12 (planning only, no code/mockup changes):** Worked through how to share the mockup with external, multi-company project stakeholders who need to review **real** project data (not the demo) — settled on a separate Netlify account/deploy of `mockup/`, kept independent of both the company Google Workspace and SAL Operations' existing Netlify account; ruled out Google Drive (can't execute HTML/JS) and Apps Script (deliberately, matches an already-made architecture decision); clarified branding is only possible at the content level, not the hosting domain. Flagged a real access-governance question (multi-party vs. bilateral NDAs across the stakeholder companies) for the user to confirm. Found the H: drive completely full, blocking the Netlify CLI (LL-016) — real blocker for next session. See "External Stakeholder Review — Hosting & Access" above.

---

## Next Steps (OLD - pre-standalone; the live list is in STANDALONE PORT above)

1. Clear H: drive space (blocking, see LL-016) — then set up the new Netlify account and deploy `mockup/` for stakeholder review.
2. User verifies v46 in a real browser (see "Immediate next actions" above for the specific things to check).
3. Get the Gantt-view schedule PDF's full extracted text when available; build its dedicated parser.
4. Get an explicit hosted-vs-standalone decision (evidence + the Electron/Tauri sizing still leans hosted for the coworker-sharing use case).
5. Send the coworker email invites.
6. Confirm the multi-company NDA structure (multi-party vs. bilateral) before finalizing the shared stakeholder access group.
7. Once architecture is settled and mockup scope feels sufficient: fold "Scope Grown Beyond Spec" into `PROJECT_SPEC.md`, then start the real build.
