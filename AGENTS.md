# Huddle — AI Agent & Engineering Guardrails

## 1. Project Identity & Budget Constraint
- **Product:** Huddle — a mobile-first (390px) Progressive Web App (PWA) for students and friend/project groups to manage personal planners (`My Planner`) alongside centralized shared schedules (`Hub Planner`).
- **Strict Budget:** ₱0 / No-credit-card architecture (Philippines region). Never introduce paid APIs, paid SaaS tiers, or store-paid dependencies.
- **Tech Stack:** React + Vite + Plain CSS + `vite-plugin-pwa`, PostgreSQL (Supabase Free `ap-southeast-1` or Neon Free `aws-ap-southeast-1`), `chrono-node` (offline browser parsing), server-side Edge/Serverless Proxy (Google AI Studio Gemini Flash / Groq fallback), and Cloudflare Pages hosting.

## 2. Mobile & Android Ergonomics (Non-Negotiable)
- **Touch Targets:** Minimum `48dp × 48dp` (`44px+`) in the lower thumb zone.
- **Navigation:** Maximum 4 labeled bottom tabs: `Today`, `My Planner`, `Hub`, and `+ Add`.
- **Android System:** Hook all bottom sheets, Quick Add drawers, and modals into browser history (`popstate`) so the Android Back gesture closes overlays cleanly. Apply `env(safe-area-inset-*)` padding.
- **Performance:** Keep CSS animations strictly between `150ms–250ms` using `transform` and `opacity` only. Avoid heavy backdrop-blur or shadow overdraw.
- **Reversibility:** Pair every status update, move, delete, or setting change with a 5-second **Undo** toast. Separate destructive actions from primary buttons.

## 3. Mandatory 5 UI States & Accessibility
- Every primary view (`Today`, `My Planner`, `Hub`, `Settings`) must explicitly implement:
  1. **Empty:** Encouraging, zero-shame starter prompt.
  2. **Loading:** Lightweight skeleton placeholders.
  3. **Offline:** Cached schedule view + local save queue (`localStorage`/`idb`).
  4. **Error:** Plain-language recovery message with retry.
  5. **Success:** Confirmation + 5-second Undo toast.
- **Contrast & Cues:** Enforce WCAG 4.5:1 text contrast, 16px scalable base font, and multi-cue status badges (icon + text label + color—never color alone).

## 4. Behavioral & Cognitive UX Rules
- **Jakob's Law Capture:** Quick Add requires **title only** in a chat-like single input bar with inline dismissible `chrono-node` date chips and automatic draft preservation.
- **Zero-Ceremony Today:** App opens directly to `Today` with one highlighted **Suggested Next Action** card anchored to an Implementation Intention ("If–Then" transition cue) and a 10–20m starter step.
- **Endowed Progress:** Breaking a task into subtasks automatically creates and pre-checks Step 1 (`"Plan captured"`).
- **Anti-Shame Controls:** Never render red `"OVERDUE"` badges or broken-streak counters. Support 1-tap `Done`, `Move`, `Not doing this anymore`, and `Maybe / Confirmed` certainty toggles.
- **Spaces & Smart Defaults:** Group `My Place` and `Shared Spaces` under Settings with low-friction defaults pre-loaded (`Busy Only` sharing, `Level 1 Soft` reminder roughness, 25m starter blocks).

## 5. Branching, Commit & Release Convention (Permanent)
- **Permanent branches:** `main` (production-ready code only, auto-deployed to Cloudflare Pages; **never commit directly to `main`**) and `develop` (integration branch for completed vertical slices and pre-release Integration QA).
- **Conventional Branching:** `<type>/<kebab-name>` — `feature/`, `fix/`, `hotfix/`, `refactor/`, `docs/`, `chore/`, `release/`.
- **Branch reuse:** Reuse phase/track branches (e.g., `feature/phase-3-ai-parser`, `fix/bug-fixes`) with GitHub **Create a merge commit** (not squash) and sync from `develop` before adding new work. Keep merged branches intact (do not delete them after merging).
- **Conventional Commits:** Every commit must specify what changed using `<type>(<scope>): <summary>` (e.g., `feat(ai): add Paste-to-JSON review preview`, `fix(hub): prevent duplicate event render`).
- **Releases:** Once `develop` passes Integration QA, open a Release Pull Request (`develop` → `main`) to ship to production.