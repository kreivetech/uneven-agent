use crate::state::AppState;
use catfive::{string, Validator};
use dioxus::prelude::*;
use uneven_core::domain::pod::{AgentPod, PodCategory, PodStatus};

#[component]
pub fn PodFlow() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let current_state = state.read();
    let pods = current_state.pods.clone();
    let active_pod_id = current_state.active_pod_id.clone();
    let mut show_create_modal = use_signal(|| false);

    rsx! {
        div { class: "w-full flex flex-col gap-2 py-2 select-none",
            // Quick Creation Modal / Input when "+" clicked
            if show_create_modal() {
                CreatePodBar {
                    on_close: move |_| show_create_modal.set(false),
                }
            }

            // Horizontal Pod Cards Row
            div { class: "flex items-center gap-3 overflow-x-auto pb-1 scrollbar-none",
                for pod in pods {
                    {
                        let is_active = active_pod_id.as_ref() == Some(&pod.id);
                        rsx! {
                            PodCard {
                                key: "{pod.id}",
                                pod: pod,
                                is_active: is_active,
                                on_select: move |id: String| {
                                    if state.read().active_pod_id.as_ref() == Some(&id) {
                                        state.write().select_pod(None);
                                    } else {
                                        state.write().select_pod(Some(id));
                                    }
                                },
                            }
                        }
                    }
                }

                // Minimalist "+" Card to Add New Pod
                button {
                    class: "w-14 h-20 rounded-xl border border-dashed border-[#262626] hover:border-neutral-500 bg-[#121212]/50 hover:bg-[#1a1a1a] text-neutral-500 hover:text-white flex items-center justify-center text-lg transition-all shrink-0 cursor-pointer shadow-sm",
                    title: "Add New Pod",
                    onclick: move |_| show_create_modal.set(!show_create_modal()),
                    "+"
                }
            }
        }
    }
}

#[component]
fn PodCard(
    pod: AgentPod,
    is_active: bool,
    on_select: EventHandler<String>,
) -> Element {
    let card_border = if is_active {
        "border-neutral-400 ring-1 ring-neutral-400/40 bg-[#1c1c1c]"
    } else {
        "border-[#262626] hover:border-[#383838] bg-[#141414] hover:bg-[#181818]"
    };

    let status_dot = match pod.status {
        PodStatus::Completed => "bg-emerald-400 shadow-sm shadow-emerald-500/60",
        PodStatus::Running => "bg-amber-400 animate-pulse shadow-sm shadow-amber-500/60",
        PodStatus::Failed => "bg-rose-500 shadow-sm shadow-rose-500/60",
        PodStatus::Pending => "bg-neutral-600",
    };

    let status_text = match pod.status {
        PodStatus::Completed => "completed",
        PodStatus::Running => "running",
        PodStatus::Failed => "failed",
        PodStatus::Pending => "pending",
    };

    let status_color = match pod.status {
        PodStatus::Completed => "text-emerald-400",
        PodStatus::Running => "text-amber-400",
        PodStatus::Failed => "text-rose-400",
        PodStatus::Pending => "text-neutral-500",
    };

    let pod_id = pod.id.clone();

    rsx! {
        div {
            class: "w-52 h-20 p-3 rounded-xl border {card_border} transition-all duration-150 flex flex-col justify-between shrink-0 cursor-pointer shadow-sm",
            onclick: move |_| on_select.call(pod_id.clone()),

            // Top Row: Title on Left, Status Dot on Right
            div { class: "flex items-center justify-between gap-2",
                span { class: "text-xs font-semibold text-neutral-100 truncate tracking-tight font-sans",
                    "{pod.title}"
                }
                span { class: "w-2.5 h-2.5 rounded-full shrink-0 {status_dot}" }
            }

            // Bottom Row: Task Count on Left, Status Text on Right
            div { class: "flex items-center justify-between text-[11px] font-mono",
                span { class: "text-neutral-400",
                    "{pod.completed_tasks:02}/{pod.total_tasks:02} tasks"
                }
                span { class: "text-[10px] font-medium {status_color}",
                    "{status_text}"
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

    let handle_create = move |_| {
        let t = title();
        let title_val = string().min(2).max(64);
        if title_val.validate(t.trim()).is_err() {
            return;
        }

        let new_pod = AgentPod {
            id: format!("pod-{}", uuid::Uuid::new_v4().to_string().chars().take(8).collect::<String>()),
            category: PodCategory::Custom("Custom".to_string()),
            title: t.trim().to_string(),
            instructions: "Autonomously coordinate specialized engineering subtasks.".to_string(),
            prime_name: format!("{} Prime", t.trim()),
            prime_role: if prime_role().trim().is_empty() {
                "Domain Technical Specialist".to_string()
            } else {
                prime_role().trim().to_string()
            },
            dependencies: Vec::new(),
            target_files: Vec::new(),
            status: PodStatus::Pending,
            completed_tasks: 0,
            total_tasks: 3,
            multi_agent_enabled: false,
            last_handoff: None,
        };

        state.write().pods.push(new_pod);
        if let Some(ref root) = state.read().project_root {
            let _ = AgentPod::save_project_pods(root, &state.read().pods);
        }
        on_close.call(());
    };

    rsx! {
        div { class: "p-3 rounded-xl bg-[#141414] border border-[#2a2a2a] flex flex-wrap items-center gap-2 mb-2 text-xs",
            span { class: "font-semibold text-neutral-300", "New Pod:" }
            input {
                class: "flex-1 min-w-[150px] bg-[#0c0c0c] border border-[#262626] rounded-lg px-2.5 py-1 text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-neutral-400 font-mono text-xs",
                placeholder: "Pod Title (e.g. Auth & Security)",
                value: "{title}",
                oninput: move |e| title.set(e.value()),
            }
            input {
                class: "flex-1 min-w-[150px] bg-[#0c0c0c] border border-[#262626] rounded-lg px-2.5 py-1 text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-neutral-400 font-mono text-xs",
                placeholder: "Role (e.g. Lead Security Architect)",
                value: "{prime_role}",
                oninput: move |e| prime_role.set(e.value()),
            }
            button {
                class: "px-3 py-1 rounded-lg bg-neutral-200 hover:bg-white text-black font-semibold text-xs transition-colors cursor-pointer",
                onclick: handle_create,
                "Create"
            }
            button {
                class: "px-2 py-1 text-neutral-500 hover:text-neutral-300 text-xs transition-colors cursor-pointer",
                onclick: move |_| on_close.call(()),
                "Cancel"
            }
        }
    }
}
