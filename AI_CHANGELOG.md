# Huddle — AI & Architecture Changelog

Track all schema migrations, prompt updates, RLS policy changes, and AI-assisted code modifications here to prevent cross-session drift.

## [0.1.0] — 2026-11-28 (Phase 1C: Production Deployment Readiness)
- **PWA Icons & Manifest (`WBS 1.1.2`):** Generated solid `#2e6f40` opaque 24-bit RGB PNG icons (`public/pwa-192x192.png`, `public/pwa-512x512.png`, and `public/apple-touch-icon.png` at `180×180` with zero transparency for iOS Safari). Updated `vite.config.js` (`display: "standalone"`, `start_url: "/"`, `theme_color: "#2e6f40"`, `background_color: "#f6f7f4"`) and wired `/apple-touch-icon.png` + `viewport-fit=cover` in `index.html`.
- **Runtime Maintenance & Banner (`WBS 1.1.4`):** Wired `maintenance_mode`, `announcement_banner`, and `app_version` from `app_config` on initial load in `src/App.jsx` (zero background polling), adding a calm maintenance screen with manual re-check, a subtle dismissible top announcement banner (`48px` dismiss target), and `Huddle v{app_version}` in the Settings and app footers.
- **Cloudflare Pages SPA Routing & Git Safety (`WBS 1.1.4`):** Added `public/_redirects` (`/* /index.html 200`) for Cloudflare Pages deep-link refreshes and explicitly ignored `.env`, `.env.local`, `.env*.local`, `node_modules`, and `dist` in `.gitignore`.

## [0.1.0-beta] — 2026-11-28 (Phase 1B: Auth, My Planner, Recurring Commitments, Subtasks & My Place)
- **Auth & Cloud Sync (`WBS 1.1.2–1.1.3`):** Added `src/components/AuthSheet.jsx` and expanded `src/services/neonClient.js` for Neon Better Auth email/password sign-up, sign-in, and sign-out with a zero-friction `"Continue offline / local preview"` fallback. Wired event-driven sync (mount, window focus, reconnect — zero background polling) and local queue replay across `profiles`, `tasks`, `task_subtasks`, and `recurring_commitments`.
- **My Planner (`WBS 1.3.2–1.3.3`):** Built `src/screens/MyPlannerScreen.jsx` with `"Tasks by Course"` (grouped by `course_or_subject`, defaulting to `"General"`) and `"Weekly Schedule"` (`recurring_commitments` CRUD + active toggle). Surfaced today's active recurring commitments on `TodayScreen.jsx`.
- **Task Breakdown & Endowed Progress (`WBS 1.3.3`):** Added `src/components/TaskDetailSheet.jsx` (`popstate`-hooked) that automatically creates and pre-checks Step 1 (`"Plan captured"`) on first subtask breakdown and renders compact `"X of Y steps done"` progress meters.
- **"My Place" Two-Layer Settings (`WBS 1.1.3`):** Added `src/screens/SettingsScreen.jsx` (top-bar gear icon + Android Back `popstate`) featuring the live `~120px` Space Plate preview, 1-tap Vibe Plate presets (`Chill`, `Exam Grind`, `Night Owl`), Cozy/Compact layout density, Roughness Level `0–3` dial, Auto-Busy Class Sync toggle, Layer 2 accordions (`Schedule Guardrails`, `Quiet Hours`, `Shared Spaces`, `Account`), `Huddle v0.1.0` footer from `app_config`, and instant auto-save with 5-second Undo toasts.

## [0.1.0-alpha] — 2026-11-28 (Phase 1A: PWA Shell, Quick Add & Zero-Ceremony Today)
- **PWA & Tokens (`WBS 1.1.1–1.1.2`):** Configured `vite-plugin-pwa` (`#2e6f40`, standalone manifest) and WCAG 4.5:1 CSS variable themes (`sage`, `slate`, `sand`, `night`) with `48px` touch targets and `150ms–250ms` `transform`/`opacity` motion.
- **Quick Add & Today (`WBS 1.2.1–1.2.3`, `1.3.1`, `1.3.4`):** Built `parseQuickAdd.js` (`chrono-node`), `QuickAddSheet.jsx` (draft autosave + dismissible date chip + `popstate` Back handling), `UndoToast.jsx` (5s Undo), `MoveSheet.jsx`, and `TodayScreen.jsx` (daily capacity bar, Suggested Next Action with Implementation Intention + 15m starter, anti-shame 1-tap actions, and all 5 UI states).

## [0.1.0] — 2026-11-28 (Phase 1 Kickoff)
- **Brand:** Named the app **Huddle** (`My Planner` + centralized `Hub Planner`).
- **Governance:** Materialized `AGENTS.md`, `SECURITY.md`, `PROMPTS.md`, and `AI_CHANGELOG.md`.
- **Phase 1 Scope:** Initiated WBS `1.1` (Mobile Shell, PWA config, Auth & `My Place` settings), `1.2` (Single-box Quick Add, `chrono-node`, draft autosave), and `1.3` (`Today` view, recurring commitments, task breakdown, anti-shame status controls).
