use crate::state::AppState;
use crate::utils::formatters::format_duration;
use dioxus::prelude::*;
use uneven_core::application::{LspService, TokenQuotaService};

#[component]
pub fn StatusBar() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let mut indexing_langs = use_signal(LspService::active_indexing_languages);

    use_effect(move || {
        spawn(async move {
            let mut rx = LspService::subscribe_indexing();
            while rx.changed().await.is_ok() {
                indexing_langs.set(rx.borrow().clone());
            }
        });
    });

    let current_state = state.read();

    let telemetry = &current_state.telemetry;
    let quota = TokenQuotaService::get_quota_metrics();
    let provider = if current_state.active_provider == "default" {
        "Auto (Smart Routing)"
    } else {
        &current_state.active_provider
    };
    let show_terminal = current_state.show_terminal;
    let show_git_panel = current_state.show_git_panel;
    let is_terminal_running = current_state.terminal.is_running;
    let plan_label = match current_state.license_tier.as_str() {
        "team" => "TEAM",
        "pro" => "PRO",
        _ => "FREE",
    };
    let plan_badge_class = match current_state.license_tier.as_str() {
        "team" => "px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-amber-950/60 border border-amber-700/50 text-amber-300",
        "pro" => "px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-950/60 border border-emerald-700/50 text-emerald-300",
        _ => "px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#1a1a1a] border border-[#2a2a2a] text-neutral-400",
    };

    let phase_str = match current_state.thought_phase {
        Some(uneven_core::application::think_service::ThoughtPhase::ResolvingContext) => "Context",
        Some(uneven_core::application::think_service::ThoughtPhase::Drafting) => "Drafting",
        Some(uneven_core::application::think_service::ThoughtPhase::RubberDuckingDraft) => "Reasoning",
        Some(uneven_core::application::think_service::ThoughtPhase::Auditing) => "Auditing",
        Some(uneven_core::application::think_service::ThoughtPhase::VerifyingIntegrity) => "Verifying",
        Some(uneven_core::application::think_service::ThoughtPhase::RubberDuckingSimulation) => "Simulating",
        Some(uneven_core::application::think_service::ThoughtPhase::Synthesizing) => "Synthesizing",
        Some(uneven_core::application::think_service::ThoughtPhase::Completed) => "Done",
        None => "Ready",
    };
    let subagent_info = current_state.active_subagent_info.clone();
    let indexing_label = {
        let langs = indexing_langs.read();
        (!langs.is_empty()).then(|| format!("{} indexing", langs.join(", ")))
    };

    rsx! {
        footer { class: "h-7 bg-neutral-900 border-t border-neutral-800 px-3 flex items-center justify-between text-[11px] text-neutral-400 font-mono select-none z-10",
            // Left: Engine Phase Status
            div { class: "flex items-center gap-3",
                div { class: "flex items-center gap-1.5",
                    span { class: "w-2 h-2 rounded-full",
                        class: if current_state.thought_phase.is_some() {
                            "bg-cyan-400 animate-ping"
                        } else {
                            "bg-emerald-500"
                        }
                    }
                    span { class: "text-neutral-300 font-medium", "{phase_str}" }
                    if let Some(sub) = subagent_info {
                        span { class: "text-sky-400 font-medium", "· {sub}" }
                    }
                    if let Some(idx_text) = indexing_label {
                        div { class: "flex items-center gap-1.5 ml-1.5 text-cyan-400/90 text-[10px]",
                            span { class: "w-2.5 h-2.5 rounded-full border-[1.5px] border-cyan-400/30 border-t-cyan-400 animate-spin" }
                            span { "{idx_text}" }
                        }
                    }
                }
                span { class: "text-neutral-700", "|" }
                div { class: "flex items-center gap-1",
                    span { class: "text-neutral-500", "Brain:" }
                    span { class: "text-neutral-300", "{provider}" }
                }
                span { class: "text-neutral-700", "|" }
                span { class: "{plan_badge_class}", "{plan_label}" }
                span { class: "text-neutral-700", "|" }
                button {
                    class: if show_terminal {
                        "flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#1e1e1e] border border-[#333333] text-emerald-400 font-medium text-[10px] cursor-pointer"
                    } else {
                        "flex items-center gap-1.5 px-2 py-0.5 rounded hover:bg-[#1a1a1a] text-neutral-400 hover:text-neutral-200 text-[10px] cursor-pointer transition-colors"
                    },
                    title: "Toggle Integrated Terminal",
                    onclick: move |_| {
                        let cur = state.read().show_terminal;
                        state.write().show_terminal = !cur;
                    },
                    span { class: "ui-icon icon-terminal text-[10px]" }
                    span { "Terminal" }
                    if is_terminal_running {
                        span { class: "w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse ml-0.5" }
                    }
                }
                button {
                    class: if show_git_panel {
                        "flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#1e1e1e] border border-[#333333] text-cyan-400 font-medium text-[10px] cursor-pointer"
                    } else {
                        "flex items-center gap-1.5 px-2 py-0.5 rounded hover:bg-[#1a1a1a] text-neutral-400 hover:text-neutral-200 text-[10px] cursor-pointer transition-colors"
                    },
                    title: "Toggle Git & GitHub Panel",
                    onclick: move |_| {
                        let cur = state.read().show_git_panel;
                        state.write().show_git_panel = !cur;
                    },
                    span { class: "ui-icon icon-git-branch text-[10px]" }
                    span { "Git" }
                }
            }

            // Right: Telemetry & Quota metrics
            div { class: "flex items-center gap-4 text-[10px]",
                if quota.monthly_tokens > 0 {
                    div { class: "flex items-center gap-1",
                        span { class: "text-neutral-500", "Quota:" }
                        span { class: "text-emerald-400 font-medium", "{quota.monthly_percent:.1}%" }
                    }
                    div { class: "flex items-center gap-1",
                        span { class: "text-neutral-500", "Turn (5h):" }
                        span { class: "text-neutral-300", "{quota.turn_5h_percent:.1}%" }
                    }
                }
                if quota.optimization_savings_percent > 0.0 {
                    div { class: "flex items-center gap-1 text-cyan-400",
                        span { class: "text-neutral-500", "Saved:" }
                        span { "+{quota.optimization_savings_percent:.1}%" }
                    }
                }
                if telemetry.elapsed.as_millis() > 0 {
                    div { class: "flex items-center gap-1",
                        span { class: "text-neutral-500", "Time:" }
                        span { class: "text-neutral-300", "{format_duration(telemetry.elapsed)}" }
                    }
                }
                span { class: "text-neutral-600", "•" }
                span { class: "text-neutral-500", {format!("Uneven IDE {}", env!("CARGO_PKG_VERSION"))} }
            }
        }
    }
}
