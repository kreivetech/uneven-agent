use crate::components::{MessageBubble, PatchViewer, PodFlow, PromptInput, ThinkStepper};
use crate::state::AppState;
use dioxus::prelude::*;

#[component]
pub fn CockpitPage() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let messages = current_state.active_messages();
    let active_pod = current_state.active_pod().cloned();

    rsx! {
        div { class: "flex-1 flex flex-col bg-neutral-950 p-4 md:p-6 overflow-hidden select-none",
            // Header Bar
            div { class: "flex items-center justify-between border-b border-neutral-800 pb-3 mb-3",
                div {
                    h1 { class: "text-lg font-bold tracking-tight text-neutral-100 flex items-center gap-2",
                        span { class: "w-2.5 h-2.5 rounded-full bg-cyan-500 animate-pulse" }
                        "Engineering Cockpit"
                    }
                    p { class: "text-xs text-neutral-400 mt-0.5",
                        "Multi-turn self-reflective thinking engine, connected Pods pipeline & autonomous executor."
                    }
                }
                div { class: "flex items-center gap-3",
                    span { class: "px-2.5 py-1 text-xs font-mono font-medium rounded border border-neutral-800 bg-neutral-900 text-neutral-300",
                        "Actor-Critic v2 • Pods"
                    }
                }
            }

            // Pods Pipeline Graph (Visual Workstreams connected across the project)
            PodFlow {}

            // Main Workspace Layout
            div { class: "flex-1 grid grid-cols-1 lg:grid-cols-3 gap-6 min-h-0 overflow-hidden",
                // Left 2 cols: Chat & Reasoning Stream
                div { class: "lg:col-span-2 flex flex-col min-h-0 overflow-hidden",
                    // Active Context Breadcrumb Banner
                    div { class: "flex items-center justify-between px-3 py-1.5 mb-2 bg-neutral-900/60 border border-neutral-800 rounded-lg text-xs",
                        if let Some(ref pod) = active_pod {
                            div { class: "flex items-center gap-2",
                                span { class: "text-neutral-500 font-mono", "Context:" }
                                button {
                                    class: "text-neutral-400 hover:text-neutral-200 transition-colors flex items-center gap-1",
                                    onclick: move |_| state.write().active_pod_id = None,
                                    "🌐 Master"
                                }
                                span { class: "text-neutral-600", "/" }
                                span { class: "text-cyan-300 font-semibold flex items-center gap-1",
                                    span { "{pod.category.icon()}" }
                                    "{pod.title}"
                                }
                                span { class: "text-[10px] px-1.5 py-0.2 rounded bg-neutral-800 text-neutral-400 font-mono",
                                    "Prime: {pod.prime_name}"
                                }
                            }

                            button {
                                class: "text-[11px] px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 transition-colors border border-neutral-700",
                                onclick: move |_| state.write().active_pod_id = None,
                                "← Back to Master Chat"
                            }
                        } else {
                            div { class: "flex items-center gap-2",
                                span { class: "text-neutral-500 font-mono", "Context:" }
                                span { class: "text-neutral-200 font-semibold flex items-center gap-1.5",
                                    span { class: "w-2 h-2 rounded-full bg-cyan-400" }
                                    "🌐 Master Agent Cockpit"
                                }
                                span { class: "text-neutral-500 text-[11px]",
                                    "Global orchestration & delegation to connected Pods"
                                }
                            }

                            span { class: "text-[11px] text-neutral-500 font-mono",
                                "Single-Command Lock Active"
                            }
                        }
                    }

                    // Stepper Indicator (visible when thinking or when result is ready)
                    ThinkStepper {}

                    // Message Stream Area (Scrollable)
                    div { class: "flex-1 overflow-y-auto pr-2 flex flex-col gap-2 min-h-0 mb-4",
                        if messages.is_empty() {
                            if let Some(ref pod) = active_pod {
                                div { class: "flex-1 flex flex-col items-center justify-center text-center p-6 my-auto text-neutral-500",
                                    div { class: "w-12 h-12 rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center mb-3 text-cyan-400 font-mono font-bold text-lg",
                                        "{pod.category.icon()}"
                                    }
                                    h2 { class: "text-sm font-semibold text-neutral-200 mb-1",
                                        "Channel: {pod.title}"
                                    }
                                    p { class: "text-xs text-neutral-400 max-w-sm mb-2",
                                        "Prime: {pod.prime_name}. {pod.prime_role}"
                                    }
                                    if !pod.target_files.is_empty() {
                                        div { class: "flex items-center gap-1 justify-center flex-wrap text-[11px] font-mono text-neutral-400",
                                            span { "Target files:" }
                                            for f in &pod.target_files {
                                                span {
                                                    key: "{f}",
                                                    class: "px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-300",
                                                    "{f}"
                                                }
                                            }
                                        }
                                    }
                                }
                            } else {
                                div { class: "flex-1 flex flex-col items-center justify-center text-center p-6 my-auto text-neutral-500",
                                    div { class: "w-12 h-12 rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center mb-3 text-cyan-400 font-mono font-bold text-lg",
                                        "◈"
                                    }
                                    h2 { class: "text-sm font-semibold text-neutral-200 mb-1",
                                        "Master Agent Ready"
                                    }
                                    p { class: "text-xs text-neutral-400 max-w-sm",
                                        "Describe the full project goal or delegate directly to individual Pods. The engine respects host resources with anti-freeze single command queuing."
                                    }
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
