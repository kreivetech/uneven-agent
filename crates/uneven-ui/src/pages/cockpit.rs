use crate::components::{MessageBubble, PatchViewer, PodFlow, PromptInput, ThinkStepper};
use crate::state::AppState;
use dioxus::prelude::*;

#[component]
pub fn CockpitPage() -> Element {
    let state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let messages = current_state.active_messages();
    let show_pods = current_state.show_pods;
    let has_pending_patch = current_state.pending_patch.is_some();

    rsx! {
        div { class: "flex-1 flex flex-col bg-[#0a0a0a] overflow-hidden select-none px-4 md:px-8",
            // Central Conversation & Execution Column
            div { class: "max-w-4xl mx-auto w-full flex-1 flex flex-col min-h-0 pt-4",
                // Thinking & Reasoning Stepper
                ThinkStepper {}

                // Scrollable Conversation Area
                div { class: "flex-1 overflow-y-auto pr-1 flex flex-col min-h-0 mb-3 scrollbar-none",
                    if messages.is_empty() {
                        div { class: "flex-1 flex flex-col items-center justify-center text-center p-8 my-auto select-none opacity-40",
                            div { class: "w-10 h-10 rounded-full border border-neutral-700 flex items-center justify-center mb-3 text-neutral-400 font-mono text-base",
                                "◈"
                            }
                            h2 { class: "text-sm font-medium text-neutral-300 mb-1 tracking-tight font-sans",
                                "Uneven Studio"
                            }
                            p { class: "text-xs text-neutral-500 max-w-xs font-mono",
                                "Autonomous engineering agents ready."
                            }
                        }
                    } else {
                        for msg in messages {
                            MessageBubble { key: "{msg.id}", message: msg }
                        }
                    }
                }

                // Pending Patch Inspector (Surfaces when Think loop generates diffs)
                if has_pending_patch {
                    div { class: "mb-3 max-h-80 overflow-y-auto",
                        PatchViewer {}
                    }
                }

                // Pods Flow Row (Visible only when 'Pods' toggle in header is active)
                if show_pods {
                    div { class: "mb-2",
                        PodFlow {}
                    }
                }

                // Centralized Prompt Cockpit Bar
                PromptInput {}
            }
        }
    }
}

