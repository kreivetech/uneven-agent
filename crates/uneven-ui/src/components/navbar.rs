use dioxus::prelude::*;

#[component]
pub fn Navbar() -> Element {
    let root = uneven_core::infrastructure::config::loader::find_project_root(None);
    let root_str = root.file_name().and_then(|n| n.to_str()).unwrap_or("project");

    rsx! {
        header { class: "h-14 bg-neutral-900 border-b border-neutral-800 px-4 flex items-center justify-between text-neutral-200 select-none z-10",
            // Left: Logo & Project Root info
            div { class: "flex items-center gap-3",
                div { class: "flex items-center gap-2 font-mono font-bold text-sm tracking-tight",
                    span { class: "text-cyan-400 font-extrabold text-base", "⟁" }
                    span { class: "text-neutral-100", "UNEVEN" }
                    span { class: "text-[10px] px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-400 font-normal", "v2.0" }
                }
                span { class: "text-neutral-700", "/" }
                div { class: "flex items-center gap-1.5 text-xs text-neutral-400 font-mono",
                    span { class: "text-neutral-500", "📁" }
                    span { class: "font-medium text-neutral-300", "{root_str}" }
                }
            }

            // Right: Brain & Security Indicators
            div { class: "flex items-center gap-3 text-xs font-mono",
                div { class: "flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-950 border border-neutral-800 text-neutral-400",
                    span { class: "w-2 h-2 rounded-full bg-emerald-500" }
                    span { class: "text-[11px]", "Shield Active" }
                }
            }
        }
    }
}
