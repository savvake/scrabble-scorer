# Agent Working Agreement

You are maintaining the **Scrabble Score Keeper** described in `SPEC.md` (saved under `public/assets/aistudio/`).

1. **Spec-First Gate (Mandatory)**: Before writing or changing any code for a milestone, read `SPEC.md` and `DECISIONS.md`. Any behavior not written in the SPEC must be written there first and approved by the user. If code and SPEC disagree, stop and report the conflict. Do not change the SPEC to match the code, and do not change the code to match an unwritten SPEC.
2. **Specification & Decisions**: `SPEC.md` is the behavioral source of truth. If anything is ambiguous, use the default in `SPEC.md` section 13, record any clarification or deviation in `DECISIONS.md`, and do not silently alter game rules.
3. **Engine Purity (`src/engine/`)**: All library modules in `src/engine/` are pure TypeScript with zero browser/Node I/O, no `Date.now()`, no `Math.random()` (inject clocks and RNG), and no imports from `src/server/` or `src/web/`.
4. **Test-First Discipline for Rules**: Add or update Vitest unit/golden tests before modifying engine scoring, timer, or reducer semantics.
5. **Authoritative Server (`src/server/`)**: The server re-validates and re-scores every intent using the shared engine and `zod` schemas in `src/protocol/`. Never trust client-computed scores or timers. Persist state changes in SQLite before committing in-memory transitions.
6. **Strict Shared Types**: TypeScript strict mode (`tsc --noEmit`); no unapproved `any`. Reuse types from `src/engine/` and `src/protocol/` rather than duplicating definitions.
7. **Single-Workspace Architecture**: Modules are cleanly separated under `src/engine/`, `src/protocol/`, `src/server/`, and `src/web/` (see `DECISIONS.md` entry `ENV-1`) inside one root package running Express + Vite/dist on port `3000`.
8. **Dependencies**: Do not add dependencies without a one-line justification in `DECISIONS.md`.
9. **UI & Accessibility**: Mobile-first responsive views, accessible controls (`>= 44x44px` tap targets, `<bdi>` isolation, CSS logical properties, non-hue-only status cues, English UI strings centralized in `src/web/strings.ts`).
10. **Verification Gate**: Before finishing any change set, run:
    - `npm run lint` (`tsc --noEmit && eslint .`)
    - `npm test` (`vitest run`)
    - `npm run build` (`vite build`)
    Record completed work, tests, and any deviations in `PROGRESS.md`.
11. **Shared Gameplay Logic & UI**: Gameplay logic lives in `src/engine/` and gameplay UI lives in shared components. Offline play may differ only in its data source, how intents are routed, and privacy handling. Do not copy gameplay logic or gameplay UI into offline-only code. If an offline change needs a new copy of something, stop and report it.
