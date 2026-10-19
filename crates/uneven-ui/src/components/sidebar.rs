use crate::state::AppState;
use dioxus::prelude::*;

#[component]
pub fn Sidebar() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let active_proj = state.read().active_project.clone();
    let projects = state.read().projects.clone();
    let sessions = state.read().sessions.clone();
    let active_session = state.read().active_session.clone();

    rsx! {
        aside { class: "w-56 bg-[#0e0e0e] border-r border-[#1c1c1c] flex flex-col justify-between select-none overflow-hidden shrink-0",
            div { class: "p-3 flex flex-col gap-4 overflow-y-auto",
                // + New Project button
                button {
                    class: "w-full py-2 px-3 rounded-xl border border-[#262626] bg-[#141414] hover:bg-[#1a1a1a] hover:border-[#333333] text-neutral-200 text-xs font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm",
                    onclick: move |_| {
                        // Creates a new dummy project or triggers project dialog
                        let new_name = format!("project_{}", state.read().projects.len() + 1);
                        let mut s = state.write();
                        s.projects.push(new_name.clone());
                        s.active_project = new_name;
                    },
                    span { class: "text-neutral-400 text-sm", "+" }
                    span { "New Project" }
                }

                // Projects section
                div { class: "flex flex-col gap-1.5",
                    div { class: "px-2 py-1 text-[11px] font-semibold tracking-wider text-neutral-500 uppercase font-sans",
                        "Projects"
                    }

                    div { class: "flex flex-col gap-1",
                        for proj in projects {
                            {
                                let is_active = proj == active_proj;
                                let proj_name = proj.clone();
                                let proj_name_click = proj.clone();

                                rsx! {
                                    div { key: "{proj}", class: "flex flex-col",
                                        // Project item
                                        button {
                                            class: if is_active {
                                                "w-full text-left px-2.5 py-1.5 rounded-lg bg-[#1a1a1a] border border-[#2c2c2c] text-white text-xs font-mono font-medium transition-colors flex items-center justify-between cursor-pointer"
                                            } else {
                                                "w-full text-left px-2.5 py-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-[#141414] text-xs font-mono transition-colors flex items-center justify-between cursor-pointer"
                                            },
                                            onclick: move |_| {
                                                state.write().active_project = proj_name_click.clone();
                                            },
                                            span { class: "truncate", "{proj_name}" }
                                        }

                                        // Sub-items (sessions) only shown for active project
                                        if is_active {
                                            div { class: "flex flex-col pl-4 pt-1 pb-1 gap-0.5",
                                                for sess in &sessions {
                                                    {
                                                        let is_sess_active = sess == &active_session;
                                                        let sess_name = sess.clone();
                                                        let sess_click = sess.clone();

                                                        rsx! {
                                                            button {
                                                                key: "{sess}",
                                                                class: if is_sess_active {
                                                                    "w-full text-left px-2 py-1 rounded text-[11px] font-mono text-neutral-200 bg-[#222222] transition-colors flex items-center gap-1.5 cursor-pointer"
                                                                } else {
                                                                    "w-full text-left px-2 py-1 rounded text-[11px] font-mono text-neutral-500 hover:text-neutral-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                                                                },
                                                                onclick: move |_| {
                                                                    state.write().active_session = sess_click.clone();
                                                                },
                                                                span { class: "text-[8px] text-neutral-600", "•" }
                                                                span { "{sess_name}" }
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
            }

            // Bottom subtle branding / engine state
            div { class: "p-3 border-t border-[#1c1c1c] text-[10px] text-neutral-500 font-mono flex items-center justify-between",
                span { "Uneven Core" }
                span { class: "w-1.5 h-1.5 rounded-full bg-emerald-500" }
            }
        }
    }
}
