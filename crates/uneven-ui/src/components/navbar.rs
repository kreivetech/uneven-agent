use crate::routes::Route;
use crate::state::AppState;
use crate::utils::icon_logo_data_uri;
use crate::utils::project::pick_and_open_project;
use dioxus::prelude::*;

#[component]
pub fn Navbar() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let active_project = current_state.active_project.clone();
    let show_pods = current_state.show_pods;
    let show_terminal = current_state.show_terminal;
    let show_git_panel = current_state.show_git_panel;
    let show_sidebar = current_state.show_sidebar;

    rsx! {
        header { class: "h-12 bg-[#0c0c0c] border-b border-[#1c1c1c] px-4 flex items-center justify-between text-neutral-200 select-none z-10 shrink-0",
            // Left: Logo icon + Sidebar collapse toggle on its right
            div { class: "flex items-center gap-2.5",
                img {
                    src: icon_logo_data_uri(),
                    class: "w-5 h-5 rounded-md object-contain shrink-0",
                    alt: "Uneven",
                }
                button {
                    class: if show_sidebar {
                        "p-1.5 rounded-lg bg-[#181818] border border-[#2a2a2a] text-neutral-200 hover:text-white cursor-pointer transition-colors flex items-center justify-center"
                    } else {
                        "p-1.5 rounded-lg bg-transparent border border-transparent hover:border-[#262626] text-neutral-500 hover:text-white cursor-pointer transition-colors flex items-center justify-center"
                    },
                    title: if show_sidebar { "Collapse Projects Sidebar" } else { "Expand Projects Sidebar" },
                    onclick: move |_| {
                        let cur = state.read().show_sidebar;
                        state.write().show_sidebar = !cur;
                    },
                    span { class: "ui-icon icon-sidebar text-sm" }
                }
            }

            // Center: Active Project Pill / Open Project trigger
            div { class: "flex items-center",
                if let Some(ref proj) = active_project {
                    div {
                        class: "px-3 py-1 rounded-lg bg-[#161616] border border-[#262626] text-xs font-mono text-neutral-300 flex items-center gap-1.5 shadow-sm cursor-pointer hover:border-neutral-700 transition-colors",
                        title: "{proj.path.display()}",
                        onclick: move |_| {
                            pick_and_open_project(state);
                        },
                        span { "{proj.name}" }
                        span { class: "text-neutral-500 text-[10px]", "▾" }
                    }
                } else {
                    button {
                        class: "px-3 py-1 rounded-lg bg-[#161616] hover:bg-[#202020] border border-[#262626] hover:border-neutral-600 text-xs font-mono text-neutral-400 hover:text-white flex items-center gap-1.5 shadow-sm cursor-pointer transition-all active:scale-95",
                        onclick: move |_| {
                            pick_and_open_project(state);
                        },
                        span { "+ Open Project" }
                        span { class: "text-neutral-500 text-[10px]", "▾" }
                    }
                }
            }


            // Right: Update button (when available), Config link & Terminal/Pods toggles
            div { class: "flex items-center gap-2 text-xs font-sans",
                {
                    let mut update_error = use_signal(|| Option::<String>::None);
                    let mut update_status = use_signal(|| Option::<String>::None);
                    rsx! {
                        if let Some(err) = update_error.read().as_ref() {
                            span {
                                class: "px-2 py-1 rounded-lg bg-rose-950/50 border border-rose-800/50 text-rose-300 text-[11px] font-mono max-w-xs truncate",
                                title: "{err}",
                                "{err}"
                            }
                        } else if let Some(status) = update_status.read().as_ref() {
                            span {
                                class: "px-2 py-1 rounded-lg bg-emerald-950/50 border border-emerald-800/50 text-emerald-300 text-[11px] font-mono",
                                "{status}"
                            }
                        }

                        if current_state.available_ide_update.is_some() {
                            {
                                let is_updating = current_state.is_updating_ide;
                                rsx! {
                                    button {
                                        class: "px-2.5 py-1 rounded-lg bg-[#141414] hover:bg-[#1f1f1f] border border-emerald-500/50 text-neutral-200 font-medium cursor-pointer transition-colors disabled:opacity-50 flex items-center gap-1.5",
                                        disabled: is_updating,
                                        onclick: move |_| {
                                            state.write().is_updating_ide = true;
                                            update_error.set(None);
                                            update_status.set(Some("Downloading update...".to_string()));
                                            spawn(async move {
                                                let (tx, rx) = tokio::sync::oneshot::channel();
                                                let spawn_res = std::thread::Builder::new()
                                                    .name("uneven-ide-updater".to_string())
                                                    .spawn(move || {
                                                        let outcome = tokio::runtime::Builder::new_current_thread()
                                                            .enable_all()
                                                            .build()
                                                            .map_err(|_| {
                                                                uneven_core::UnevenError::ConfigError(
                                                                    "[UE-01999999] Update runtime init failed.".to_string(),
                                                                )
                                                            })
                                                            .and_then(|rt| {
                                                                rt.block_on(
                                                                    uneven_core::application::UpdateService::apply_ide_update(),
                                                                )
                                                            });
                                                        let _ = tx.send(outcome);
                                                    });

                                                let res = match spawn_res {
                                                    Ok(_) => rx.await.unwrap_or_else(|_| {
                                                        Err(uneven_core::UnevenError::ConfigError(
                                                            "[UE-01999999] Update task failed.".to_string(),
                                                        ))
                                                    }),
                                                    Err(_) => Err(uneven_core::UnevenError::ConfigError(
                                                        "[UE-01999999] Failed to spawn updater thread.".to_string(),
                                                    )),
                                                };

                                                match res {
                                                    Ok(outcome) => {
                                                        state.write().available_ide_update = None;
                                                        update_status.set(Some(outcome.message.clone()));
                                                        state.write().push_message(
                                                            crate::state::MessageRole::Assistant,
                                                            outcome.message,
                                                            Vec::new(),
                                                        );
                                                        if outcome.should_exit {
                                                            uneven_core::infrastructure::llm::inference::interrupt_inference();
                                                            uneven_core::infrastructure::llm::unload_local_model().await;
                                                            tokio::time::sleep(std::time::Duration::from_millis(350)).await;
                                                            std::process::exit(0);
                                                        }
                                                    }
                                                    Err(e) => {
                                                        let msg = uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string());
                                                        update_status.set(None);
                                                        update_error.set(Some(msg.clone()));
                                                        state.write().push_message(
                                                            crate::state::MessageRole::Assistant,
                                                            msg,
                                                            Vec::new(),
                                                        );
                                                    }
                                                }
                                                state.write().is_updating_ide = false;
                                            });
                                        },
                                        if is_updating {
                                            span { class: "w-2.5 h-2.5 rounded-full border-[1.5px] border-emerald-300/30 border-t-emerald-300 animate-spin" }
                                            span { "Updating..." }
                                        } else {
                                            span { class: "w-2 h-2 rounded-full bg-emerald-400 animate-pulse" }
                                            span { "update available" }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                {
                    let route = use_route::<Route>();
                    let is_settings = route == Route::SettingsPage {};
                    let is_help = route == Route::HelpPage {};
                    rsx! {
                        Link {
                            to: if is_settings { Route::CockpitPage {} } else { Route::SettingsPage {} },
                            class: if is_settings {
                                "px-2.5 py-1 text-white bg-[#1f1f1f] border border-[#303030] rounded-lg transition-colors font-medium cursor-pointer"
                            } else {
                                "px-2.5 py-1 text-neutral-400 hover:text-white transition-colors font-medium cursor-pointer"
                            },
                            "Config"
                        }
                        Link {
                            to: if is_help { Route::CockpitPage {} } else { Route::HelpPage {} },
                            class: if is_help {
                                "px-2.5 py-1 text-white bg-[#1f1f1f] border border-[#303030] rounded-lg transition-colors font-medium cursor-pointer"
                            } else {
                                "px-2.5 py-1 text-neutral-400 hover:text-white transition-colors font-medium cursor-pointer"
                            },
                            "Help"
                        }
                    }
                }

                button {
                    class: if show_terminal {
                        "px-2.5 py-1 rounded-lg bg-[#222222] border border-[#383838] text-emerald-400 font-medium transition-all shadow-sm flex items-center gap-1.5 cursor-pointer font-mono"
                    } else {
                        "px-2.5 py-1 rounded-lg bg-transparent border border-transparent hover:border-[#262626] text-neutral-400 hover:text-white transition-all flex items-center gap-1.5 cursor-pointer font-mono"
                    },
                    title: "Toggle Integrated Terminal",
                    onclick: move |_| {
                        let cur = state.read().show_terminal;
                        state.write().show_terminal = !cur;
                    },
                    span { class: "ui-icon icon-terminal text-xs" }
                    span { "Terminal" }
                }

                button {
                    class: if show_git_panel {
                        "px-2.5 py-1 rounded-lg bg-[#222222] border border-[#383838] text-cyan-400 font-medium transition-all shadow-sm flex items-center gap-1.5 cursor-pointer font-mono"
                    } else {
                        "px-2.5 py-1 rounded-lg bg-transparent border border-transparent hover:border-[#262626] text-neutral-400 hover:text-white transition-all flex items-center gap-1.5 cursor-pointer font-mono"
                    },
                    title: "Toggle Git & GitHub Panel",
                    onclick: move |_| {
                        let cur = state.read().show_git_panel;
                        state.write().show_git_panel = !cur;
                    },
                    span { class: "ui-icon icon-git-branch text-xs" }
                    span { "Git" }
                }

                button {
                    class: if show_pods {
                        "px-3 py-1 rounded-lg bg-[#222222] border border-[#383838] text-white font-medium transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                    } else {
                        "px-3 py-1 rounded-lg bg-transparent border border-transparent hover:border-[#262626] text-neutral-400 hover:text-white transition-all flex items-center gap-1.5 cursor-pointer"
                    },
                    onclick: move |_| {
                        let cur = state.read().show_pods;
                        state.write().show_pods = !cur;
                    },
                    span { "Pods" }
                }
            }
        }
    }
}
