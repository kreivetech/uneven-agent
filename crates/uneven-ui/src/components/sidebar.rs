use super::file_tree::FileTree;
use crate::routes::Route;
use dioxus::prelude::*;

#[component]
pub fn Sidebar() -> Element {
    rsx! {
        aside { class: "w-64 bg-neutral-900 border-r border-neutral-800 flex flex-col justify-between select-none overflow-hidden",
            // Nav Links
            nav { class: "flex flex-col gap-1 text-xs p-3 border-b border-neutral-800/80",
                div { class: "px-2 py-0.5 text-[10px] font-semibold tracking-wider text-neutral-500 uppercase",
                    "Views"
                }
                Link {
                    to: Route::CockpitPage {},
                    class: "flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-neutral-300 hover:text-white hover:bg-neutral-800 transition-colors font-medium",
                    span { "⚡" }
                    span { "Cockpit" }
                }
                Link {
                    to: Route::HistoryPage {},
                    class: "flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors font-medium",
                    span { "⏱" }
                    span { "Thought Logs" }
                }
                Link {
                    to: Route::SettingsPage {},
                    class: "flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors font-medium",
                    span { "⚙" }
                    span { "Settings" }
                }
            }

            // Middle: File Tree Explorer
            div { class: "flex-1 flex flex-col p-3 overflow-hidden",
                FileTree {}
            }

            // Bottom Engine Status Widget
            div { class: "p-3 border-t border-neutral-800/80 bg-neutral-950/40",
                div { class: "p-2.5 bg-neutral-950 border border-neutral-800 rounded-lg text-[11px] text-neutral-400 flex flex-col gap-1 font-mono",
                    span { class: "text-neutral-500 font-sans text-[10px] uppercase font-semibold", "Engine Status" }
                    div { class: "flex items-center justify-between text-neutral-300",
                        span { "Actor-Critic" }
                        span { class: "text-emerald-400 font-bold", "Ready" }
                    }
                }
            }
        }
    }
}
