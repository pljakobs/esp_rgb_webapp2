## Agent skills

### Issue tracker

Issues and specs are tracked as GitHub issues for this repo. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles use their default label names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` at the repo root and ADRs under `docs/adr/`. See `docs/agents/domain.md`.

### API definition

- Canonical spec: `../esp_rgbww_firmware/openapi.json` (fallback: `~/devel/esp_rgbww_firmware/openapi.json`).
- Prefer WebSocket transport; fall back to HTTP only when WebSocket is unavailable or unsupported.
- Do not hand-edit generated clients/types if codegen is used; align payloads and error shapes with the spec.

### Commands & checks

- Dev: `npm run dev`
- Lint & format: `npm run lint`
- Unit/component tests: `npm test`
- Build: `npm run build`

### Frontend conventions (Vue 3)

- Match the surrounding component style (the codebase is predominantly Options API with `setup()`; `<script setup>` is used in a minority of components — don't introduce a split within a file or directory). Keep API/transport logic in `src/services/` or composables, not templates.
- Gate features on capability probing: only render/enable controls whose schema is present, and re-check on reconnect.
- Handle `loading`, `empty`, and `error` states explicitly on data-driven views.
- Keep `GLOSSARY.md` terms aligned in UI copy, props, and route/store names.
- Icons: use `svgIcon` backed by `icon_sprite.svg`; add missing icons via `./add_icon.js` rather than inline SVGs.
- When adding user-facing strings, update all currently supported locales (and note the fallback locale if a key is missing).

### UI architecture & visual contracts

- Shell anatomy: persistent top header (controller switcher + title), left navigation rail (routes, controller selector, language, dark mode), bottom bar with floating apply/confirm action.
- View patterns: centered card layout for `#ColorPage` (`HSV`, `RAW`, `Presets` modes and preset actions); split diagnostics + collapsible accordions for `#SystemSettings` (firmware/webapp updates, config backup/restore, debug/log panels).
- Document state matrices (loading, unsupported/hidden capability, empty, error, dirty/unsaved) when adding or modifying controls.
- Reference UI screenshots and capability fixtures in PRs that alter layout, modes, or diagnostic/accordion panels.

### Versioning & release checks

- Single webapp line: `develop` (mostly production-ready) and `experimental` (liberal, potentially breaking) are the only hosted feeds. Builds are published as `V5.0-<build>-<branch>`; there are no per-firmware-version webapp lines and no frontend version-based upgrade guards — gate features on capability probing instead.
- Repo branch split: the app lives on `develop`; the deploy/test workflows (`.github/workflows/`, `.github/tests/test_workflows.py`) live on `master`. CI changes go to `master`, app changes to `develop`.
- Canonical schema for development remains `../esp_rgbww_firmware/openapi.json`; `http://lightinator.de/openapi.json` is the published reference.
- After the GitHub Actions release workflow completes, verify the new build at `http://lightinator.de` (run as a human/CI post-deploy check if the agent has no outbound network access).

### Tool-loop & no-progress guard (hard stop)

- Track failures by `(operation_kind, target, normalized_error)` — NOT exact argument equality. Flag/flag tweaks, grep-pattern tweaks, and re-runs with slightly different line ranges count as the SAME attempt.
- Budget: max **2** attempts per `(operation_kind, target)` in a single task. On the 2nd identical failure, **do not** run a 3rd command or edit more files to "try one more thing."
- Never widen search scope, dump full build/test logs, or re-read whole schema files (`app-config.cfgdb`, `app-data.cfgdb`, `defs.cfgdb`, `jsonrpc.cfgdb`, `openapi.json`) to recover from a no-op.
- On breach, immediately stop and output ONLY this blocker packet (no speculative patches):
  - **Command & exit:** exact command + exit code
  - **Signature:** 1-line normalized error / no-op summary
  - **Tried (2):** brief list of both attempts
  - **Hypotheses (max 2):** concrete root-cause theories + cheapest next check for the human

### Workflow artifacts

- Specs and tickets produced outside the agent (e.g., via `grill-with-docs` / `to-spec` / `to-tickets` flows) live in GitHub issues and `docs/agents/`; treat them as inputs rather than re-running interactive planning loops autonomously.

### Design-first / anti-drift steering

- Default to a design/grilling posture before writing code whenever a request introduces new behavior, unclear trade-offs, UI changes, or API/schema assumptions.
- Detect chat drift: if we spend 2+ back-and-forth turns debating options, edge cases, or scope without a written spec or GitHub issue, pause and steer back to a grilling session.
- When steering back, recommend running `/grill-with-docs` (if available in your harness) to produce a spec/issue; if slash-skill invocation isn't available, run the equivalent structured grill yourself—asking 3–5 concrete questions (one concern per question) covering invariants, capability gating, failure modes, and acceptance tests.
- Respect explicit escapes: if the user says "just prototype," "spike," or "pure bugfix," execute directly without lecturing.
