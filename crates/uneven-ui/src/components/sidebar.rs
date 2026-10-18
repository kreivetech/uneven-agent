use crate::routes::Route;
use dioxus::prelude::*;

#[component]
pub fn Sidebar() -> Element {
    rsx! {
        aside { class: "w-56 bg-neutral-900 border-r border-neutral-800 flex flex-col justify-between p-3 select-none",
            // Nav Links
            nav { class: "flex flex-col gap-1 text-xs",
                div { class: "px-2 py-1 text-[10px] font-semibold tracking-wider text-neutral-500 uppercase",
                    "Workspace"
                }
                Link {
                    to: Route::CockpitPage {},
                    class: "flex items-center gap-2.5 px-3 py-2 rounded-lg text-neutral-300 hover:text-white hover:bg-neutral-800 transition-colors font-medium",
                    span { "⚡" }
                    span { "Cockpit" }
                }
                Link {
                    to: Route::HistoryPage {},
                    class: "flex items-center gap-2.5 px-3 py-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors font-medium",
                    span { "⏱" }
                    span { "Thought Logs" }
                }
                Link {
                    to: Route::SettingsPage {},
                    class: "flex items-center gap-2.5 px-3 py-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors font-medium",
                    span { "⚙" }
                    span { "Settings" }
                }
            }

            // Bottom Project Summary
            div { class: "p-3 bg-neutral-950/70 border border-neutral-800/80 rounded-lg text-[11px] text-neutral-400 flex flex-col gap-1 font-mono",
                span { class: "text-neutral-500 font-sans text-[10px] uppercase font-semibold", "Engine Engine" }
                div { class: "flex items-center justify-between text-neutral-300",
                    span { "3-Turn Loop" }
                    span { class: "text-emerald-400 font-bold", "Ready" }
                }
            }
        }
    }
}
