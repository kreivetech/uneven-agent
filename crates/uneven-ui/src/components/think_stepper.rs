use crate::state::AppState;
use dioxus::prelude::*;
use uneven_core::application::think_service::ThoughtPhase;

#[component]
pub fn ThinkStepper() -> Element {
    let state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let current_phase = current_state.thought_phase;
    let mut show_audit_details = use_signal(|| false);

    if current_phase.is_none() && current_state.thought_result.is_none() {
        return rsx! {};
    }

    let phase_idx = match current_phase {
        Some(ThoughtPhase::ResolvingContext) => 0,
        Some(ThoughtPhase::Drafting) => 1,
        Some(ThoughtPhase::Auditing) => 2,
        Some(ThoughtPhase::Synthesizing) => 3,
        Some(ThoughtPhase::Completed) => 4,
        None => 4,
    };

    let steps = [
        ("0", "Context Discovery", "Scanning files & need-file tags"),
        ("1", "Drafting Proposal", "Turn 1: Technical blueprint"),
        ("2", "17-Point Audit", "Turn 2: Senior Critic review"),
        ("3", "Final Synthesis", "Turn 3: Surgical patches & plan"),
    ];

    rsx! {
        div { class: "flex flex-col bg-neutral-900/90 border border-neutral-800 rounded-xl p-4 mb-4 select-none backdrop-blur-sm",
            div { class: "flex items-center justify-between pb-3 border-b border-neutral-800 mb-3",
                div { class: "flex items-center gap-2",
                    span { class: "text-cyan-400 font-mono font-bold text-sm", "◈" }
                    if let Some(ref subagent_info) = current_state.active_subagent_info {
                        span { class: "text-xs font-semibold uppercase tracking-wider text-purple-300 font-mono flex items-center gap-1.5",
                            span { "🤖" }
                            "{subagent_info}"
                        }
                    } else {
                        span { class: "text-xs font-semibold uppercase tracking-wider text-neutral-300",
                            "Think Engine • 3-Turn Reflection Loop"
                        }
                    }
                }
                if let Some(ref result) = current_state.thought_result {
                    if !result.critic_findings.is_empty() {
                        button {
                            class: "px-2.5 py-1 text-[11px] font-mono rounded bg-amber-950/60 border border-amber-800/80 text-amber-300 hover:bg-amber-900/80 transition-colors flex items-center gap-1.5",
                            onclick: move |_| show_audit_details.toggle(),
                            span { if *show_audit_details.read() { "Hide Audit Findings" } else { "View 17-Point Audit" } }
                            span { if *show_audit_details.read() { "▲" } else { "▼" } }
                        }
                    }
                }
            }

            // Stepper Indicator Grid
            div { class: "grid grid-cols-2 md:grid-cols-4 gap-2",
                for (idx, (num, title, desc)) in steps.iter().enumerate() {
                    {
                        let is_active = phase_idx == idx;
                        let is_done = phase_idx > idx;
                        let badge_text = if is_done { "✓" } else { *num };

                        rsx! {
                            div {
                                class: "flex flex-col p-2.5 rounded-lg border transition-all",
                                class: if is_active {
                                    "bg-cyan-950/40 border-cyan-500/80 text-cyan-200 ring-1 ring-cyan-500/30"
                                } else if is_done {
                                    "bg-neutral-950/60 border-emerald-900/60 text-emerald-300"
                                } else {
                                    "bg-neutral-950/40 border-neutral-800 text-neutral-500"
                                },
                                div { class: "flex items-center justify-between mb-1",
                                    span { class: "text-[10px] font-mono font-bold px-1.5 py-0.5 rounded",
                                        class: if is_active {
                                            "bg-cyan-500 text-neutral-950 animate-pulse"
                                        } else if is_done {
                                            "bg-emerald-500/20 text-emerald-400"
                                        } else {
                                            "bg-neutral-800 text-neutral-500"
                                        },
                                        "{badge_text}"
                                    }
                                    if is_active {
                                        span { class: "w-2 h-2 rounded-full bg-cyan-400 animate-ping" }
                                    }
                                }
                                span { class: "text-xs font-semibold truncate", "{title}" }
                                span { class: "text-[10px] opacity-70 truncate font-mono mt-0.5", "{desc}" }
                            }
                        }
                    }
                }
            }

            // Expandable Critic 17-Point Audit Findings Card
            if *show_audit_details.read() {
                if let Some(ref result) = current_state.thought_result {
                    div { class: "mt-4 p-4 rounded-lg bg-neutral-950 border border-amber-900/50 text-xs text-neutral-300 font-mono flex flex-col gap-2 max-h-60 overflow-y-auto",
                        div { class: "flex items-center gap-2 text-amber-400 font-bold border-b border-amber-950 pb-2",
                            span { "🛡️" }
                            span { "Pre-Flight Auditor (17-Point Integrity Verification)" }
                        }
                        pre { class: "whitespace-pre-wrap font-sans text-xs text-neutral-300 leading-relaxed",
                            "{result.critic_findings}"
                        }
                    }
                }
            }
        }
    }
}
