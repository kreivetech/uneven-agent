use crate::state::AppState;
use dioxus::prelude::*;
use uneven_core::infrastructure::config::loader;

#[component]
pub fn SettingsPage() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let root = state.read().project_root.clone();
    let config_res = loader::load_config(&root);

    let (provider, model, temp, max_tokens, know_dirs, ext_proj) = match config_res {
        Ok(ref cfg) => (
            cfg.brain.provider.clone(),
            cfg.brain.model.clone(),
            cfg.brain.temperature,
            cfg.brain.max_tokens,
            cfg.knowledge
                .as_ref()
                .and_then(|k| k.dirs.clone())
                .unwrap_or_default(),
            cfg.knowledge
                .as_ref()
                .and_then(|k| k.external_project.clone())
                .unwrap_or_else(|| "None".to_string()),
        ),
        Err(_) => (
            state.read().active_provider.clone(),
            state.read().active_model.clone(),
            0.3,
            2048,
            vec!["./".to_string()],
            "None".to_string(),
        ),
    };

    rsx! {
        div { class: "flex-1 flex flex-col bg-neutral-950 p-6 overflow-y-auto select-none",
            // Header
            div { class: "border-b border-neutral-800 pb-4 mb-6 flex items-center justify-between",
                div {
                    h1 { class: "text-xl font-bold tracking-tight text-neutral-100 flex items-center gap-2",
                        span { class: "text-cyan-400", "⚙" }
                        "Workspace & Brain Settings"
                    }
                    p { class: "text-xs text-neutral-400 mt-1",
                        "Live configuration, active LLM backends, context window limits, and security guard policies."
                    }
                }

                button {
                    class: "px-3 py-1.5 text-xs font-mono font-medium rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-800 hover:border-neutral-700 transition-all cursor-pointer flex items-center gap-1.5",
                    onclick: move |_| {
                        let cur_root = state.read().project_root.clone();
                        if let Ok(cfg) = loader::load_config(&cur_root) {
                            state.write().active_provider = cfg.brain.provider;
                            state.write().active_model = cfg.brain.model;
                        }
                    },
                    span { "↻" }
                    "Reload from uneven.toml"
                }
            }

            // Settings Grid
            div { class: "max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-neutral-300",
                // Card 1: Active LLM Brain
                div { class: "p-5 bg-neutral-900 border border-neutral-800 rounded-xl flex flex-col gap-3",
                    div { class: "flex items-center justify-between",
                        h3 { class: "text-sm font-semibold text-neutral-100 flex items-center gap-2",
                            span { class: "text-cyan-400", "⚡" }
                            "Active LLM Brain"
                        }
                        span { class: "px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-950 text-cyan-300 border border-cyan-800",
                            "Online"
                        }
                    }
                    div { class: "space-y-2 font-mono text-[11px] pt-1",
                        div { class: "flex justify-between py-1 border-b border-neutral-800/60",
                            span { class: "text-neutral-500", "Provider" }
                            span { class: "text-neutral-200 font-bold", "{provider}" }
                        }
                        div { class: "flex justify-between py-1 border-b border-neutral-800/60",
                            span { class: "text-neutral-500", "Model ID" }
                            span { class: "text-neutral-200", "{model}" }
                        }
                        div { class: "flex justify-between py-1 border-b border-neutral-800/60",
                            span { class: "text-neutral-500", "Sampling Temperature" }
                            span { class: "text-neutral-200", "{temp}" }
                        }
                        div { class: "flex justify-between py-1",
                            span { class: "text-neutral-500", "Max Output Tokens" }
                            span { class: "text-neutral-200", "{max_tokens}" }
                        }
                    }
                }

                // Card 2: Security & Safety Guard
                div { class: "p-5 bg-neutral-900 border border-neutral-800 rounded-xl flex flex-col gap-3",
                    div { class: "flex items-center justify-between",
                        h3 { class: "text-sm font-semibold text-neutral-100 flex items-center gap-2",
                            span { class: "text-emerald-400", "🛡" }
                            "Safety & Policy Shield"
                        }
                        span { class: "px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-950 text-emerald-300 border border-emerald-800",
                            "Active"
                        }
                    }
                    p { class: "text-neutral-400 text-xs",
                        "Autonomous safeguard that verifies path safety, destructive commands, and malicious payloads before execution."
                    }
                    div { class: "space-y-1.5 font-mono text-[11px] pt-1 text-neutral-400",
                        div { class: "flex items-center gap-2",
                            span { class: "text-emerald-400", "✓" }
                            "Path traversal & symlink sandbox validation"
                        }
                        div { class: "flex items-center gap-2",
                            span { class: "text-emerald-400", "✓" }
                            "Destructive CLI command blocking (rm -rf, dd, mkfs)"
                        }
                        div { class: "flex items-center gap-2",
                            span { class: "text-emerald-400", "✓" }
                            "Automatic backup of obsolete files to .uneven/obsolete"
                        }
                    }
                }

                // Card 3: Workspace & Knowledge
                div { class: "p-5 bg-neutral-900 border border-neutral-800 rounded-xl flex flex-col gap-3",
                    h3 { class: "text-sm font-semibold text-neutral-100 flex items-center gap-2",
                        span { class: "text-amber-400", "📁" }
                        "Workspace & Knowledge Index"
                    }
                    div { class: "space-y-2 font-mono text-[11px] pt-1",
                        div { class: "flex flex-col gap-1 py-1 border-b border-neutral-800/60",
                            span { class: "text-neutral-500", "Project Root" }
                            span { class: "text-neutral-200 truncate", "{root.display()}" }
                        }
                        div { class: "flex justify-between py-1 border-b border-neutral-800/60",
                            span { class: "text-neutral-500", "Indexed Dirs" }
                            span { class: "text-neutral-200", "{know_dirs.join(\", \")}" }
                        }
                        div { class: "flex justify-between py-1",
                            span { class: "text-neutral-500", "External Project Ref" }
                            span { class: "text-neutral-200 truncate max-w-[200px]", "{ext_proj}" }
                        }
                    }
                }

                // Card 4: Multi-turn Actor-Critic Engine
                div { class: "p-5 bg-neutral-900 border border-neutral-800 rounded-xl flex flex-col gap-3",
                    h3 { class: "text-sm font-semibold text-neutral-100 flex items-center gap-2",
                        span { class: "text-purple-400", "◈" }
                        "Actor-Critic Pipeline"
                    }
                    p { class: "text-neutral-400 text-xs",
                        "Turn-by-turn self-reflection pipeline verifying code mutations against 17 pentest and architecture rules."
                    }
                    div { class: "grid grid-cols-3 gap-2 font-mono text-center text-[10px] pt-1",
                        div { class: "p-2 rounded bg-neutral-950 border border-neutral-800",
                            span { class: "block text-cyan-400 font-bold", "Turn 1" }
                            span { class: "text-neutral-400", "Draft" }
                        }
                        div { class: "p-2 rounded bg-neutral-950 border border-neutral-800",
                            span { class: "block text-amber-400 font-bold", "Turn 2" }
                            span { class: "text-neutral-400", "Audit" }
                        }
                        div { class: "p-2 rounded bg-neutral-950 border border-neutral-800",
                            span { class: "block text-emerald-400 font-bold", "Turn 3" }
                            span { class: "text-neutral-400", "Synthesis" }
                        }
                    }
                }
            }
        }
    }
}
