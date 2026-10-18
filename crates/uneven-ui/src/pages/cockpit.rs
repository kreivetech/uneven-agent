use crate::components::{MessageBubble, PatchViewer, PromptInput, ThinkStepper};
use crate::state::AppState;
use dioxus::prelude::*;

#[component]
pub fn CockpitPage() -> Element {
    let state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let messages = current_state.messages.clone();

    rsx! {
        div { class: "flex-1 flex flex-col bg-neutral-950 p-4 md:p-6 overflow-hidden select-none",
            // Header Bar
            div { class: "flex items-center justify-between border-b border-neutral-800 pb-3 mb-4",
                div {
                    h1 { class: "text-lg font-bold tracking-tight text-neutral-100 flex items-center gap-2",
                        span { class: "w-2.5 h-2.5 rounded-full bg-cyan-500 animate-pulse" }
                        "Engineering Cockpit"
                    }
                    p { class: "text-xs text-neutral-400 mt-0.5",
                        "Multi-turn self-reflective thinking engine, patch inspector & autonomous executor."
                    }
                }
                div { class: "flex items-center gap-3",
                    span { class: "px-2.5 py-1 text-xs font-mono font-medium rounded border border-neutral-800 bg-neutral-900 text-neutral-300",
                        "Actor-Critic v2"
                    }
                }
            }

            // Main Workspace Layout
            div { class: "flex-1 grid grid-cols-1 lg:grid-cols-3 gap-6 min-h-0 overflow-hidden",
                // Left 2 cols: Chat & Reasoning Stream
                div { class: "lg:col-span-2 flex flex-col min-h-0 overflow-hidden",
                    // Stepper Indicator (visible when thinking or when result is ready)
                    ThinkStepper {}

                    // Message Stream Area (Scrollable)
                    div { class: "flex-1 overflow-y-auto pr-2 flex flex-col gap-2 min-h-0 mb-4",
                        if messages.is_empty() {
                            div { class: "flex-1 flex flex-col items-center justify-center text-center p-6 my-auto text-neutral-500",
                                div { class: "w-12 h-12 rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center mb-3 text-cyan-400 font-mono font-bold text-lg",
                                    "◈"
                                }
                                h2 { class: "text-sm font-semibold text-neutral-200 mb-1",
                                    "Ready to Reason & Construct"
                                }
                                p { class: "text-xs text-neutral-400 max-w-sm",
                                    "Type your task or refactor request below. Attach workspace files if needed. The 3-turn engine will draft, audit, and synthesize surgical diffs."
                                }
                            }
                        } else {
                            for msg in messages {
                                MessageBubble { key: "{msg.id}", message: msg }
                            }
                        }
                    }

                    // Prompt Input Container (with File Attachment)
                    PromptInput {}
                }

                // Right col: Patch & Audit Inspector
                PatchViewer {}
            }
        }
    }
}
