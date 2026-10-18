use dioxus::prelude::*;

#[component]
pub fn HistoryPage() -> Element {
    rsx! {
        div { class: "flex-1 flex flex-col bg-neutral-950 p-6 overflow-hidden",
            div { class: "border-b border-neutral-800 pb-4 mb-6",
                h1 { class: "text-xl font-bold tracking-tight text-neutral-100", "Thought & Audit History" }
                p { class: "text-xs text-neutral-400 mt-1", "Inspect previous reasoning runs, critic findings, and applied mutations." }
            }
            div { class: "flex-1 flex items-center justify-center text-neutral-500 text-xs",
                "No previous sessions found in current workspace."
            }
        }
    }
}
