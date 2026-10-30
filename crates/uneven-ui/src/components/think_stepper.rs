use crate::state::AppState;
use dioxus::prelude::*;
use uneven_core::application::think_service::ThoughtPhase;

#[component]
pub fn ThinkStepper() -> Element {
    let state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let current_phase = current_state.thought_phase;

    // Only render when thinking/reasoning is actively occurring
    let phase = match current_phase {
        Some(p) => p,
        None => return rsx! {},
    };

    let step_text = match phase {
        ThoughtPhase::ResolvingContext => "Context Discovery • Scanning workspace & files",
        ThoughtPhase::Drafting => "Drafting Proposal • Generating technical blueprint",
        ThoughtPhase::Auditing => "18-Point Audit • Verifying architectural integrity",
        ThoughtPhase::VerifyingIntegrity => "Scope Guard • Verifying code & scope integrity",
        ThoughtPhase::Synthesizing => "Final Synthesis • Formulating surgical patches",
        ThoughtPhase::Completed => "Reflection loop finished",
    };

    let display_text = if let Some(ref sub) = current_state.active_subagent_info {
        sub.clone()
    } else {
        step_text.to_string()
    };

    rsx! {
        div { class: "flex items-center gap-2 mb-2 self-start px-3 py-1 rounded-full text-xs font-mono font-medium bg-[#161616] border border-[#2a2a2a] text-neutral-200 shadow-sm transition-all animate-pulse",
            // Smooth left spinner
            svg {
                class: "animate-spin w-3.5 h-3.5 text-neutral-400 shrink-0",
                xmlns: "http://www.w3.org/2000/svg",
                fill: "none",
                view_box: "0 0 24 24",
                circle {
                    class: "opacity-25",
                    cx: "12",
                    cy: "12",
                    r: "10",
                    stroke: "currentColor",
                    stroke_width: "4",
                }
                path {
                    class: "opacity-75",
                    fill: "currentColor",
                    d: "M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z",
                }
            }
            span { class: "text-neutral-300 font-sans text-xs tracking-tight", "{display_text}" }
        }
    }
}
