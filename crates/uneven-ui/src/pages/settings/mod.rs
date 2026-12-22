mod appearance;
mod database;
mod lsp;
mod providers;
mod quota_plan;

use crate::routes::Route;
use crate::utils::env_manager::load_global_env_keys;
use crate::utils::icon_logo_data_uri;
use appearance::AppearanceSection;
use database::DatabaseSection;
use dioxus::prelude::*;
use lsp::LspSection;
use providers::ProvidersSection;
use quota_plan::QuotaPlanSection;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SettingsTab {
    Appearance,
    Providers,
    Database,
    QuotaPlan,
    Lsp,
}

impl SettingsTab {
    const ALL: &[(Self, &str)] = &[
        (Self::Appearance, "Appearance"),
        (Self::Providers, "Providers"),
        (Self::Database, "Database"),
        (Self::QuotaPlan, "Quota & Plan"),
        (Self::Lsp, "LSP"),
    ];
}

#[component]
pub fn SettingsPage() -> Element {
    let mut active_tab = use_signal(|| SettingsTab::Appearance);
    let mut env_keys = use_signal(load_global_env_keys);
    let mut draft_env_keys = use_signal(|| env_keys.read().clone());
    let mut env_input_gen = use_signal(|| 0u64);
    let visible_keys = use_signal(HashMap::<String, bool>::new);
    let mut save_status = use_signal(|| None::<String>);

    rsx! {
        div { class: "flex-1 flex flex-col bg-[#0a0a0a] overflow-hidden select-none w-full",
            // Header Bar
            div { class: "border-b border-[#1c1c1c] px-6 py-4 flex items-center justify-between flex-wrap gap-4 shrink-0",
                div {
                    h1 { class: "text-lg font-bold tracking-tight text-neutral-100 flex items-center gap-2.5",
                        img {
                            src: icon_logo_data_uri(),
                            class: "w-5 h-5 rounded-md object-contain shrink-0",
                            alt: "Uneven Settings",
                        }
                        "Settings & Telemetry"
                    }
                    p { class: "text-xs text-neutral-400 mt-0.5",
                        "Manage appearance, AI provider credentials, database connectivity, and token quota limits."
                    }
                }

                div { class: "flex items-center gap-3",
                    button {
                        class: "px-3 py-1.5 text-xs font-mono font-medium rounded-lg bg-[#141414] hover:bg-[#1f1f1f] text-neutral-300 border border-[#262626] hover:border-neutral-700 transition-all cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95",
                        onclick: move |_| {
                            let reloaded = load_global_env_keys();
                            env_keys.set(reloaded.clone());
                            draft_env_keys.set(reloaded);
                            let next = env_input_gen.read().wrapping_add(1);
                            env_input_gen.set(next);
                            save_status.set(Some("Credentials reloaded successfully.".to_string()));
                        },
                        span { "↻" }
                        "Reload"
                    }

                    Link {
                        to: Route::CockpitPage {},
                        class: "w-8 h-8 rounded-lg bg-[#161616] hover:bg-[#242424] border border-[#2a2a2a] hover:border-neutral-600 text-neutral-400 hover:text-white flex items-center justify-center text-sm font-semibold transition-all cursor-pointer shadow-sm active:scale-95",
                        title: "Back to Cockpit",
                        "✕"
                    }
                }
            }

            // Body: Left Sidebar + Right Content Area
            div { class: "flex-1 flex overflow-hidden min-h-0",
                aside { class: "w-52 shrink-0 border-r border-[#1c1c1c] bg-[#0d0d0d] p-3 flex flex-col gap-1 overflow-y-auto",
                    for (tab, label) in SettingsTab::ALL {
                        {
                            let tab_val = *tab;
                            let is_active = *active_tab.read() == tab_val;
                            rsx! {
                                button {
                                    key: "{label}",
                                    class: if is_active {
                                        "w-full text-left px-3 py-2 rounded-lg text-xs font-semibold bg-[#1a1a1a] text-neutral-100 border border-[#2a2a2a] cursor-pointer transition-colors"
                                    } else {
                                        "w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-neutral-400 hover:text-neutral-200 hover:bg-[#141414] border border-transparent cursor-pointer transition-colors"
                                    },
                                    onclick: move |_| active_tab.set(tab_val),
                                    "{label}"
                                }
                            }
                        }
                    }
                }

                main { class: "flex-1 overflow-y-auto p-6 space-y-5 max-w-4xl",
                    if let Some(ref status) = *save_status.read() {
                        {
                            let is_err = status.starts_with("[UE-");
                            let banner_class = if is_err {
                                "p-3 rounded-lg bg-rose-950/60 border border-rose-800 text-rose-300 text-xs font-mono flex items-center justify-between shadow-lg"
                            } else {
                                "p-3 rounded-lg bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-xs font-mono flex items-center justify-between shadow-lg"
                            };
                            let text = if is_err { status.clone() } else { format!("✓ {}", status) };
                            rsx! {
                                div { class: "{banner_class}",
                                    span { "{text}" }
                                    button {
                                        class: "text-neutral-400 hover:text-white font-bold ml-2 cursor-pointer",
                                        onclick: move |_| save_status.set(None),
                                        "✕"
                                    }
                                }
                            }
                        }
                    }

                    match *active_tab.read() {
                        SettingsTab::Appearance => rsx! { AppearanceSection { save_status } },
                        SettingsTab::Providers => rsx! {
                            ProvidersSection {
                                env_keys,
                                draft_env_keys,
                                env_input_gen,
                                visible_keys,
                                save_status,
                            }
                        },
                        SettingsTab::Database => rsx! {
                            DatabaseSection {
                                env_keys,
                                draft_env_keys,
                                env_input_gen,
                                visible_keys,
                                save_status,
                            }
                        },
                        SettingsTab::QuotaPlan => rsx! { QuotaPlanSection {} },
                        SettingsTab::Lsp => rsx! { LspSection {} },
                    }
                }
            }
        }
    }
}
