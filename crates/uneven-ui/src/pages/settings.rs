use crate::state::AppState;
use crate::utils::env_manager::{load_provider_keys, save_provider_keys, KNOWN_KEY_VARS};
use dioxus::prelude::*;
use std::collections::HashMap;
use uneven_core::infrastructure::config::loader;

#[component]
fn ApiKeyRow(
    var_name: &'static str,
    label: &'static str,
    placeholder: &'static str,
    mut provider_keys: Signal<HashMap<String, String>>,
    mut visible_keys: Signal<HashMap<String, bool>>,
) -> Element {
    let current_val = provider_keys.read().get(var_name).cloned().unwrap_or_default();
    let is_configured = !current_val.trim().is_empty();
    let is_visible = *visible_keys.read().get(var_name).unwrap_or(&false);
    let v_name_1 = var_name.to_string();
    let v_name_2 = var_name.to_string();

    rsx! {
        div { class: "p-3 bg-neutral-950 border border-neutral-800/80 rounded-lg flex flex-col gap-1.5",
            div { class: "flex items-center justify-between text-xs",
                span { class: "font-semibold text-neutral-200", "{label}" }
                span {
                    class: if is_configured {
                        "px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-950 border border-emerald-800 text-emerald-300 uppercase"
                    } else {
                        "px-1.5 py-0.5 rounded text-[10px] font-mono bg-neutral-900 border border-neutral-800 text-neutral-500 uppercase"
                    },
                    if is_configured { "Configured" } else { "Not Set" }
                }
            }

            div { class: "flex items-center gap-2",
                input {
                    class: "flex-1 bg-neutral-900 border border-neutral-800 rounded px-2.5 py-1 text-xs text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-cyan-500 font-mono",
                    r#type: if is_visible { "text" } else { "password" },
                    placeholder: "{placeholder}",
                    value: "{current_val}",
                    oninput: move |evt| {
                        provider_keys.write().insert(v_name_1.clone(), evt.value());
                    }
                }
                button {
                    class: "p-1 px-2 rounded bg-neutral-900 hover:bg-neutral-800 text-neutral-400 hover:text-neutral-200 text-xs font-mono transition-colors border border-neutral-800 cursor-pointer",
                    title: if is_visible { "Hide key" } else { "Show key" },
                    onclick: move |_| {
                        let current = *visible_keys.read().get(&v_name_2).unwrap_or(&false);
                        visible_keys.write().insert(v_name_2.clone(), !current);
                    },
                    if is_visible { "Hide" } else { "Show" }
                }
            }
            span { class: "text-[10px] text-neutral-500 font-mono", "Env: {var_name}" }
        }
    }
}

#[component]
pub fn SettingsPage() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let root = state.read().project_root.clone().unwrap_or_else(|| std::path::PathBuf::from("."));

    // Provider API keys state
    let mut provider_keys = use_signal(|| load_provider_keys(&root));
    let visible_keys = use_signal(HashMap::<String, bool>::new);
    let mut save_status = use_signal(|| None::<String>);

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
        div { class: "flex-1 flex flex-col bg-neutral-950 p-6 overflow-y-auto select-none space-y-6",
            // Header
            div { class: "border-b border-neutral-800 pb-4 flex items-center justify-between flex-wrap gap-4",
                div {
                    h1 { class: "text-xl font-bold tracking-tight text-neutral-100 flex items-center gap-2",
                        span { class: "text-cyan-400", "⚙" }
                        "Workspace & Brain Settings"
                    }
                    p { class: "text-xs text-neutral-400 mt-1",
                        "Configure provider API credentials, workspace safety policies, and multi-turn execution parameters."
                    }
                }

                div { class: "flex items-center gap-3",
                    button {
                        class: "px-3 py-1.5 text-xs font-mono font-medium rounded-lg bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-800 hover:border-neutral-700 transition-all cursor-pointer flex items-center gap-1.5",
                        onclick: move |_| {
                            let cur_root = state.read().project_root.clone().unwrap_or_else(|| std::path::PathBuf::from("."));
                            if let Ok(cfg) = loader::load_config(&cur_root) {
                                state.write().active_provider = cfg.brain.provider;
                                state.write().active_model = cfg.brain.model;
                            }
                            provider_keys.set(load_provider_keys(&cur_root));
                            save_status.set(Some("Configuration reloaded from disk.".to_string()));
                        },
                        span { "↻" }
                        "Reload"
                    }
                }
            }

            // Save Confirmation Banner
            if let Some(ref status) = *save_status.read() {
                div { class: "p-3 rounded-lg bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-xs font-mono flex items-center justify-between",
                    span { "✓ {status}" }
                    button {
                        class: "text-neutral-400 hover:text-white font-bold ml-2 cursor-pointer",
                        onclick: move |_| save_status.set(None),
                        "✕"
                    }
                }
            }

            // Section 1: Provider API Keys Management
            div { class: "bg-neutral-900 border border-neutral-800 rounded-xl p-5 flex flex-col gap-4",
                div { class: "flex items-center justify-between border-b border-neutral-800 pb-3 flex-wrap gap-2",
                    div {
                        h2 { class: "text-sm font-semibold text-neutral-100 flex items-center gap-2",
                            span { class: "text-amber-400", "🔑" }
                            "Provider API Credentials"
                        }
                        p { class: "text-xs text-neutral-400 mt-0.5",
                            "Keys are securely stored in the project's .env file and loaded immediately into the active session."
                        }
                    }

                    button {
                        class: "px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold tracking-wide transition-all shadow-md shadow-emerald-950/40 cursor-pointer active:scale-95 flex items-center gap-1.5",
                        onclick: move |_| {
                            let cur_root = state.read().project_root.clone().unwrap_or_else(|| std::path::PathBuf::from("."));
                            let current_map = provider_keys.read().clone();
                            match save_provider_keys(&cur_root, &current_map) {
                                Ok(_) => save_status.set(Some("API keys securely saved to .env and activated!".to_string())),
                                Err(e) => save_status.set(Some(format!("Failed to save keys: {}", e))),
                            }
                        },
                        span { "💾" }
                        "Save API Keys"
                    }
                }

                // Keys Grid
                div { class: "grid grid-cols-1 md:grid-cols-2 gap-4 pt-1",
                    for (var_name, label, placeholder) in KNOWN_KEY_VARS {
                        ApiKeyRow {
                            key: "{var_name}",
                            var_name: *var_name,
                            label: *label,
                            placeholder: *placeholder,
                            provider_keys,
                            visible_keys,
                        }
                    }
                }
            }

            // Section 2: Workspace & Brain Telemetry
            div { class: "grid grid-cols-1 md:grid-cols-2 gap-6 text-xs text-neutral-300",
                // Active LLM Brain Info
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
                            span { class: "text-neutral-500", "Active Provider" }
                            span { class: "text-neutral-200 font-bold", "{provider}" }
                        }
                        div { class: "flex justify-between py-1 border-b border-neutral-800/60",
                            span { class: "text-neutral-500", "Selected Model" }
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

                // Security Shield Info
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

                // Workspace Knowledge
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

                // Multi-turn Actor-Critic Pipeline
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
