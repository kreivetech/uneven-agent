use crate::state::{AppState, ChatMessage, MessageRole, TelemetryData};
use dioxus::prelude::*;
use std::time::Instant;
use uneven_core::application::ask_service::execute_ask;
use uneven_core::application::intent_service::{classify_user_intent, UserIntent};
use uneven_core::application::multi_agent_service::{
    execute_multi_agent_workflow, SupervisorEvent,
};
use uneven_core::application::think_service::{execute_thought_loop, ThoughtPhase};
use uneven_core::infrastructure::llm::{ensure_local_model_files, is_local_model_downloaded};

fn submit_prompt(
    mut state: Signal<AppState>,
    mut prompt_text: Signal<String>,
    mut attached_files: Signal<Vec<String>>,
) {
    let task = prompt_text.read().trim().to_string();
    if task.is_empty()
        || state.read().is_reasoning
        || task.len() > uneven_core::infrastructure::translation::MAX_ALLOWED_PROMPT_CHARS
    {
        return;
    }

    let attached = attached_files.read().clone();
    let user_msg_id = uuid::Uuid::new_v4().to_string();

    let (task_to_run, files_to_run, is_multi_agent) = {
        let s = state.read();
        if let Some(pod) = s.active_pod() {
            let files = if attached.is_empty() {
                pod.target_files.clone()
            } else {
                attached.clone()
            };
            let enriched_task = format!(
                "[POD CONTEXT: {} (Prime: {})]\nDomain Objective: {}\n\nUser Instruction:\n{}",
                pod.title, pod.prime_name, pod.instructions, task
            );
            (enriched_task, files, pod.multi_agent_enabled || s.multi_agent_mode)
        } else {
            (task.clone(), attached.clone(), s.multi_agent_mode)
        }
    };

    // If an active pod is set, set its status to Running
    let active_pod_id_initial = state.read().active_pod_id.clone();
    if let Some(ref pid) = active_pod_id_initial {
        let mut s = state.write();
        if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
            p.status = uneven_core::domain::pod::PodStatus::Running;
        }
    }

    // 1. Append user message to active context history
    state.write().push_active_message(ChatMessage {
        id: user_msg_id,
        role: MessageRole::User,
        text: task.clone(),
        files: attached.clone(),
    });
    state.write().is_reasoning = true;
    state.write().thought_phase = Some(ThoughtPhase::ResolvingContext);

    // Clear input state
    prompt_text.set(String::new());
    attached_files.set(Vec::new());

    // 2. Spawn async task to run either multi-agent supervisor or single think loop
    spawn(async move {
        let start_time = Instant::now();
        let root = state.read().project_root.clone();

        let config_res = uneven_core::infrastructure::config::loader::load_config(&root);
        let mut config = match config_res {
            Ok(c) => c,
            Err(e) => {
                let err_msg = format!("Failed to load configuration: {}", e);
                state.write().push_active_message(ChatMessage {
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

        // Align brain configuration with currently selected model in UI state
        config.brain.provider = state.read().active_provider.clone();
        config.brain.model = state.read().active_model.clone();

        // If a local GGUF model is selected, verify/download files if missing
        if config.brain.provider == "local"
            && let Err(e) = ensure_local_model_files(&config.brain.model).await
        {
            state.write().push_active_message(ChatMessage {
                id: uuid::Uuid::new_v4().to_string(),
                role: MessageRole::Assistant,
                text: format!("⚠️ Local GGUF model download error: {}", e),
                files: Vec::new(),
            });
            state.write().is_reasoning = false;
            state.write().thought_phase = None;
            return;
        }

        // If Auto-Translate is enabled, translate user prompt to English using DuckDuckGo for token economy
        let effective_task_to_run = if state.read().auto_translate_to_en {
            uneven_core::infrastructure::translation::translate_prompt_to_english(&task_to_run).await
        } else {
            task_to_run.clone()
        };

        // Shell Intent Classification: Determine whether user prompt is a Q&A inquiry or code mutation task
        let detected_intent = classify_user_intent(&task_to_run, &config).await;

        match detected_intent {
            UserIntent::Ask => {
                // ─── Direct Ask / Q&A Pipeline (Single Turn) ──────────────
                state.write().thought_phase = Some(ThoughtPhase::ResolvingContext);

                let ask_res = execute_ask(
                    &effective_task_to_run,
                    &files_to_run,
                    &config,
                    &root,
                    None,
                    None,
                )
                .await;

                let elapsed = start_time.elapsed();

                match ask_res {
                    Ok(result) => {
                        state.write().thought_phase = None;
                        state.write().push_active_message(ChatMessage {
                            id: uuid::Uuid::new_v4().to_string(),
                            role: MessageRole::Assistant,
                            text: result.response,
                            files: Vec::new(),
                        });
                        state.write().telemetry = TelemetryData {
                            tokens_used: 0,
                            prompt_tokens: 0,
                            completion_tokens: 0,
                            cost: 0.0,
                            saved: 0.0,
                            elapsed,
                        };

                        let current_pod_id = state.read().active_pod_id.clone();
                        if let Some(ref pid) = current_pod_id {
                            let mut s = state.write();
                            if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
                                p.status = uneven_core::domain::pod::PodStatus::Completed;
                                p.completed_tasks = (p.completed_tasks + 1).min(p.total_tasks.max(1));
                            }
                        }
                    }
                    Err(err) => {
                        state.write().thought_phase = None;
                        state.write().push_active_message(ChatMessage {
                            id: uuid::Uuid::new_v4().to_string(),
                            role: MessageRole::Assistant,
                            text: format!("⚠️ Error answering question: {}", err),
                            files: Vec::new(),
                        });

                        let current_pod_id = state.read().active_pod_id.clone();
                        if let Some(ref pid) = current_pod_id {
                            let mut s = state.write();
                            if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
                                p.status = uneven_core::domain::pod::PodStatus::Failed;
                            }
                        }
                    }
                }
            }
            UserIntent::Think => {
                if is_multi_agent {
                    // ─── Multi-Agent Supervisor Pipeline ───────────────────────
                    let (event_tx, mut event_rx) = tokio::sync::mpsc::channel::<SupervisorEvent>(32);
                    let mut state_for_events = state;

                    spawn(async move {
                        while let Some(evt) = event_rx.recv().await {
                            match evt {
                                SupervisorEvent::PlanningStarted => {
                                    state_for_events.write().active_subagent_info =
                                        Some("👑 Prime: Devising Strategy".to_string());
                                    state_for_events.write().thought_phase =
                                        Some(ThoughtPhase::ResolvingContext);
                                }
                                SupervisorEvent::PlanCreated {
                                    total_subtasks,
                                    strategy,
                                    subtasks,
                                } => {
                                    let mut plan_desc = format!(
                                        "👑 **Prime Supervisor Architecture Plan**\n\n**Strategy:** {}\n\n**Delegated Pipeline ({} subtasks)**:\n",
                                        strategy, total_subtasks
                                    );
                                    for sub in subtasks {
                                        plan_desc.push_str(&format!(
                                            "- **Worker #{}**: {} (target: `{}`)\n",
                                            sub.index,
                                            sub.title,
                                            sub.target_files.join(", ")
                                        ));
                                    }
                                    state_for_events.write().push_active_message(ChatMessage {
                                        id: uuid::Uuid::new_v4().to_string(),
                                        role: MessageRole::Assistant,
                                        text: plan_desc,
                                        files: Vec::new(),
                                    });
                                }
                                SupervisorEvent::SubagentStarted {
                                    subagent_idx,
                                    total,
                                    title,
                                    ..
                                } => {
                                    state_for_events.write().active_subagent_info =
                                        Some(format!("Worker #{}/{} [{}]", subagent_idx, total, title));
                                    state_for_events.write().thought_phase =
                                        Some(ThoughtPhase::ResolvingContext);
                                }
                                SupervisorEvent::SubagentPhase { phase, .. } => {
                                    state_for_events.write().thought_phase = Some(phase);
                                }
                                SupervisorEvent::EvaluatingSubagent { subagent_idx } => {
                                    state_for_events.write().active_subagent_info =
                                        Some(format!("👑 Prime: Evaluating Worker #{}", subagent_idx));
                                    state_for_events.write().thought_phase = Some(ThoughtPhase::Auditing);
                                }
                                SupervisorEvent::SubagentCompleted {
                                    subagent_idx,
                                    patches_generated,
                                    summary,
                                } => {
                                    let report = format!(
                                        "⚙️ **Worker #{} Completed** ({} patch mutation(s)):\n\n{}",
                                        subagent_idx, patches_generated, summary
                                    );
                                    state_for_events.write().push_active_message(ChatMessage {
                                        id: uuid::Uuid::new_v4().to_string(),
                                        role: MessageRole::Assistant,
                                        text: report,
                                        files: Vec::new(),
                                    });
                                }
                                SupervisorEvent::AllCompleted {
                                    final_summary,
                                    file_object,
                                } => {
                                    state_for_events.write().pending_patch = file_object;
                                    state_for_events.write().active_subagent_info = None;
                                    state_for_events.write().thought_phase = None;
                                    state_for_events.write().push_active_message(ChatMessage {
                                        id: uuid::Uuid::new_v4().to_string(),
                                        role: MessageRole::Assistant,
                                        text: format!("🏁 **Pipeline Complete:** {}", final_summary),
                                        files: Vec::new(),
                                    });

                                    let current_pod_id = state_for_events.read().active_pod_id.clone();
                                    if let Some(ref pid) = current_pod_id {
                                        let mut s = state_for_events.write();
                                        if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
                                            p.status = uneven_core::domain::pod::PodStatus::Completed;
                                            p.completed_tasks = (p.completed_tasks + 1).min(p.total_tasks.max(1));
                                        }
                                    }
                                }
                                SupervisorEvent::Failed {
                                    subagent_idx,
                                    reason,
                                } => {
                                    let err_text = match subagent_idx {
                                        Some(idx) => {
                                            format!("⚠️ Worker #{} encountered an issue: {}", idx, reason)
                                        }
                                        None => format!("⚠️ Supervisor planning error: {}", reason),
                                    };
                                    state_for_events.write().push_active_message(ChatMessage {
                                        id: uuid::Uuid::new_v4().to_string(),
                                        role: MessageRole::Assistant,
                                        text: err_text,
                                        files: Vec::new(),
                                    });

                                    let current_pod_id = state_for_events.read().active_pod_id.clone();
                                    if let Some(ref pid) = current_pod_id {
                                        let mut s = state_for_events.write();
                                        if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
                                            p.status = uneven_core::domain::pod::PodStatus::Failed;
                                        }
                                    }
                                }
                            }
                        }
                    });

                    let on_event = move |evt: SupervisorEvent| {
                        let _ = event_tx.try_send(evt);
                    };

                    let multi_res = execute_multi_agent_workflow(
                        &effective_task_to_run,
                        &files_to_run,
                        &config,
                        &root,
                        None,
                        None,
                        Some(on_event),
                    )
                    .await;

                    let elapsed = start_time.elapsed();
                    if multi_res.is_ok() {
                        state.write().telemetry = TelemetryData {
                            tokens_used: 0,
                            prompt_tokens: 0,
                            completion_tokens: 0,
                            cost: 0.0,
                            saved: 0.0,
                            elapsed,
                        };
                    }
                } else {
                    // ─── Standard Single-Agent Think Pipeline ──────────────────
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
                        &effective_task_to_run,
                        &files_to_run,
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

                            state.write().push_active_message(ChatMessage {
                                id: uuid::Uuid::new_v4().to_string(),
                                role: MessageRole::Assistant,
                                text: final_ans,
                                files: Vec::new(),
                            });

                            let current_pod_id = state.read().active_pod_id.clone();
                            if let Some(ref pid) = current_pod_id {
                                let mut s = state.write();
                                if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
                                    p.status = uneven_core::domain::pod::PodStatus::Completed;
                                    p.completed_tasks = (p.completed_tasks + 1).min(p.total_tasks.max(1));
                                }
                            }
                        }
                        Err(err) => {
                            state.write().push_active_message(ChatMessage {
                                id: uuid::Uuid::new_v4().to_string(),
                                role: MessageRole::Assistant,
                                text: format!("⚠️ Thought loop encountered an error: {}", err),
                                files: Vec::new(),
                            });

                            let current_pod_id = state.read().active_pod_id.clone();
                            if let Some(ref pid) = current_pod_id {
                                let mut s = state.write();
                                if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
                                    p.status = uneven_core::domain::pod::PodStatus::Failed;
                                }
                            }
                        }
                    }
                }
            }
        }

        state.write().is_reasoning = false;
        state.write().thought_phase = None;
        state.write().active_subagent_info = None;
    });
}

