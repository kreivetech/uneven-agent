use crate::state::{AppState, ChatMessage, MessageRole, TelemetryData};
use dioxus::prelude::*;
use std::time::Instant;
use uneven_core::application::think_service::{execute_thought_loop, ThoughtPhase};

fn submit_prompt(
    mut state: Signal<AppState>,
    mut prompt_text: Signal<String>,
    mut attached_files: Signal<Vec<String>>,
) {
    let task = prompt_text.read().trim().to_string();
    if task.is_empty() || state.read().is_reasoning {
        return;
    }

    let files = attached_files.read().clone();
    let user_msg_id = uuid::Uuid::new_v4().to_string();

    // 1. Append user message to state
    state.write().messages.push(ChatMessage {
        id: user_msg_id,
        role: MessageRole::User,
        text: task.clone(),
        files: files.clone(),
    });
    state.write().is_reasoning = true;
    state.write().thought_phase = Some(ThoughtPhase::ResolvingContext);

    // Clear input state
    prompt_text.set(String::new());
    attached_files.set(Vec::new());

    // 2. Spawn async task to run uneven-core think loop
    spawn(async move {
        let start_time = Instant::now();
        let root = state.read().project_root.clone();

        let config_res = uneven_core::infrastructure::config::loader::load_config(&root);
        let config = match config_res {
            Ok(c) => c,
            Err(e) => {
                let err_msg = format!("Failed to load uneven.toml: {}", e);
                state.write().messages.push(ChatMessage {
                    id: uuid::Uuid::new_v4().to_string(),
                    role: MessageRole::Assistant,
                    text: err_msg,
                    files: Vec::new(),
                });
                state.write().is_reasoning = false;
                state.write().thought_phase = None;
                return;
            }
        };

        // Progress callback to update reactive Dioxus signals via thread-safe channel
        let (phase_tx, mut phase_rx) = tokio::sync::mpsc::channel::<ThoughtPhase>(16);
        let mut state_for_phase = state;
        spawn(async move {
            while let Some(phase) = phase_rx.recv().await {
                state_for_phase.write().thought_phase = Some(phase);
            }
        });

        let on_phase = move |phase: ThoughtPhase| {
            let _ = phase_tx.try_send(phase);
        };

        let think_res = execute_thought_loop(
            &task,
            &files,
            &config,
            &root,
            None,
            None,
            Some(on_phase),
        )
        .await;

        let elapsed = start_time.elapsed();

        match think_res {
            Ok(result) => {
                let final_ans = result.final_response.clone();
                let pending_patch = result.file_object.clone();

                state.write().thought_result = Some(result);
                state.write().pending_patch = pending_patch;
                state.write().telemetry = TelemetryData {
                    tokens_used: 0,
                    prompt_tokens: 0,
                    completion_tokens: 0,
                    cost: 0.0,
                    saved: 0.0,
                    elapsed,
                };

                state.write().messages.push(ChatMessage {
                    id: uuid::Uuid::new_v4().to_string(),
                    role: MessageRole::Assistant,
                    text: final_ans,
                    files: Vec::new(),
                });
            }
            Err(err) => {
                state.write().messages.push(ChatMessage {
                    id: uuid::Uuid::new_v4().to_string(),
                    role: MessageRole::Assistant,
                    text: format!("⚠️ Thought loop encountered an error: {}", err),
                    files: Vec::new(),
                });
            }
        }

        state.write().is_reasoning = false;
        state.write().thought_phase = None;
    });
}

