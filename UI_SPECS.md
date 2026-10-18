# Uneven UI — Desktop Interface Technical Specifications

This document defines the architectural guidelines, component hierarchy, data flow, and user experience specifications for the **Uneven UI Desktop** application, powered by **Dioxus 0.7** and **Tailwind CSS**.

---

## 1. Vision & Architecture Principles

The Uneven Desktop interface operates as an autonomous engineering companion and cockpit. It shares 100% of its orchestration, inference, security, and patch application logic with `uneven-core`, guaranteeing identical behavior between the CLI and the Desktop app without duplicating a single line of business logic.

```
┌────────────────────────────────────────────────────────┐
│                   Uneven Workspace                     │
├──────────────────────────┬─────────────────────────────┤
│   crates/uneven-cli      │    crates/uneven-ui         │
│   (Terminal Experience)  │    (Dioxus Desktop / dx)    │
└─────────────┬────────────┴──────────────┬──────────────┘
              │                           │
              ▼                           ▼
┌────────────────────────────────────────────────────────┐
│                   crates/uneven-core                   │
│  - think_service (3-Turn Actor-Critic Loop)            │
│  - patch engine (Markdown search/replace & backup)     │
│  - context_assembler (HNSW vector graph & scouts)      │
│  - domain actions (declarative action parser)          │
│  - security (SafetyGuard & 17-point pre-flight audit)  │
└────────────────────────────────────────────────────────┘
```

### Core Tenets:
1. **Zero Logic Duplication**: All LLM calls, streaming tokens, context assembly, and disk mutations are delegated to `uneven-core`.
2. **Deterministic UI State**: The interface communicates with `uneven-core` through typed structs (`ThoughtPhase`, `ThoughtResult`, `FileObject`, `PatchActionResult`).
3. **Pre-Flight Transparency**: The user visually inspects the Critic's 17-point audit and previews side-by-side file diffs before any changes touch the filesystem.
4. **Dark-Native Aesthetic**: Industrial, low-friction dark design with deliberate accent colors reflecting reasoning phases (Cyan for Drafting, Amber for Auditing, Green for Synthesis).

---

## 2. Layout & Workspace Grid

The application window is organized into four main functional zones:

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ Top Bar: Active Project Root | Model/Brain Switcher | Safety Guard Status        │
├───────────────┬──────────────────────────────────┬───────────────────────────────┤
│               │ Main Panel:                      │ Right Panel (Collapsible):    │
│ Left Sidebar: │ 1. Thought Stream & Agent Chat   │ - Loaded Context Files        │
│               │ 2. Visual Think Engine Stepper   │ - HNSW / Memory Graph         │
│ - File Tree   │ 3. Patch Inspector (Diff Viewer) │ - Live Telemetry & Cost       │
│ - Sessions    │ 4. Prompt Input Bar              │ - Obsolete Backups Manager    │
│ - Settings    │                                  │                               │
├───────────────┴──────────────────────────────────┴───────────────────────────────┤
│ Status Bar: Active Provider | Hardware Acceleration | Tokens Used | Cost Saved   │
└──────────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Component Hierarchy

### 3.1. Navigation & Workspace (`components/sidebar/`)
- `ProjectTree`: Interactive tree view displaying the active repository files with safety badges.
- `SessionList`: Historical record of conversation threads and previous reasoning cycles.
- `BrainSelector`: Switcher for LLM providers (Local Llama/Qwen, OpenAI, Gemini, Claude, DeepSeek) and reasoning effort.

### 3.2. Reasoning & Thinking Stream (`components/think/`)
- `ThinkStepper`: Visual step indicator tracking the multi-turn loop:
  - `ResolvingContext`: Animating file scouting (`[NEED_FILE]` resolution).
  - `Drafting (Turn 1)`: Technical draft and architecture plan.
  - `Auditing (Turn 2)`: The 17-point Critic audit checklist.
  - `Synthesizing (Turn 3)`: Final proposal synthesis and patch formulation.
- `AuditCard`: Expandable card displaying the Critic's 17 criteria evaluation (Anti-Drift, Security, DRY, Timeouts, Race Conditions, Leaks).

### 3.3. File Mutation & Patch Inspector (`components/patch/`)
- `PatchViewer`: Interactive side-by-side or unified diff viewer showing pending modifications parsed from `FileObject`.
- `PatchActionControls`:
  - `Apply All Changes`: Triggers `apply_file_actions` with automatic `.uneven/obsolete` backup.
  - `Discard`: Aborts proposed disk changes.
  - `Inspect File`: Opens specific target file in editor view.

### 3.4. Chat & Input Bar (`components/chat/`)
- `MessageStream`: High-performance markdown stream renderer with syntax highlighting.
- `PromptBar`: Autocomplete-enabled input bar supporting slash commands (`/think`, `/askf`, `/model`, `/effort`, `/audit`).

---

