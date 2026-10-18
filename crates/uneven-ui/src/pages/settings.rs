use dioxus::prelude::*;

#[component]
pub fn SettingsPage() -> Element {
    rsx! {
        div { class: "flex-1 flex flex-col bg-neutral-950 p-6 overflow-hidden",
            div { class: "border-b border-neutral-800 pb-4 mb-6",
                h1 { class: "text-xl font-bold tracking-tight text-neutral-100", "Workspace & Brain Settings" }
                p { class: "text-xs text-neutral-400 mt-1", "Configure active LLM backends, context window limits, and security guard policies." }
            }
            div { class: "flex-1 max-w-xl flex flex-col gap-4 text-xs text-neutral-300",
                div { class: "p-4 bg-neutral-900 border border-neutral-800 rounded-lg",
                    h3 { class: "text-sm font-semibold text-neutral-100 mb-2", "Active Configuration" }
                    p { class: "text-neutral-400", "Uneven automatically detects and syncs with uneven.toml located at the project root." }
                }
            }
        }
    }
}