#[component]
pub fn PromptInput() -> Element {
    let state = use_context::<Signal<AppState>>();
    let mut prompt_text = use_signal(String::new);
    let mut attached_files = use_signal(Vec::<String>::new);
    let mut file_input_active = use_signal(|| false);
    let mut new_file_path = use_signal(String::new);

    let is_busy = state.read().is_reasoning;

    rsx! {
        div { class: "flex flex-col bg-neutral-900 border border-neutral-800 rounded-xl p-3 shadow-lg select-none",
            // Attached Files Chips
            if !attached_files.read().is_empty() {
                div { class: "flex flex-wrap gap-1.5 mb-2 px-1",
                    for (idx, f) in attached_files.read().iter().enumerate() {
                        span {
                            class: "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-mono bg-cyan-950/60 border border-cyan-800/80 text-cyan-200",
                            span { "📄" }
                            span { "{f}" }
                            button {
                                class: "hover:text-red-400 font-bold ml-1 transition-colors text-[10px]",
                                onclick: move |_| {
                                    attached_files.write().remove(idx);
                                },
                                "✕"
                            }
                        }
                    }
                }
            }

            // Quick Add File Inline Bar
            if *file_input_active.read() {
                div { class: "flex items-center gap-2 mb-2 p-1.5 bg-neutral-950 border border-neutral-800 rounded-lg",
                    span { class: "text-xs text-neutral-400 pl-1", "📎" }
                    input {
                        class: "flex-1 bg-transparent text-xs text-neutral-100 placeholder-neutral-500 focus:outline-none font-mono",
                        placeholder: "Enter relative path (e.g., src/main.rs or crates/core/lib.rs)",
                        value: "{new_file_path}",
                        oninput: move |evt| new_file_path.set(evt.value()),
                        onkeydown: move |evt| {
                            if evt.key() == Key::Enter {
                                let path = new_file_path.read().trim().to_string();
                                if !path.is_empty() && !attached_files.read().contains(&path) {
                                    attached_files.write().push(path);
                                    new_file_path.set(String::new());
                                    file_input_active.set(false);
                                }
                            } else if evt.key() == Key::Escape {
                                file_input_active.set(false);
                            }
                        }
                    }
                    button {
                        class: "px-2 py-0.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-[10px] font-medium transition-colors",
                        onclick: move |_| {
                            let path = new_file_path.read().trim().to_string();
                            if !path.is_empty() && !attached_files.read().contains(&path) {
                                attached_files.write().push(path);
                                new_file_path.set(String::new());
                                file_input_active.set(false);
                            }
                        },
                        "Add"
                    }
                    button {
                        class: "px-2 py-0.5 text-neutral-400 hover:text-neutral-200 text-[10px]",
                        onclick: move |_| file_input_active.set(false),
                        "Cancel"
                    }
                }
            }

            // Main Input Row
            div { class: "flex items-center gap-2",
                // Attach File Button
                button {
                    class: "p-2 rounded-lg text-neutral-400 hover:text-cyan-300 hover:bg-neutral-800 transition-colors text-sm",
                    title: "Attach workspace file to context",
                    onclick: move |_| file_input_active.toggle(),
                    "📎"
                }

                // Text Input
                input {
                    class: "flex-1 bg-transparent border-0 px-2 py-1.5 text-sm text-neutral-100 placeholder-neutral-500 focus:outline-none font-mono",
                    placeholder: if is_busy { "Thinking and auditing in progress..." } else { "What would you like to build or refactor? (/think, /askf)..." },
                    disabled: is_busy,
                    value: "{prompt_text}",
                    oninput: move |evt| prompt_text.set(evt.value()),
                    onkeydown: move |evt| {
                        if evt.key() == Key::Enter && !evt.modifiers().contains(Modifiers::SHIFT) {
                            submit_prompt(state, prompt_text, attached_files);
                        }
                    }
                }

                // Submit Button
                button {
                    class: "px-4 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 disabled:hover:bg-cyan-600 text-white rounded-lg text-xs font-semibold tracking-wide transition-all flex items-center gap-2",
                    disabled: is_busy || prompt_text.read().trim().is_empty(),
                    onclick: move |_| submit_prompt(state, prompt_text, attached_files),
                    if is_busy {
                        span { class: "w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" }
                        span { "Thinking..." }
                    } else {
                        span { "⚡" }
                        span { "Think & Run" }
                    }
                }
            }
        }
    }
}