## 4. Reactive State Flow & Dioxus Signals

The UI uses centralized reactive state provided via Dioxus context:

```rust
#[derive(Clone, Default)]
pub struct AppState {
    pub project_root: Signal<PathBuf>,
    pub active_brain: Signal<BrainConfig>,
    pub thought_phase: Signal<Option<ThoughtPhase>>,
    pub thought_result: Signal<Option<ThoughtResult>>,
    pub pending_patch: Signal<Option<FileObject>>,
    pub execution_log: Signal<Vec<PatchActionResult>>,
    pub telemetry: Signal<TelemetryData>,
}
```

### Async Task Execution:
When a user submits a prompt:
1. `AppState.thought_phase` is reset and updated reactively through the progress callback passed to `execute_thought_loop`.
2. As tokens arrive or phases transition, Dioxus signals update the DOM without blocking the main event loop.
3. If `ThoughtResult` contains a valid `FileObject`, the `PatchViewer` opens automatically, requesting user confirmation before disk application.

---

## 5. Visual Design System (Tailwind CSS)

| Semantic Element | Tailwind Classes / Colors |
|---|---|
| Background Canvas | `bg-neutral-950 text-neutral-100` |
| Panels & Surfaces | `bg-neutral-900 border-neutral-800 rounded-lg` |
| Drafting Accent (1/3) | `text-cyan-400 bg-cyan-950/40 border-cyan-800` |
| Auditing Accent (2/3) | `text-amber-400 bg-amber-950/40 border-amber-800` |
| Synthesis Accent (3/3) | `text-emerald-400 bg-emerald-950/40 border-emerald-800` |
| Safety & Alerts | `text-rose-400 bg-rose-950/40 border-rose-800` |
| Diff Added | `bg-emerald-950/60 text-emerald-300 border-l-2 border-emerald-500` |
| Diff Removed | `bg-rose-950/60 text-rose-300 border-l-2 border-rose-500` |

---

## 6. Modular Project Structure (`crates/uneven-ui/src/`)

```
crates/uneven-ui/src/
├── main.rs                   # Entry point, App component, global asset links
├── state.rs                  # Central AppState signal definitions
├── routes/                   # Routing configuration & route enum
│   └── mod.rs                # Route enum and route matching
├── components/               # Atomic and isolated reusable UI widgets
│   ├── mod.rs                # Component re-exports
│   ├── navbar.rs             # Top header bar (workspace info, active model)
│   ├── sidebar.rs            # Left workspace navigator
│   ├── think_stepper.rs      # Actor-Critic 3-phase visual stepper
│   ├── patch_viewer.rs       # Side-by-side / unified diff inspector
│   ├── message_bubble.rs     # Markdown rendered chat messages
│   └── prompt_input.rs       # Command & query input bar
├── pages/                    # Route-level view containers
│   ├── mod.rs                # Page re-exports
│   ├── cockpit.rs            # Main engineering view (Chat + Stepper + Diffs)
│   ├── history.rs            # Session and thought history view
│   └── settings.rs           # Model configuration and pentest profiles
└── utils/                    # Formatting & transformation utilities
    ├── mod.rs                # Utility re-exports
    ├── formatters.rs         # Token counts, execution duration, and pricing
    └── syntax.rs             # Code syntax and diff highlighters
```

---

## 7. Phased Modular Development Roadmap

To ensure quality, testability, and zero regression, the UI development is executed in progressive, modular milestones:

- **Etapa 1: Fundação & Roteamento Modular**
  - Configuração dos módulos `routes`, `components`, `pages`, `utils` e `state.rs`.
  - Configuração do `Dioxus Router` para suportar `Cockpit` (principal), `History` e `Settings`.
  - Shell visual inicial em Tailwind (fundo dark `neutral-950`, tipografia limpa).

- **Etapa 2: Layout Base & Cockpit Shell**
  - Componentes `Navbar` (top bar com indicador de projeto e modelo ativo) e `Sidebar` (navegação e resumo do projeto).
  - Estado compartilhado `AppState` inicializado com valores do workspace.

- **Etapa 3: Chat Stream & Visual Think Stepper**
  - Componente `ThinkStepper` reagindo reativamente a `ThoughtPhase` (`ResolvingContext`, `Drafting`, `Auditing`, `Synthesizing`).
  - Painel de mensagens com renderização de Markdown e streaming de tokens.

- **Etapa 4: Inspector de Patches & Diff Viewer**
  - Componente `PatchViewer` renderizando blocos do `FileObject` e `PatchObj`.
  - Botões atômicos de aprovação chamando `uneven_core::infrastructure::patch::apply_file_actions`.

- **Etapa 5: Conexão Final & Polimento**
  - Integração total com o loop `execute_thought_loop`.
  - Tratamento de erros seguro via `SafetyGuard`.
  - Verificação com `cargo clippy` e testes de renderização.