#[component]
pub fn PromptInput() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let mut prompt_text = use_signal(String::new);
    let mut attached_files = use_signal(Vec::<String>::new);
    let mut file_input_active = use_signal(|| false);
    let mut new_file_path = use_signal(String::new);
    let mut downloading_model = use_signal(|| None::<String>);

    let is_busy = state.read().is_reasoning;
    let is_multi_agent = state.read().multi_agent_mode;
    let active_pod = state.read().active_pod().cloned();
    let current_provider = state.read().active_provider.clone();
    let current_model = state.read().active_model.clone();
    let auto_translate = state.read().auto_translate_to_en;
    let selected_val = format!("{}:{}", current_provider, current_model);

    let max_chars = uneven_core::infrastructure::translation::MAX_ALLOWED_PROMPT_CHARS;
    let char_count = prompt_text.read().len();
    let is_overflow = char_count > max_chars;
    let is_approaching_limit = char_count > (max_chars * 85 / 100);

    let placeholder_text = if is_busy {
        if is_multi_agent {
            "Prime Supervisor orchestrating multi-agent pipeline...".to_string()
        } else {
            "Thinking and auditing in progress...".to_string()
        }
    } else if downloading_model.read().is_some() {
        "Downloading local GGUF model files...".to_string()
    } else if let Some(ref pod) = active_pod {
        format!("Instruct {} for this Pod...", pod.prime_name)
    } else if is_multi_agent {
        "What complex multi-module feature would you like to build? (Prime Supervisor active)".to_string()
    } else {
        "What would you like to build or refactor? (/think, /askf)...".to_string()
    };

    rsx! {
        div { class: "flex flex-col bg-neutral-900 border border-neutral-800 rounded-xl p-3 shadow-lg select-none gap-2",
            // Header / Controls Row: Model Dropdown, Multi-Agent Toggle & File Status
            div { class: "flex items-center justify-between gap-2 border-b border-neutral-800/60 pb-2 flex-wrap",
                // Left: Model Dropdown Selector & Multi-Agent Mode Toggle
                div { class: "flex items-center gap-2 flex-wrap",
                    if let Some(ref pod) = active_pod {
                        span {
                            class: "px-2 py-0.5 text-xs font-mono rounded bg-cyan-950 text-cyan-300 border border-cyan-800 flex items-center gap-1.5",
                            span { "{pod.category.icon()}" }
                            span { class: "font-semibold", "{pod.title}" }
                            span { class: "text-cyan-400/80 text-[10px]", "• {pod.prime_name}" }
                        }
                    } else {
                        span {
                            class: "px-2 py-0.5 text-xs font-mono rounded bg-neutral-950 text-neutral-300 border border-neutral-800 flex items-center gap-1.5",
                            span { "🌐" }
                            span { "Master Agent" }
                        }
                    }

                    span { class: "text-[11px] text-neutral-400 font-mono", "Model:" }
                    select {
                        class: "px-2.5 py-1 text-xs font-mono rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-200 hover:border-neutral-700 focus:outline-none focus:border-cyan-500 cursor-pointer",
                        disabled: is_busy || downloading_model.read().is_some(),
                        value: "{selected_val}",
                        onchange: move |evt| {
                            let val = evt.value();
                            if let Some((p, m)) = val.split_once(':') {
                                let p_str = p.to_string();
                                let m_str = m.to_string();
                                state.write().active_provider = p_str.clone();
                                state.write().active_model = m_str.clone();

                                // Persist to project config.json cache
                                let root = state.read().project_root.clone();
                                if let Ok(mut cfg) = uneven_core::infrastructure::config::loader::load_config(&root) {
                                    cfg.brain.provider = p_str.clone();
                                    cfg.brain.model = m_str.clone();
                                    let _ = uneven_core::infrastructure::config::loader::save_config(&root, &cfg);
                                }

                                // Auto-download if choosing a local GGUF model that is missing
                                if p_str == "local" && !is_local_model_downloaded(&m_str) {
                                    downloading_model.set(Some(m_str.clone()));
                                    let target_model = m_str.clone();
                                    spawn(async move {
                                        match ensure_local_model_files(&target_model).await {
                                            Ok(_) => {
                                                state.write().messages.push(ChatMessage {
                                                    id: uuid::Uuid::new_v4().to_string(),
                                                    role: MessageRole::Assistant,
                                                    text: format!("✅ Local GGUF model `{}` is downloaded and ready for offline inference!", target_model),
                                                    files: Vec::new(),
                                                });
                                            }
                                            Err(e) => {
                                                state.write().messages.push(ChatMessage {
                                                    id: uuid::Uuid::new_v4().to_string(),
                                                    role: MessageRole::Assistant,
                                                    text: format!("❌ Failed to download local GGUF model `{}`: {}", target_model, e),
                                                    files: Vec::new(),
                                                });
                                            }
                                        }
                                        downloading_model.set(None);
                                    });
                                }
                            }
                        },

                        // Group 1: Google Gemini
                        optgroup { label: "── Google Gemini ──",
                            option { value: "gemini:gemini-2.5-flash", "Gemini 2.5 Flash (Default)" }
                            option { value: "gemini:gemini-3.5-flash", "Gemini 3.5 Flash" }
                            option { value: "gemini:gemini-2.5-pro", "Gemini 2.5 Pro" }
                            option { value: "gemini:gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite" }
                        }

                        // Group 2: Anthropic Claude
                        optgroup { label: "── Anthropic Claude ──",
                            option { value: "claude:claude-3-7-sonnet", "Claude 3.7 Sonnet" }
                            option { value: "claude:claude-sonnet-4-6", "Claude Sonnet 4.6" }
                            option { value: "claude:claude-opus-4-8", "Claude Opus 4.8" }
                            option { value: "claude:claude-3-5-haiku", "Claude 3.5 Haiku" }
                        }

                        // Group 3: OpenAI
                        optgroup { label: "── OpenAI ──",
                            option { value: "openai:gpt-4o", "GPT-4o" }
                            option { value: "openai:gpt-4o-mini", "GPT-4o Mini" }
                            option { value: "openai:gpt-5.5", "GPT-5.5" }
                            option { value: "openai:o3-mini", "o3-mini" }
                        }

                        // Group 4: DeepSeek Cloud
                        optgroup { label: "── DeepSeek Cloud ──",
                            option { value: "deepseek:deepseek-chat", "DeepSeek Chat (V3)" }
                            option { value: "deepseek:deepseek-reasoner", "DeepSeek Reasoner (R1)" }
                            option { value: "deepseek:deepseek-v4-flash", "DeepSeek V4 Flash" }
                            option { value: "deepseek:deepseek-v4-pro", "DeepSeek V4 Pro" }
                        }

                        // Group 5: Groq Cloud
                        optgroup { label: "── Groq Cloud ──",
                            option { value: "groq:llama-3.3-70b-versatile", "Groq Llama 3.3 70B" }
                            option { value: "groq:qwen3-32b", "Groq Qwen3 32B" }
                        }

                        // Group 6: Mistral AI
                        optgroup { label: "── Mistral AI ──",
                            option { value: "mistral:mistral-large-latest", "Mistral Large" }
                            option { value: "mistral:open-mixtral-8x22b", "Mixtral 8x22B" }
                        }

                        // Group 7: Local GGUF Engine (Candle / Offline)
                        optgroup { label: "── Local GGUF (Candle / Offline) ──",
                            option { value: "local:llama-3.2-1b-q4", "Llama 3.2 1B Q4 (Local)" }
                            option { value: "local:qwen-2.5-1.5b-q8", "Qwen 2.5 1.5B Q8 (Local)" }
                            option { value: "local:deepseek-r1-1.5b-q8", "DeepSeek-R1 1.5B Q8 (Local)" }
                            option { value: "local:gemma-3-1b-q8", "Gemma 3 1B Q8 (Local)" }
                            option { value: "local:phi-4-mini-q4", "Phi-4 Mini Q4 (Local)" }
                            option { value: "local:smollm2-135m-q4", "SmolLM2 135M Q4 (Local)" }
                        }

                        // Group 8: Ollama
                        optgroup { label: "── Ollama Local ──",
                            option { value: "ollama:llama3", "Ollama (llama3)" }
                        }
                    }

                    // Multi-Agent Supervisor Mode Toggle Button
                    button {
                        class: if is_multi_agent {
                            "px-2.5 py-1 text-xs font-mono font-medium rounded-lg bg-purple-950/70 border border-purple-700 text-purple-300 shadow-sm flex items-center gap-1.5 cursor-pointer transition-all"
                        } else {
                            "px-2.5 py-1 text-xs font-mono rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800/50 flex items-center gap-1.5 cursor-pointer transition-all"
                        },
                        disabled: is_busy,
                        title: "Toggle Prime Supervisor Multi-Agent mode",
                        onclick: move |_| {
                            let current = state.read().multi_agent_mode;
                            state.write().multi_agent_mode = !current;
                        },
                        span { class: if is_multi_agent { "text-purple-400" } else { "text-neutral-500" }, "🤖" }
                        span { "Multi-Agent" }
                        if is_multi_agent {
                            span { class: "w-1.5 h-1.5 rounded-full bg-purple-400 animate-pulse" }
                        }
                    }

                    // Auto-Translate Toggle Button (Token Economy via DuckDuckGo)
                    button {
                        class: if auto_translate {
                            "px-2.5 py-1 text-xs font-mono font-medium rounded-lg bg-teal-950/70 border border-teal-700 text-teal-300 shadow-sm flex items-center gap-1.5 cursor-pointer transition-all"
                        } else {
                            "px-2.5 py-1 text-xs font-mono rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800/50 flex items-center gap-1.5 cursor-pointer transition-all"
                        },
                        disabled: is_busy,
                        title: "Translate user prompt to English using DuckDuckGo to maximize token economy and code precision",
                        onclick: move |_| {
                            let current = state.read().auto_translate_to_en;
                            state.write().auto_translate_to_en = !current;
                        },
                        span { "🌐" }
                        span { if auto_translate { "EN Tokens: On" } else { "EN Tokens: Off" } }
                        if auto_translate {
                            span { class: "w-1.5 h-1.5 rounded-full bg-teal-400" }
                        }
                    }

                    // Local GGUF Download status badge
                    if let Some(ref model_name) = *downloading_model.read() {
                        div { class: "flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono bg-amber-950/60 border border-amber-800 text-amber-300 animate-pulse",
                            span { class: "w-2 h-2 rounded-full bg-amber-400 animate-ping" }
                            "Downloading {model_name} GGUF..."
                        }
                    }
                }

                // Right: File Attachment shortcut indicator
                button {
                    class: "flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono rounded-lg text-neutral-400 hover:text-cyan-300 hover:bg-neutral-800/80 border border-neutral-800/60 transition-all cursor-pointer",
                    onclick: move |_| file_input_active.toggle(),
                    span { "📎" }
                    if attached_files.read().is_empty() {
                        span { "Attach File" }
                    } else {
                        span { class: "text-cyan-300 font-semibold", "{attached_files.read().len()} attached" }
                    }
                }
            }

            // Attached Files Chips
            if !attached_files.read().is_empty() {
                div { class: "flex flex-wrap gap-1.5 px-1",
                    for (idx, f) in attached_files.read().iter().enumerate() {
                        span {
                            key: "{f}_{idx}",
                            class: "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-mono bg-cyan-950/60 border border-cyan-800/80 text-cyan-200",
                            span { "📄" }
                            span { "{f}" }
                            button {
                                class: "hover:text-red-400 font-bold ml-1 transition-colors text-[10px] cursor-pointer",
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
                div { class: "flex items-center gap-2 p-1.5 bg-neutral-950 border border-neutral-800 rounded-lg",
                    span { class: "text-xs text-neutral-400 pl-1", "📎" }
                    input {
                        class: "flex-1 bg-transparent text-xs text-neutral-100 placeholder-neutral-500 focus:outline-none font-mono",
                        placeholder: "Enter relative path (e.g. src/main.rs or crates/core/lib.rs)",
                        value: "{new_file_path}",
                        oninput: move |evt| new_file_path.set(evt.value()),
                        onkeydown: move |evt| {
                            if evt.key() == Key::Enter {
                                let path = new_file_path.read().trim().to_string();
                                if !path.is_empty() && !attached_files.read().contains(&path) {
                                    attached_files.write().push(path);
                                    new_file_path.set(String::new());
                                }
                            }
                        }
                    }
                    button {
                        class: "px-2 py-0.5 text-xs bg-cyan-600 hover:bg-cyan-500 text-white rounded font-mono cursor-pointer transition-colors",
                        onclick: move |_| {
                            let path = new_file_path.read().trim().to_string();
                            if !path.is_empty() && !attached_files.read().contains(&path) {
                                attached_files.write().push(path);
                                new_file_path.set(String::new());
                            }
                        },
                        "Add"
                    }
                    button {
                        class: "px-1.5 py-0.5 text-xs text-neutral-400 hover:text-neutral-200 font-mono cursor-pointer",
                        onclick: move |_| file_input_active.set(false),
                        "Cancel"
                    }
                }
            }

            // Warning Banner if prompt exceeds max length
            if is_overflow {
                div { class: "flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-mono rounded-lg bg-rose-950/80 border border-rose-800 text-rose-300",
                    div { class: "flex items-center gap-1.5",
                        span { "⚠️" }
                        span { "Prompt length ({char_count}/{max_chars}) exceeds limit. Please use the 📎 button to attach code files directly." }
                    }
                    span { class: "text-rose-400 font-bold shrink-0", "+{char_count - max_chars} chars" }
                }
            }

            // Main Prompt Input Row
            div { class: "flex items-center gap-2",
                // Text Input
                input {
                    class: "flex-1 bg-transparent border-0 px-2 py-1.5 text-sm text-neutral-100 placeholder-neutral-500 focus:outline-none font-mono",
                    placeholder: "{placeholder_text}",
                    disabled: is_busy || downloading_model.read().is_some(),
                    value: "{prompt_text}",
                    oninput: move |evt| prompt_text.set(evt.value()),
                    onkeydown: move |evt| {
                        if evt.key() == Key::Enter && !evt.modifiers().contains(Modifiers::SHIFT) {
                            submit_prompt(state, prompt_text, attached_files);
                        }
                    }
                }

                // Live Character Counter Badge
                span {
                    class: if is_overflow {
                        "text-[10px] font-mono text-rose-400 font-bold px-1 shrink-0"
                    } else if is_approaching_limit {
                        "text-[10px] font-mono text-amber-400 font-semibold px-1 shrink-0"
                    } else {
                        "text-[10px] font-mono text-neutral-500 px-1 shrink-0"
                    },
                    "{char_count}/{max_chars}"
                }

                // Submit Button
                button {
                    class: if is_multi_agent {
                        "px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 disabled:hover:bg-purple-600 text-white rounded-lg text-xs font-semibold tracking-wide transition-all flex items-center gap-2 cursor-pointer shrink-0 active:scale-95 shadow-md shadow-purple-950/40"
                    } else {
                        "px-4 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 disabled:hover:bg-cyan-600 text-white rounded-lg text-xs font-semibold tracking-wide transition-all flex items-center gap-2 cursor-pointer shrink-0 active:scale-95"
                    },
                    disabled: is_busy || downloading_model.read().is_some() || prompt_text.read().trim().is_empty() || is_overflow,
                    onclick: move |_| submit_prompt(state, prompt_text, attached_files),
                    if is_busy {
                        span { class: "w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" }
                        span { if is_multi_agent { "Orchestrating..." } else { "Processing..." } }
                    } else if is_multi_agent {
                        span { "🤖" }
                        span { "Run Pipeline" }
                    } else {
                        span { "⚡" }
                        span { "Send" }
                    }
                }
            }
        }
    }
}
