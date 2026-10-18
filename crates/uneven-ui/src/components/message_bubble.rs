use crate::state::{ChatMessage, MessageRole};
use dioxus::prelude::*;

#[component]
pub fn MessageBubble(message: ChatMessage) -> Element {
    let is_user = message.role == MessageRole::User;

    rsx! {
        div {
            class: "flex flex-col mb-4",
            class: if is_user { "items-end" } else { "items-start" },

            // Sender Label & Tag
            div { class: "flex items-center gap-2 mb-1 px-1 text-[11px] font-mono text-neutral-400 select-none",
                if is_user {
                    span { "You" }
                    span { class: "text-neutral-600", "•" }
                    span { class: "text-cyan-400", "user" }
                } else {
                    span { class: "text-cyan-400 font-bold", "◈" }
                    span { class: "font-semibold text-neutral-200", "Uneven Core" }
                    span { class: "text-neutral-600", "•" }
                    span { class: "text-[10px] px-1 rounded bg-neutral-800 text-neutral-400", "Engine" }
                }
            }

            // Message Bubble Card
            div {
                class: "max-w-2xl rounded-2xl px-4 py-3 text-sm leading-relaxed",
                class: if is_user {
                    "bg-cyan-950/40 border border-cyan-800/60 text-cyan-50 shadow-sm"
                } else {
                    "bg-neutral-900 border border-neutral-800 text-neutral-200 shadow-sm"
                },

                // Attached Files Chips (if any)
                if !message.files.is_empty() {
                    div { class: "flex flex-wrap gap-1.5 mb-2.5 pb-2 border-b border-neutral-800/60",
                        for file in message.files.iter() {
                            span {
                                class: "inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono bg-neutral-950/70 border border-neutral-700/60 text-neutral-300",
                                span { "📎" }
                                span { "{file}" }
                            }
                        }
                    }
                }

                // Message Text Content
                div { class: "whitespace-pre-wrap font-sans",
                    "{message.text}"
                }
            }
        }
    }
}
