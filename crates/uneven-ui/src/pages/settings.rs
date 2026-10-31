use crate::routes::Route;
use crate::state::AppState;
use crate::utils::env_manager::{load_provider_keys, save_provider_keys, KNOWN_KEY_VARS};
use catfive::{string, Validator};
use dioxus::prelude::*;
use std::collections::HashMap;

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
        div { class: "p-3.5 bg-[#121212] border border-[#222222] rounded-xl flex flex-col gap-2 hover:border-[#333333] transition-colors",
            div { class: "flex items-center justify-between text-xs",
                div { class: "flex items-center gap-2",
                    span { class: "font-medium text-neutral-200 text-sm", "{label}" }
                    span { class: "text-[10px] text-neutral-500 font-mono", "{var_name}" }
                }
                span {
                    class: if is_configured {
                        "px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-950/80 border border-emerald-800/80 text-emerald-300 uppercase tracking-wider"
                    } else {
                        "px-2 py-0.5 rounded text-[10px] font-mono bg-[#1a1a1a] border border-[#2a2a2a] text-neutral-500 uppercase tracking-wider"
                    },
                    if is_configured { "Configured" } else { "Not Set" }
                }
            }

            div { class: "flex items-center gap-2",
                input {
                    class: "flex-1 bg-[#0a0a0a] border border-[#262626] rounded-lg px-3 py-1.5 text-xs text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-neutral-500 font-mono transition-colors",
                    r#type: if is_visible { "text" } else { "password" },
                    placeholder: "{placeholder}",
                    value: "{current_val}",
                    oninput: move |evt| {
                        provider_keys.write().insert(v_name_1.clone(), evt.value());
                    }
                }
                button {
                    class: "px-2.5 py-1.5 rounded-lg bg-[#181818] hover:bg-[#242424] text-neutral-400 hover:text-neutral-200 text-xs font-mono transition-colors border border-[#2a2a2a] cursor-pointer",
                    title: if is_visible { "Hide key" } else { "Show key" },
                    onclick: move |_| {
                        let current = *visible_keys.read().get(&v_name_2).unwrap_or(&false);
                        visible_keys.write().insert(v_name_2.clone(), !current);
                    },
                    if is_visible { "Hide" } else { "Show" }
                }
            }
        }
    }
}

#[component]
pub fn SettingsPage() -> Element {
    let state = use_context::<Signal<AppState>>();
    let root = state.read().project_root.clone().unwrap_or_else(|| std::path::PathBuf::from("."));

    // Provider API keys state
    let mut provider_keys = use_signal(|| load_provider_keys(&root));
    let visible_keys = use_signal(HashMap::<String, bool>::new);
    let mut save_status = use_signal(|| None::<String>);

    rsx! {
        div { class: "flex-1 flex flex-col bg-[#0a0a0a] p-6 overflow-y-auto select-none space-y-6 max-w-5xl mx-auto w-full",
            // Header with Close '✕' Button to return to chat
            div { class: "border-b border-[#1c1c1c] pb-4 flex items-center justify-between flex-wrap gap-4",
                div {
                    h1 { class: "text-lg font-bold tracking-tight text-neutral-100 flex items-center gap-2",
                        span { class: "text-neutral-400", "⚙" }
                        "Configurações"
                    }
                    p { class: "text-xs text-neutral-400 mt-1",
                        "Gerencie as chaves de API dos provedores. As credenciais são salvas no arquivo .env do projeto."
                    }
                }

                div { class: "flex items-center gap-3",
                    button {
                        class: "px-3 py-1.5 text-xs font-mono font-medium rounded-lg bg-[#141414] hover:bg-[#1f1f1f] text-neutral-300 border border-[#262626] hover:border-neutral-700 transition-all cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95",
                        onclick: move |_| {
                            let cur_root = state.read().project_root.clone().unwrap_or_else(|| std::path::PathBuf::from("."));
                            provider_keys.set(load_provider_keys(&cur_root));
                            save_status.set(Some("Configurações recarregadas do .env.".to_string()));
                        },
                        span { "↻" }
                        "Recarregar"
                    }

                    Link {
                        to: Route::CockpitPage {},
                        class: "w-8 h-8 rounded-lg bg-[#161616] hover:bg-[#242424] border border-[#2a2a2a] hover:border-neutral-600 text-neutral-400 hover:text-white flex items-center justify-center text-sm font-semibold transition-all cursor-pointer shadow-sm active:scale-95",
                        title: "Voltar para o Chat",
                        "✕"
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

            // Provider API Keys Management
            div { class: "bg-[#111111] border border-[#202020] rounded-xl p-5 flex flex-col gap-4",
                div { class: "flex items-center justify-between border-b border-[#1c1c1c] pb-3 flex-wrap gap-2",
                    div {
                        h2 { class: "text-sm font-semibold text-neutral-100 flex items-center gap-2",
                            "Chaves de Provedores de IA"
                        }
                        p { class: "text-xs text-neutral-500 mt-0.5 font-mono",
                            "Arquivo: {root.join(\".env\").display()}"
                        }
                    }

                    button {
                        class: "px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold tracking-wide transition-all shadow-md shadow-emerald-950/40 cursor-pointer active:scale-95 flex items-center gap-1.5",
                        onclick: move |_| {
                            let cur_root = state.read().project_root.clone().unwrap_or_else(|| std::path::PathBuf::from("."));
                            let current_map = provider_keys.read().clone();

                            // Validate non-empty keys with Catfive
                            let key_validator = string().min(8).block(" \t\r\n");
                            for (var, val) in current_map.iter() {
                                let trimmed = val.trim();
                                if !trimmed.is_empty() && key_validator.validate(trimmed).is_err() {
                                    save_status.set(Some(format!("Valor inválido para {}: deve ter no mínimo 8 caracteres e sem espaços.", var)));
                                    return;
                                }
                            }

                            match save_provider_keys(&cur_root, &current_map) {
                                Ok(_) => save_status.set(Some("Chaves de API salvas com sucesso no .env e ativadas!".to_string())),
                                Err(e) => save_status.set(Some(format!("Falha ao salvar chaves: {}", e))),
                            }
                        },
                        "Salvar Chaves"
                    }
                }

                // Keys Grid
                div { class: "grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1",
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
        }
    }
}
