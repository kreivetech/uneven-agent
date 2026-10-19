use crate::routes::Route;
use crate::state::AppState;
use dioxus::prelude::*;

#[component]
pub fn Navbar() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let active_project = state.read().active_project.clone();
    let show_pods = state.read().show_pods;

    rsx! {
        header { class: "h-12 bg-[#0c0c0c] border-b border-[#1c1c1c] px-4 flex items-center justify-between text-neutral-200 select-none z-10 shrink-0",
            // Left: Minimal clean logo
            div { class: "flex items-center gap-2",
                span { class: "text-white font-bold text-sm tracking-tight font-sans", "Uneven" }
            }

            // Center: Active Project Pill
            div { class: "flex items-center",
                div { class: "px-3 py-1 rounded-lg bg-[#161616] border border-[#262626] text-xs font-mono text-neutral-300 flex items-center gap-1.5 shadow-sm",
                    span { "{active_project}" }
                }
            }

            // Right: Config link & Pods toggle
            div { class: "flex items-center gap-2 text-xs font-sans",
                Link {
                    to: Route::SettingsPage {},
                    class: "px-2.5 py-1 text-neutral-400 hover:text-white transition-colors font-medium",
                    "Config"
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
