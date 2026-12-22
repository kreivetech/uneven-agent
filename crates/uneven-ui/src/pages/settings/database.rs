use crate::utils::env_manager::{
    load_global_env_keys, save_all_env_keys, DATABASE_KEY_VARS, PROVIDER_KEY_VARS,
};
use catfive::{string, Validator};
use dioxus::prelude::*;
use std::collections::HashMap;

#[component]
pub fn DatabaseSection(
    mut env_keys: Signal<HashMap<String, String>>,
    mut draft_env_keys: Signal<HashMap<String, String>>,
    mut env_input_gen: Signal<u64>,
    mut visible_keys: Signal<HashMap<String, bool>>,
    mut save_status: Signal<Option<String>>,
) -> Element {
    let mut expanded_db = use_signal(|| None::<String>);

    rsx! {
        div { class: "bg-[#111111] border border-[#202020] rounded-xl p-5 flex flex-col gap-4 shadow-xl",
            div { class: "flex items-center justify-between border-b border-[#1c1c1c] pb-3 flex-wrap gap-2",
                div {
                    h2 { class: "text-sm font-semibold text-neutral-100 flex items-center gap-2",
                        "Database & Security Analysis"
                    }
                    p { class: "text-xs text-neutral-500 mt-0.5",
                        "Connection string and credentials used by Uneven for automated SQL schema analysis and security audits."
                    }
                }

                button {
                    class: "px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold tracking-wide transition-all shadow-md shadow-emerald-950/40 cursor-pointer active:scale-95 flex items-center gap-1.5",
                    onclick: move |_| {
                        let current_map = draft_env_keys.read().clone();
                        let key_validator = string().min(4).block(" \t\r\n");
                        for (var, _, _, _) in PROVIDER_KEY_VARS.iter().chain(DATABASE_KEY_VARS.iter()) {
                            if let Some(val) = current_map.get(*var) {
                                let trimmed = val.trim();
                                if !trimmed.is_empty() && key_validator.validate(trimmed).is_err() {
                                    save_status.set(Some(format!(
                                        "[UE-02000001] Invalid credential format for {}: must be at least 4 characters without spaces.",
                                        var
                                    )));
                                    return;
                                }
                            }
                        }

                        match save_all_env_keys(&current_map) {
                            Ok(_) => {
                                let reloaded = load_global_env_keys();
                                env_keys.set(reloaded.clone());
                                draft_env_keys.set(reloaded);
                                let next = env_input_gen.read().wrapping_add(1);
                                env_input_gen.set(next);
                                save_status.set(Some("Database credentials saved successfully!".to_string()));
                            }
                            Err(e) => {
                                let clean = uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string());
                                save_status.set(Some(format!("[UE-03000001] Failed to save credentials: {}", clean)));
                            }
                        }
                    },
                    "Save Changes"
                }
            }

            div { class: "flex flex-col gap-2.5 pt-1",
                for (var_name, label, placeholder, desc) in DATABASE_KEY_VARS {
                    {
                        let v_name = *var_name;
                        let v_label = *label;
                        let v_placeholder = *placeholder;
                        let v_desc = *desc;

                        let current_val = env_keys.read().get(v_name).cloned().unwrap_or_default();
                        let is_configured = !current_val.trim().is_empty();
                        let is_expanded = expanded_db.read().as_deref() == Some(v_name);
                        let is_visible = *visible_keys.read().get(v_name).unwrap_or(&false);

                        let v_click = v_name.to_string();
                        let v_input = v_name.to_string();
                        let v_toggle_vis = v_name.to_string();
                        let v_clear = v_name.to_string();

                        rsx! {
                            div {
                                key: "{v_name}",
                                class: "border rounded-xl transition-all overflow-hidden",
                                class: if is_expanded {
                                    "bg-[#141414] border-neutral-700 shadow-md"
                                } else {
                                    "bg-[#121212] border-[#222222] hover:border-[#2e2e2e]"
                                },

                                div {
                                    class: "px-4 py-3 flex items-center justify-between cursor-pointer select-none",
                                    onclick: move |_| {
                                        if expanded_db.read().as_deref() == Some(&v_click) {
                                            expanded_db.set(None);
                                        } else {
                                            expanded_db.set(Some(v_click.clone()));
                                        }
                                    },

                                    div { class: "flex items-center gap-3",
                                        div { class: "w-8 h-8 rounded-lg bg-[#1a1a1a] border border-[#2a2a2a] flex items-center justify-center font-mono text-xs font-bold text-emerald-400",
                                            "DB"
                                        }
                                        div { class: "flex flex-col",
                                            span { class: "font-medium text-sm text-neutral-100", "{v_label}" }
                                            span { class: "text-[11px] text-neutral-500", "{v_desc}" }
                                        }
                                    }

                                    div { class: "flex items-center gap-2.5",
                                        span {
                                            class: if is_configured {
                                                "px-2.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-950/80 border border-emerald-800/80 text-emerald-300 uppercase tracking-wider"
                                            } else {
                                                "px-2.5 py-0.5 rounded text-[10px] font-mono bg-[#1a1a1a] border border-[#2a2a2a] text-neutral-500 uppercase tracking-wider"
                                            },
                                            if is_configured { "✓ Configured" } else { "Not Set" }
                                        }
                                        span { class: "text-neutral-500 text-xs font-mono transition-transform",
                                            if is_expanded { "▴" } else { "▾" }
                                        }
                                    }
                                }

                                if is_expanded {
                                    div { class: "px-4 pb-4 pt-2 border-t border-[#1f1f1f] flex flex-col gap-2.5 bg-[#0e0e0e]",
                                        div { class: "flex items-center gap-2",
                                            input {
                                                key: "db-key-{v_input}-{env_input_gen}",
                                                class: "flex-1 bg-[#141414] border border-[#262626] rounded-lg px-3 py-2 text-xs text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-emerald-500 font-mono transition-colors",
                                                r#type: if is_visible { "text" } else { "password" },
                                                placeholder: "{v_placeholder}",
                                                initial_value: "{current_val}",
                                                oninput: move |evt| {
                                                    draft_env_keys.write().insert(v_input.clone(), evt.value());
                                                },
                                            }
                                            button {
                                                class: "px-2.5 py-2 rounded-lg bg-[#181818] hover:bg-[#242424] text-neutral-400 hover:text-neutral-200 text-xs font-mono transition-colors border border-[#2a2a2a] cursor-pointer",
                                                title: if is_visible { "Hide value" } else { "Show value" },
                                                onclick: move |_| {
                                                    let current = *visible_keys.read().get(&v_toggle_vis).unwrap_or(&false);
                                                    visible_keys.write().insert(v_toggle_vis.clone(), !current);
                                                },
                                                if is_visible { "Hide" } else { "Show" }
                                            }
                                            if is_configured {
                                                button {
                                                    class: "px-2.5 py-2 rounded-lg bg-rose-950/30 hover:bg-rose-950/60 text-rose-400 border border-rose-800/40 text-xs font-mono transition-colors cursor-pointer",
                                                    title: "Clear this key",
                                                    onclick: move |_| {
                                                        env_keys.write().insert(v_clear.clone(), String::new());
                                                        draft_env_keys.write().insert(v_clear.clone(), String::new());
                                                        let next = env_input_gen.read().wrapping_add(1);
                                                        env_input_gen.set(next);
                                                        let current_map = draft_env_keys.read().clone();
                                                        let _ = save_all_env_keys(&current_map);
                                                        save_status.set(Some(format!("Database parameter {} cleared.", v_label)));
                                                    },
                                                    "Clear"
                                                }
                                            }
                                        }
                                        div { class: "flex items-center justify-between text-[10px] text-neutral-500 font-mono",
                                            span { "Secure local persistence" }
                                            if is_configured {
                                                span { class: "text-emerald-400", "● Ready for 'analyze' audits" }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
