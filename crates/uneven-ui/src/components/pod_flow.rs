use crate::state::AppState;
use dioxus::prelude::*;
use uneven_core::domain::pod::{AgentPod, PodCategory, PodStatus};

#[component]
pub fn PodFlow() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let pods = current_state.pods.clone();
    let active_pod_id = current_state.active_pod_id.clone();
    let mut show_create_modal = use_signal(|| false);

    let pods_len = pods.len();

    rsx! {
        div { class: "border-b border-neutral-800/80 bg-neutral-900/40 backdrop-blur px-4 py-3 mb-3 rounded-lg border",
            // Section Header
            div { class: "flex items-center justify-between mb-2.5",
                div { class: "flex items-center gap-2",
                    span { class: "text-sm font-semibold tracking-tight text-neutral-200 flex items-center gap-1.5",
                        span { class: "text-cyan-400 font-mono text-xs", "⬡" }
                        "Uneven Pods Pipeline"
                    }
                    span { class: "text-[11px] px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-400 font-mono",
                        "{pods.len()} Connected Stages"
                    }
                }

                div { class: "flex items-center gap-2",
                    if active_pod_id.is_some() {
                        button {
                            class: "text-xs px-2.5 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 flex items-center gap-1.5 transition-colors border border-neutral-700",
                            onclick: move |_| {
                                state.write().active_pod_id = None;
                            },
                            span { "←" }
                            "Return to Master Chat"
                        }
                    }

                    button {
                        class: "text-xs px-2.5 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-700/50 flex items-center gap-1 transition-colors",
                        onclick: move |_| {
                            show_create_modal.set(!show_create_modal());
                        },
                        span { "+" }
                        "New Pod"
                    }
                }
            }

            // Optional Quick Creation Bar
            if show_create_modal() {
                CreatePodBar {
                    on_close: move |_| show_create_modal.set(false),
                }
            }

            // Flow Cards Grid / Horizontal Pipeline
            div { class: "flex items-center gap-3 overflow-x-auto pb-1 pt-1 scrollbar-thin scrollbar-thumb-neutral-800",
                for (idx, pod) in pods.into_iter().enumerate() {
                    {
                        let is_active = active_pod_id.as_ref() == Some(&pod.id);
                        let is_last = idx + 1 == pods_len;

                        rsx! {
                            PodCard {
                                key: "{pod.id}",
                                pod: pod,
                                is_active: is_active,
                                is_last: is_last,
                                on_select: move |id: String| {
                                    if state.read().active_pod_id.as_ref() == Some(&id) {
                                        state.write().active_pod_id = None;
                                    } else {
                                        state.write().active_pod_id = Some(id);
                                    }
                                },
                                on_toggle_multi: move |id: String| {
                                    let mut s = state.write();
                                    if let Some(p) = s.pods.iter_mut().find(|p| p.id == id) {
                                        p.multi_agent_enabled = !p.multi_agent_enabled;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

#[component]
fn PodCard(
    pod: AgentPod,
    is_active: bool,
    is_last: bool,
    on_select: EventHandler<String>,
    on_toggle_multi: EventHandler<String>,
) -> Element {
    let card_border = if is_active {
        "border-cyan-500 bg-neutral-900 shadow-lg shadow-cyan-950/30 ring-1 ring-cyan-500/50"
    } else {
        "border-neutral-800 hover:border-neutral-700 bg-neutral-900/70"
    };

    let status_badge = pod.status.badge_class();
    let status_text = pod.status.label();
    let cat_icon = pod.category.icon();
    let pod_id = pod.id.clone();
    let pod_id_multi = pod.id.clone();

    rsx! {
        div { class: "flex items-center shrink-0",
            div { class: "w-72 p-3 rounded-lg border {card_border} flex flex-col gap-2 transition-all duration-150",
                // Top row: Icon, Title & Status
                div { class: "flex items-start justify-between gap-1",
                    div { class: "flex items-center gap-1.5 min-w-0",
                        span { class: "text-base", "{cat_icon}" }
                        span { class: "text-xs font-semibold text-neutral-100 truncate",
                            "{pod.title}"
                        }
                    }
                    span { class: "text-[10px] px-1.5 py-0.5 rounded border font-mono shrink-0 {status_badge}",
                        "{status_text}"
                    }
                }

                // Prime info & instructions
                div { class: "bg-neutral-950/60 p-2 rounded border border-neutral-800/60 flex flex-col gap-1",
                    div { class: "flex items-center justify-between text-[11px]",
                        span { class: "text-neutral-400 font-medium", "🧠 {pod.prime_name}" }
                        span { class: "text-[10px] text-neutral-500 font-mono",
                            "{pod.completed_tasks}/{pod.total_tasks} tasks"
                        }
                    }
                    p { class: "text-[10px] text-neutral-400 line-clamp-1 italic",
                        "{pod.prime_role}"
                    }
                }

                // Scoped Files
                if !pod.target_files.is_empty() {
                    div { class: "flex items-center gap-1 flex-wrap",
                        for file in &pod.target_files {
                            span {
                                key: "{file}",
                                class: "text-[10px] font-mono px-1.5 py-0.2 rounded bg-neutral-800 text-neutral-400 border border-neutral-700/60",
                                "{file}"
                            }
                        }
                    }
                }

                // Actions row: Toggle Multi-Agent & Open Card
                div { class: "flex items-center justify-between pt-1 border-t border-neutral-800/60",
                    button {
                        class: if pod.multi_agent_enabled {
                            "text-[10px] px-2 py-0.5 rounded font-mono font-medium bg-cyan-950 text-cyan-300 border border-cyan-800 transition-colors"
                        } else {
                            "text-[10px] px-2 py-0.5 rounded font-mono font-medium bg-neutral-800 text-neutral-400 border border-neutral-700 hover:text-neutral-200 transition-colors"
                        },
                        title: "Toggle Subagents delegation for this Pod Prime",
                        onclick: move |_| on_toggle_multi.call(pod_id_multi.clone()),
                        if pod.multi_agent_enabled { "🤖 Multi-Agent: On" } else { "🤖 Multi-Agent: Off" }
                    }

                    button {
                        class: if is_active {
                            "text-[11px] font-medium px-2.5 py-0.5 rounded bg-cyan-500 text-neutral-950 font-semibold shadow transition-all"
                        } else {
                            "text-[11px] font-medium px-2.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 transition-colors border border-neutral-700"
                        },
                        onclick: move |_| on_select.call(pod_id.clone()),
                        if is_active { "Chatting ✓" } else { "Open Pod 💬" }
                    }
                }
            }

            // Connection Arrow to next dependent Pod
            if !is_last {
                div { class: "px-2 flex items-center text-neutral-600 font-mono text-sm select-none",
                    span { class: "text-neutral-600", "──►" }
                }
            }
        }
    }
}

#[component]
fn CreatePodBar(on_close: EventHandler<()>) -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let mut title = use_signal(|| String::new());
    let mut prime_role = use_signal(|| String::new());
    let mut target_files = use_signal(|| String::new());

    let handle_create = move |_| {
        let t = title();
        if t.trim().is_empty() {
            return;
        }

        let new_id = format!("pod-{}", uuid::Uuid::new_v4().to_string()[..8].to_string());
        let files: Vec<String> = target_files()
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        let new_pod = AgentPod {
            id: new_id,
            title: t,
            category: PodCategory::Custom("Custom".to_string()),
            status: PodStatus::Pending,
            prime_name: "Specialist Prime".to_string(),
            prime_role: if prime_role().is_empty() {
                "Domain-specific engineering specialist.".to_string()
            } else {
                prime_role()
            },
            instructions: "Execute domain tasks with high fidelity and surgical precision.".to_string(),
            dependencies: Vec::new(),
            target_files: files,
            multi_agent_enabled: true,
            completed_tasks: 0,
            total_tasks: 1,
        };

        state.write().pods.push(new_pod);
        on_close.call(());
    };

    rsx! {
        div { class: "mb-3 p-3 rounded-lg bg-neutral-950 border border-neutral-800 flex flex-col gap-2",
            div { class: "flex items-center justify-between",
                span { class: "text-xs font-semibold text-neutral-200", "Add New Connected Pod" }
                button {
                    class: "text-neutral-500 hover:text-neutral-300 text-xs",
                    onclick: move |_| on_close.call(()),
                    "✕"
                }
            }
            div { class: "grid grid-cols-1 md:grid-cols-3 gap-2",
                input {
                    class: "px-2.5 py-1 text-xs rounded bg-neutral-900 border border-neutral-800 text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-cyan-500",
                    placeholder: "Pod Title (e.g. Auth & Security)",
                    value: "{title}",
                    oninput: move |e| title.set(e.value())
                }
                input {
                    class: "px-2.5 py-1 text-xs rounded bg-neutral-900 border border-neutral-800 text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-cyan-500",
                    placeholder: "Prime Role / Objective",
                    value: "{prime_role}",
                    oninput: move |e| prime_role.set(e.value())
                }
                input {
                    class: "px-2.5 py-1 text-xs rounded bg-neutral-900 border border-neutral-800 text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-cyan-500",
                    placeholder: "Target files (e.g. src/auth.rs, config.rs)",
                    value: "{target_files}",
                    oninput: move |e| target_files.set(e.value())
                }
            }
            div { class: "flex justify-end gap-2 pt-1",
                button {
                    class: "px-3 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-xs transition-colors",
                    onclick: move |_| on_close.call(()),
                    "Cancel"
                }
                button {
                    class: "px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-medium text-xs transition-colors",
                    onclick: handle_create,
                    "Create Pod"
                }
            }
        }
    }
}
