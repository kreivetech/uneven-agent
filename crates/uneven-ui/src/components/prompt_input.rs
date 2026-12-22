use crate::state::{AppState, MessageRole, PendingCmdApproval, TelemetryData};
use crate::utils::project::pick_and_attach_files;
use dioxus::prelude::*;
use std::time::Instant;
use uneven_core::application::ask_service::execute_ask_with_options;
use uneven_core::application::multi_agent_service::{
    execute_multi_agent_workflow, SupervisorEvent,
};
use uneven_core::application::shell_classifier::{
    classify_shell_intent, ShellAction,
};
use uneven_core::application::think_service::{
    execute_thought_loop_with_options, CmdApprovalFn, ThoughtPhase,
};
use uneven_core::infrastructure::llm::history_manager::BrainTurn;
use uneven_core::infrastructure::llm::{ensure_local_model_files, is_local_model_downloaded};
use uneven_core::infrastructure::patch::{apply_file_actions, PatchActionKind};
use uneven_core::infrastructure::security::execute_safe_command;

async fn speak_assistant_reply_if_voice(mut state: Signal<AppState>, response_text: &str) {
    if !state.read().voice_mode {
        return;
    }
    let Some(engine) = state.read().voice_runtime.engine.clone() else {
        return;
    };
    let cancel = state.read().voice_runtime.cancel.clone();
    let cleaned = uneven_core::infrastructure::utils::markdown_cleaner::clean_markdown_for_display(response_text);
    state.write().voice_speaking = true;
    if let Err(e) = engine.speak_text(&cleaned, cancel).await {
        let err_msg = uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string());
        state.write().push_message(MessageRole::Assistant, format!("Voice output failed: {}", err_msg), Vec::new());
    }
    state.write().voice_speaking = false;
}

fn build_ui_cmd_approval(mut state: Signal<AppState>) -> (CmdApprovalFn, dioxus::core::Task) {
    let (req_tx, mut req_rx) =
        tokio::sync::mpsc::unbounded_channel::<(String, std::sync::mpsc::Sender<bool>)>();

    let collector = spawn(async move {
        while let Some((cmd, resp_tx)) = req_rx.recv().await {
            state.write().pending_cmd_approval = Some(PendingCmdApproval {
                command: cmd,
                responder: std::sync::Arc::new(std::sync::Mutex::new(Some(resp_tx))),
            });
        }
        state.write().pending_cmd_approval = None;
    });

    let cb: CmdApprovalFn = std::sync::Arc::new(move |cmd: &str| {
        let (resp_tx, resp_rx) = std::sync::mpsc::channel();
        if req_tx.send((cmd.to_string(), resp_tx)).is_err() {
            return false;
        }
        resp_rx.recv().unwrap_or(false)
    });

    (cb, collector)
}

fn resolve_pending_cmd(mut state: Signal<AppState>, approved: bool) {
    if let Some(pending) = state.write().pending_cmd_approval.take()
        && let Ok(mut guard) = pending.responder.lock()
        && let Some(tx) = guard.take()
    {
        let _ = tx.send(approved);
    }
}

async fn await_cancellable<T: Send + 'static>(
    mut handle: tokio::task::JoinHandle<T>,
    cancel_rx: &mut tokio::sync::watch::Receiver<bool>,
) -> Option<Result<T, tokio::task::JoinError>> {
    if *cancel_rx.borrow() {
        handle.abort();
        return None;
    }
    tokio::select! {
        res = &mut handle => Some(res),
        _ = cancel_rx.changed() => {
            handle.abort();
            None
        }
    }
}

fn submit_prompt(
    mut state: Signal<AppState>,
    mut prompt_input: crate::utils::BufferedInput,
) {
    let task = prompt_input.draft.read().trim().to_string();
    if task.is_empty()
        || state.read().is_reasoning
        || task.len() > uneven_core::infrastructure::translation::MAX_ALLOWED_PROMPT_CHARS
    {
        return;
    }

    let attached = state.read().attached_files.clone();

    let (task_to_run, files_to_run, is_multi_agent) = {
        let s = state.read();
        if let Some(pod) = s.active_pod() {
            let files = if attached.is_empty() {
                pod.target_files.clone()
            } else {
                attached.clone()
            };
            (task.clone(), files, pod.multi_agent_enabled || s.multi_agent_mode)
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
    state.write().push_message(MessageRole::User, task.clone(), attached.clone());
    let (cancel_tx, mut cancel_rx) = tokio::sync::watch::channel(false);
    {
        let mut s = state.write();
        s.active_inference_cancel = Some(crate::state::InferenceCancelHandle(cancel_tx));
        s.is_reasoning = true;
        s.thought_phase = Some(ThoughtPhase::ResolvingContext);
    }

    // Clear input state
    prompt_input.clear();
    state.write().attached_files.clear();

    // 2. Spawn async task to run either multi-agent supervisor or single think loop
    spawn(async move {
        let start_time = Instant::now();
        let maybe_root = state.read().project_root.clone();
        let root = match maybe_root {
            Some(r) => r,
            None => {
                state.write().push_message(
                    MessageRole::Assistant,
                    "Please open a project folder first before executing instructions.",
                    Vec::new(),
                );
                let mut s = state.write();
                s.active_inference_cancel = None;
                s.is_reasoning = false;
                s.thought_phase = None;
                return;
            }
        };

        let config_res = uneven_core::infrastructure::config::loader::load_config(&root);
        let mut config = match config_res {
            Ok(c) => c,
            Err(e) => {
                let err_msg = format!("Failed to load configuration: {}", e);
                state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                let mut s = state.write();
                s.active_inference_cancel = None;
                s.is_reasoning = false;
                s.thought_phase = None;
                return;
            }
        };

        // Align brain configuration with currently selected model in UI state
        config.brain.provider = state.read().active_provider.clone();
        config.brain.model = state.read().active_model.clone();
        config.brain.max_tokens = uneven_core::infrastructure::llm::get_default_max_output_tokens(
            &config.brain.provider,
            &config.brain.model,
        );

        // If a local GGUF model is selected, verify/download files if missing on a worker thread
        if config.brain.provider == "local" {
            let model_name = config.brain.model.clone();
            let Some(joined) = await_cancellable(
                tokio::spawn(async move { ensure_local_model_files(&model_name).await }),
                &mut cancel_rx,
            )
            .await
            else {
                return;
            };
            let ensure_res = joined
                .map_err(|e| format!("Worker task panicked: {e}"))
                .and_then(|r| r.map_err(|e| e.to_string()));
            if let Err(e) = ensure_res {
                state.write().push_message(
                    MessageRole::Assistant,
                    format!(
                        "⚠️ Local GGUF model download error: {}",
                        uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e)
                    ),
                    Vec::new(),
                );
                state.write().is_reasoning = false;
                state.write().thought_phase = None;
                return;
            }
        }

        // If Auto-Translate is enabled, translate user prompt to English using DuckDuckGo for token economy
        let effective_task_to_run = if state.read().auto_translate_to_en {
            uneven_core::infrastructure::translation::translate_prompt_to_english(&task_to_run).await
        } else {
            task_to_run.clone()
        };

        let active_pod_opt = state.read().active_pod().cloned();
        let sess_id = if let Some(ref p) = active_pod_opt {
            format!("{}_{}", state.read().active_session, p.id)
        } else {
            state.read().active_session.clone()
        };
        let pod_ask_override = active_pod_opt.as_ref().map(|p| uneven_core::infrastructure::security::laws::get_pod_context_in_root("ask", p, Some(&root)));
        let pod_think_override = active_pod_opt.as_ref().map(|p| uneven_core::infrastructure::security::laws::get_pod_context_in_root("think", p, Some(&root)));

        let mut history_turns = uneven_core::infrastructure::llm::history_manager::get_history_from_disk(&sess_id, &root).unwrap_or_default();
        uneven_core::application::ContextCompactorService::auto_compact(&mut history_turns);
        let files_map = uneven_core::infrastructure::llm::history_manager::get_project_files_map(&config, &root);

        // ─── Shell Intent Classifier (Using laws::get_context("shell") & files_map) ───
        state.write().thought_phase = Some(ThoughtPhase::ResolvingContext);
        let classifier_input = if files_to_run.is_empty() {
            effective_task_to_run.clone()
        } else {
            format!(
                "{}\n\n[Attached files: {}]",
                effective_task_to_run,
                files_to_run.join(", ")
            )
        };
        let (intent, classifier_msg, _classifier_tokens) = if state.read().voice_mode {
            (
                uneven_core::application::shell_classifier::ClassifiedIntent {
                    action: ShellAction::Ask,
                    file: None,
                    task: None,
                    question: Some(effective_task_to_run.clone()),
                    commit: None,
                    from: None,
                    staged: false,
                    confidence: "high".to_string(),
                    base: None,
                    paths: Vec::new(),
                    report: false,
                    tasks: None,
                },
                String::new(),
                0,
            )
        } else {
            let ci = classifier_input.clone();
            let ht = history_turns.clone();
            let fm = files_map.clone();
            let cfg = config.clone();
            let Some(joined) = await_cancellable(
                tokio::spawn(async move { classify_shell_intent(&ci, &ht, &fm, &cfg, None).await }),
                &mut cancel_rx,
            )
            .await
            else {
                return;
            };
            joined.unwrap_or_else(|_| {
                (
                    uneven_core::application::shell_classifier::classify_intent(&classifier_input),
                    String::new(),
                    0,
                )
            })
        };

        let mut run_think_pipeline = false;
        let mut is_executing_confirmed_plan = false;
        let mut effective_multi_agent = is_multi_agent;

        match intent.action {
            ShellAction::Askf => {
                let maybe_pending = state.read().pending_patch.clone();
                if let Some(file_obj) = maybe_pending {
                    let results = apply_file_actions(&root, &file_obj);
                    let mut mutated_paths = Vec::new();
                    let pending_commands = state.read().thought_result.as_ref().map(|t| t.commands.clone()).unwrap_or_default();
                    let mut summary_lines = Vec::new();
                    summary_lines.push("**Patches applied:**\n".to_string());
                    for r in &results {
                        match &r.kind {
                            PatchActionKind::Created(p) => {
                                mutated_paths.push(p.clone());
                                summary_lines.push(format!("- Created `{}`", p));
                            }
                            PatchActionKind::Edited(p) => {
                                mutated_paths.push(p.clone());
                                summary_lines.push(format!("- Edited `{}`", p));
                            }
                            PatchActionKind::Renamed { from, to } => {
                                mutated_paths.push(from.clone());
                                mutated_paths.push(to.clone());
                                summary_lines.push(format!("- Renamed `{}` → `{}`", from, to));
                            }
                            PatchActionKind::Deleted(p) => {
                                mutated_paths.push(p.clone());
                                summary_lines.push(format!("- Deleted `{}`", p));
                            }
                            PatchActionKind::Appended { path, anchor } => {
                                mutated_paths.push(path.clone());
                                summary_lines.push(format!("- Appended to `{}` (anchor: {})", path, anchor));
                            }
                            PatchActionKind::Failed { path, reason } => summary_lines.push(format!("- [FAIL] `{}`: {}", path, reason)),
                            PatchActionKind::SkippedUnsafe(p) => summary_lines.push(format!("- [BLOCKED] Skipped unsafe `{}`", p)),
                        }
                    }
                    uneven_core::infrastructure::llm::history_manager::refresh_files_map_paths(&root, &mutated_paths);
                    if !pending_commands.is_empty() {
                        summary_lines.push("\n**Commands executed:**\n".to_string());
                        for cmd in &pending_commands {
                            match execute_safe_command(cmd, &root, None).await {
                                Ok(cmd_res) => {
                                    let status = if cmd_res.success { "[OK]" } else { "[FAIL]" };
                                    summary_lines.push(format!("- {} `{}`", status, cmd));
                                    if !cmd_res.output.trim().is_empty() {
                                        summary_lines.push(format!("  ```\n  {}\n  ```", cmd_res.output.trim()));
                                    }
                                }
                                Err(e) => {
                                    summary_lines.push(format!("- [BLOCKED] `{}`: {}", cmd, e));
                                }
                            }
                        }
                    }
                    let final_msg = summary_lines.join("\n");
                    state.write().pending_patch = None;
                    state.write().thought_phase = None;
                    state.write().push_message(MessageRole::Assistant, final_msg.clone(), Vec::new());
                    history_turns.push(BrainTurn {
                        role: "user".to_string(),
                        content: task_to_run.clone(),
                    });
                    history_turns.push(BrainTurn {
                        role: "assistant".to_string(),
                        content: final_msg,
                    });
                    let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);

                    let current_pod_id = state.read().active_pod_id.clone();
                    if let Some(ref pid) = current_pod_id {
                        let mut s = state.write();
                        if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
                            p.status = uneven_core::domain::pod::PodStatus::Completed;
                            p.completed_tasks = (p.completed_tasks + 1).min(p.total_tasks.max(1));
                        }
                    }
                } else {
                    is_executing_confirmed_plan = true;
                    run_think_pipeline = true;
                }
            }
            ShellAction::Think | ShellAction::Explain | ShellAction::Docs => {
                run_think_pipeline = true;
            }
            ShellAction::MultiAgents => {
                run_think_pipeline = true;
                effective_multi_agent = true;
            }
            ShellAction::RunCmd => {
                let cmd_str = intent.question.clone().unwrap_or_else(|| effective_task_to_run.clone());
                let (approval_cb, approval_collector) = build_ui_cmd_approval(state);
                let cmd_for_approval = cmd_str.clone();
                let approved = tokio::task::spawn_blocking(move || approval_cb(&cmd_for_approval))
                    .await
                    .unwrap_or(false);
                approval_collector.cancel();
                state.write().pending_cmd_approval = None;

                let (reply, cmd_output_text) = if !approved {
                    (
                        format!("**Command execution declined by user:** `{}`", cmd_str),
                        "Command execution declined by user.".to_string(),
                    )
                } else {
                    match execute_safe_command(&cmd_str, &root, None).await {
                        Ok(res) => {
                            let status_badge = if res.success { "**Command executed:**" } else { "**Command failed:**" };
                            let trimmed_out = res.output.trim().to_string();
                            let output_block = if trimmed_out.is_empty() {
                                "*(No output)*".to_string()
                            } else {
                                format!("```\n{}\n```", trimmed_out)
                            };
                            (
                                format!("{}\n```bash\n{}\n```\n\n{}", status_badge, cmd_str, output_block),
                                trimmed_out,
                            )
                        }
                        Err(e) => {
                            let err_str = e.to_string();
                            (
                                format!("**Command execution blocked:** `{}`\n\n> {}", cmd_str, err_str),
                                err_str,
                            )
                        }
                    }
                };
                history_turns.push(BrainTurn {
                    role: "user".to_string(),
                    content: task_to_run.clone(),
                });
                history_turns.push(BrainTurn {
                    role: "assistant".to_string(),
                    content: reply,
                });

                // Synthetic follow-up turn ("user fantasma") so the AI interprets the command output
                // and completes the user's request (or invokes [ANALYZE_MEDIA] / [NEED_FILE] if needed).
                let followup_prompt = format!(
                    "Original user request: {}\n\nThe shell executed `{}` and produced:\n{}\n\nUse this output to answer the user's request directly (or invoke `[ANALYZE_MEDIA: <path>]` / `[NEED_FILE: <path>]` if further inspection is required).",
                    effective_task_to_run,
                    cmd_str,
                    if cmd_output_text.is_empty() { "(no output)" } else { &cmd_output_text }
                );
                let (cmd_cb, cmd_collector) = build_ui_cmd_approval(state);
                let ask_res = execute_ask_with_options(
                    &followup_prompt,
                    &files_to_run,
                    &config,
                    &root,
                    None,
                    None,
                    Some(&mut history_turns),
                    pod_ask_override.as_deref(),
                    Some(cmd_cb),
                )
                .await;
                cmd_collector.cancel();
                state.write().pending_cmd_approval = None;
                state.write().thought_phase = None;

                match ask_res {
                    Ok(result) => {
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                        let response_text = result.response;
                        state.write().push_message(MessageRole::Assistant, response_text.clone(), Vec::new());
                        speak_assistant_reply_if_voice(state, &response_text).await;
                    }
                    Err(e) => {
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                        let err_msg = format!(
                            "⚠️ {}",
                            uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string())
                        );
                        state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                    }
                }
            }
            ShellAction::Scan => {
                state.write().thought_phase = Some(ThoughtPhase::ResolvingContext);
                let target_dir = intent
                    .clean_target_dir()
                    .unwrap_or_else(|| root.to_string_lossy().to_string());
                let config_clone = config.clone();
                let root_clone = root.clone();

                let (phase_tx, mut phase_rx) = tokio::sync::mpsc::channel::<String>(16);
                let mut state_for_phase = state;
                spawn(async move {
                    while let Some(_phase) = phase_rx.recv().await {
                        state_for_phase.write().thought_phase = Some(ThoughtPhase::Auditing);
                    }
                });

                let on_progress = move |msg: &str| {
                    let _ = phase_tx.try_send(msg.to_string());
                };

                let scan_res = tokio::spawn(async move {
                    uneven_core::application::ScanService::run_scan(
                        &root_clone,
                        &target_dir,
                        &config_clone,
                        Some(on_progress),
                    )
                    .await
                })
                .await
                .unwrap_or_else(|e| {
                    Err(uneven_core::UnevenError::PentesterError(format!(
                        "Scan background task failed: {}",
                        e
                    )))
                });

                state.write().thought_phase = None;

                match scan_res {
                    Ok(res) => {
                        let chat_summary = res.to_chat_summary();
                        state.write().push_message(MessageRole::Assistant, chat_summary.clone(), Vec::new());
                        history_turns.push(BrainTurn {
                            role: "user".to_string(),
                            content: task_to_run.clone(),
                        });
                        history_turns.push(BrainTurn {
                            role: "assistant".to_string(),
                            content: chat_summary,
                        });
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                    }
                    Err(e) => {
                        let err_msg = format!("❌ **Security scan execution failed:** {}", uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string()));
                        state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                    }
                }
            }
            ShellAction::Pentest => {
                state.write().thought_phase = Some(ThoughtPhase::ResolvingContext);
                let pentest_mode = intent.pentest_mode();

                let config_clone = config.clone();
                let root_clone = root.clone();

                let (phase_tx, mut phase_rx) = tokio::sync::mpsc::channel::<String>(16);
                let mut state_for_phase = state;
                spawn(async move {
                    while let Some(_phase) = phase_rx.recv().await {
                        state_for_phase.write().thought_phase = Some(ThoughtPhase::Auditing);
                    }
                });

                let on_progress = move |msg: &str| {
                    let _ = phase_tx.try_send(msg.to_string());
                };

                let pentest_res = tokio::spawn(async move {
                    uneven_core::application::PentestService::run_pentest(
                        &root_clone,
                        pentest_mode,
                        &config_clone,
                        true,
                        true,
                        Some(on_progress),
                    )
                    .await
                })
                .await
                .unwrap_or_else(|e| {
                    Err(uneven_core::UnevenError::PentesterError(format!(
                        "Pentest background task failed: {}",
                        e
                    )))
                });

                state.write().thought_phase = None;

                match pentest_res {
                    Ok(res) => {
                        let chat_summary = res.to_chat_summary();
                        state.write().push_message(MessageRole::Assistant, chat_summary.clone(), Vec::new());
                        history_turns.push(BrainTurn {
                            role: "user".to_string(),
                            content: task_to_run.clone(),
                        });
                        history_turns.push(BrainTurn {
                            role: "assistant".to_string(),
                            content: chat_summary,
                        });
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                    }
                    Err(e) => {
                        let err_msg = format!("❌ **Pentest execution failed:** {}", uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string()));
                        state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                    }
                }
            }
            ShellAction::Zeroday => {
                state.write().thought_phase = Some(ThoughtPhase::ResolvingContext);
                let is_deep = intent.is_deep();
                let dir_override = intent.clean_target_dir().map(|d| vec![d]);

                let config_clone = config.clone();
                let root_clone = root.clone();

                let (phase_tx, mut phase_rx) = tokio::sync::mpsc::channel::<String>(16);
                let mut state_for_phase = state;
                spawn(async move {
                    while let Some(_phase) = phase_rx.recv().await {
                        state_for_phase.write().thought_phase = Some(ThoughtPhase::Auditing);
                    }
                });

                let on_progress = move |msg: &str| {
                    let _ = phase_tx.try_send(msg.to_string());
                };

                let zd_res = tokio::spawn(async move {
                    uneven_core::application::ZerodayService::run_zeroday_scan(
                        &root_clone,
                        dir_override,
                        &config_clone,
                        true,
                        is_deep,
                        Some(on_progress),
                    )
                    .await
                })
                .await
                .unwrap_or_else(|e| {
                    Err(uneven_core::UnevenError::PentesterError(format!(
                        "Zero-day scan background task failed: {}",
                        e
                    )))
                });

                state.write().thought_phase = None;

                match zd_res {
                    Ok(res) => {
                        let chat_summary = res.to_chat_summary();
                        state.write().push_message(MessageRole::Assistant, chat_summary.clone(), Vec::new());
                        history_turns.push(BrainTurn {
                            role: "user".to_string(),
                            content: task_to_run.clone(),
                        });
                        history_turns.push(BrainTurn {
                            role: "assistant".to_string(),
                            content: chat_summary,
                        });
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                    }
                    Err(e) => {
                        let err_msg = format!("❌ **Zero-day scan execution failed:** {}", uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string()));
                        state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                    }
                }
            }
            ShellAction::Analyze => {
                state.write().thought_phase = Some(ThoughtPhase::ResolvingContext);

                let db_url = std::env::var("DATABASE_URL")
                    .or_else(|_| std::env::var("UNEVEN_DB_URL"))
                    .unwrap_or_default();

                if db_url.trim().is_empty() {
                    state.write().thought_phase = None;
                    let msg = "⚠️ **Database URL is not configured.**\n\n\
                    To perform automated database analysis and live BI reporting, please configure your `DATABASE_URL` in **Settings ➔ Database & Security Analysis**.";
                    state.write().push_message(MessageRole::Assistant, msg, Vec::new());
                    return;
                }

                let analysis_goal = intent.task.clone().unwrap_or_else(|| effective_task_to_run.clone());
                let config_clone = config.clone();

                let security = std::sync::Arc::new(uneven_core::infrastructure::security::SecurityContext::new(
                    config_clone.security.blocked_columns.clone(),
                    config_clone.security.blocked_tables.clone(),
                    config_clone.security.masked_columns.clone(),
                ));

                state.write().thought_phase = Some(ThoughtPhase::Auditing);

                let mut analyst = uneven_core::infrastructure::knowledge::DatabaseAnalyst::new(
                    security.clone(),
                    config_clone.knowledge.as_ref()
                        .and_then(|k| k.db.as_ref())
                        .and_then(|d| d.allowed_tables.clone())
                        .unwrap_or_default(),
                );

                if let Err(e) = analyst.connect(&db_url).await {
                    state.write().thought_phase = None;
                    let err_msg = format!("❌ **Database connection error:** {}\n\nPlease verify that your `DATABASE_URL` is reachable.", e);
                    state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                    return;
                }

                // Introspect schemas with blind masking applied
                let schemas = match analyst.introspect(None).await {
                    Ok(s) => s,
                    Err(e) => {
                        state.write().thought_phase = None;
                        let err_msg = format!("❌ **Schema introspection failed:** {}", e);
                        state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                        return;
                    }
                };

                if schemas.is_empty() {
                    state.write().thought_phase = None;
                    let msg = "⚠️ **No accessible tables found in the database.**\n\nEither no tables exist or all detected tables are restricted by security rules.";
                    state.write().push_message(MessageRole::Assistant, msg, Vec::new());
                    return;
                }

                state.write().thought_phase = Some(ThoughtPhase::Synthesizing);

                let system_instructions = uneven_core::infrastructure::security::laws::get_context_in_root("analyze", Some(&root));
                let service = uneven_core::infrastructure::knowledge::AnalysisService::new(
                    analyst,
                    security.clone(),
                    system_instructions,
                );

                let infer_params = uneven_core::infrastructure::llm::InferParams {
                    model: config_clone.brain.model.clone(),
                    threads: 4,
                    max_tokens: 1024,
                    temperature: 0.2,
                    repeat_penalty: 1.1,
                    max_context: 4096,
                    grammar: None,
                    provider: Some(config_clone.brain.provider.clone()),
                    system: None,
                    history: None,
                };

                let db_type = if db_url.starts_with("sqlite") {
                    Some("sqlite")
                } else if db_url.starts_with("postgres") || db_url.starts_with("pg") {
                    Some("postgres")
                } else if db_url.starts_with("mysql") {
                    Some("mysql")
                } else {
                    None
                };

                match service.generate_query(db_type, &schemas, &analysis_goal, &infer_params).await {
                    Ok(query_res) => {
                        state.write().thought_phase = None;

                        if query_res.cannot_generate {
                            let msg = format!(
                                "⚠️ **Could not synthesize query for this request:**\n\n> {}\n\n*Available tables: {}*",
                                query_res.explanation,
                                schemas.iter().map(|s| format!("`{}`", s.name)).collect::<Vec<_>>().join(", ")
                            );
                            state.write().push_message(MessageRole::Assistant, msg, Vec::new());
                        } else {
                            let sql = query_res.sql.clone();
                            let explanation = query_res.explanation.clone();
                            let visual_sug = query_res.visual_suggestions.clone();

                            state.write().pending_sql = Some(crate::state::PendingSqlQuery {
                                id: uuid::Uuid::new_v4().to_string(),
                                original_sql: sql.clone(),
                                current_sql: sql.clone(),
                                explanation: explanation.clone(),
                                goal: analysis_goal.clone(),
                                visual_suggestions: visual_sug,
                            });
                            state.write().show_sql_inspector = true;

                            let notice_msg = format!(
                                "🗄 **SQL Query Synthesized & Awaiting Your Approval**\n\n\
                                **Goal:** {}\n\
                                **Logic:** {}\n\n\
                                ```sql\n{}\n```\n\n\
                                ✏️ *You can edit the SQL query directly in the inspector card above before executing.*",
                                analysis_goal,
                                explanation,
                                sql
                            );
                            state.write().push_message(MessageRole::Assistant, notice_msg.clone(), Vec::new());

                            history_turns.push(BrainTurn {
                                role: "user".to_string(),
                                content: task_to_run.clone(),
                            });
                            history_turns.push(BrainTurn {
                                role: "assistant".to_string(),
                                content: notice_msg,
                            });
                            let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                        }
                    }
                    Err(e) => {
                        state.write().thought_phase = None;
                        let err_msg = format!("❌ **Failed to generate analytical query:** {}", uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string()));
                        state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                    }
                }
            }
            ShellAction::CreatePod => {
                let existing_pods = state.read().pods.clone();
                let mut pod_list_md = String::new();
                for p in &existing_pods {
                    pod_list_md.push_str(&format!("- **{}** (`{}`): {}\n", p.title, p.prime_name, p.instructions));
                }

                let reply = format!(
                    "⚠️ **Agent Pods are autonomously orchestrated and instantiated by AI.**\n\n\
                    Manual creation by users has been disabled. The AI reasoning engine automatically provisions and manages new Pods according to project architectural complexity.\n\n\
                    **Registered Project Pods:**\n{}",
                    if pod_list_md.is_empty() { "No pods registered at the moment.".to_string() } else { pod_list_md }
                );

                state.write().show_pods = true;
                state.write().thought_phase = None;
                state.write().push_message(MessageRole::Assistant, reply.clone(), Vec::new());

                history_turns.push(BrainTurn {
                    role: "user".to_string(),
                    content: task_to_run.clone(),
                });
                history_turns.push(BrainTurn {
                    role: "assistant".to_string(),
                    content: reply,
                });
                let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
            }
            ShellAction::DispatchPod => {
                let (target, mission) = intent.pod_dispatch_spec(&effective_task_to_run);

                // Update pod status to Running in UI state
                let target_lower = target.to_lowercase();
                {
                    let mut s = state.write();
                    if let Some(p) = s.pods.iter_mut().find(|p| {
                        p.id.to_lowercase() == target_lower
                            || p.title.to_lowercase().contains(&target_lower)
                    }) {
                        p.status = uneven_core::domain::pod::PodStatus::Running;
                    }
                }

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

                let active_session = state.read().active_session.clone();
                let outcome_res = uneven_core::application::dispatch_pod_mission(
                    &target,
                    &mission,
                    &config,
                    &root,
                    &active_session,
                    Some(on_phase),
                )
                .await;

                let elapsed = start_time.elapsed();
                match outcome_res {
                    Ok(outcome) => {
                        let final_msg = outcome.summary_message.clone();
                        let file_obj = outcome.file_object.clone();

                        // Reload pods in state so completed pods are removed from the session panel
                        state.write().pods = uneven_core::domain::pod::AgentPod::load_session_pods(&root, &active_session);
                        state.write().pending_patch = file_obj;
                        state.write().thought_phase = None;
                        state.write().telemetry = TelemetryData {
                            tokens_used: 0,
                            prompt_tokens: 0,
                            completion_tokens: 0,
                            cost: 0.0,
                            saved: 0.0,
                            elapsed,
                        };

                        state.write().push_message(MessageRole::Assistant, final_msg.clone(), Vec::new());

                        history_turns.push(BrainTurn {
                            role: "user".to_string(),
                            content: task_to_run.clone(),
                        });
                        history_turns.push(BrainTurn {
                            role: "assistant".to_string(),
                            content: final_msg,
                        });
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                    }
                    Err(err) => {
                        state.write().thought_phase = None;
                        state.write().push_message(
                            MessageRole::Assistant,
                            format!("⚠️ Pod mission execution failed: {}", uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&err.to_string())),
                            Vec::new(),
                        );
                    }
                }
            }
            ShellAction::Img => {
                let prompt_str = intent
                    .task
                    .clone()
                    .or(intent.question.clone())
                    .unwrap_or_else(|| effective_task_to_run.clone());
                let filename = intent
                    .paths
                    .first()
                    .and_then(|p| std::path::Path::new(p).file_name())
                    .and_then(|n| n.to_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or("generated_image.png")
                    .to_string();
                let img_brain = config.get_brain_for_command("image");
                let res = uneven_core::application::MediaService::generate_image(
                    &root,
                    &filename,
                    &prompt_str,
                    &img_brain,
                )
                .await;
                state.write().thought_phase = None;

                match res {
                    Ok(saved_rel) => {
                        let abs_path = root.join(&saved_rel).to_string_lossy().replace('\\', "/");
                        let file_link = if abs_path.starts_with('/') {
                            format!("file://{}", abs_path)
                        } else {
                            format!("file:///{}", abs_path)
                        };
                        let label = std::path::Path::new(&saved_rel)
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or(&filename);
                        let msg = format!("Generated image: [{}]({})", label, file_link);
                        state.write().push_message(MessageRole::Assistant, msg.clone(), Vec::new());
                        history_turns.push(BrainTurn {
                            role: "user".to_string(),
                            content: task_to_run.clone(),
                        });
                        history_turns.push(BrainTurn {
                            role: "assistant".to_string(),
                            content: msg,
                        });
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                    }
                    Err(e) => {
                        let err_msg = format!(
                            "⚠️ {}",
                            uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string())
                        );
                        state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                    }
                }
            }
            ShellAction::Ask => {
                let (cmd_cb, cmd_collector) = build_ui_cmd_approval(state);
                let (ask_res, updated_history) = {
                    let task_c = effective_task_to_run.clone();
                    let files_c = files_to_run.clone();
                    let cfg_c = config.clone();
                    let root_c = root.clone();
                    let mut hist_c = history_turns.clone();
                    let pod_c = pod_ask_override.clone();
                    let Some(joined_ask) = await_cancellable(
                        tokio::spawn(async move {
                            let res = execute_ask_with_options(
                                &task_c,
                                &files_c,
                                &cfg_c,
                                &root_c,
                                None,
                                None,
                                Some(&mut hist_c),
                                pod_c.as_deref(),
                                Some(cmd_cb),
                            )
                            .await;
                            (res, hist_c)
                        }),
                        &mut cancel_rx,
                    )
                    .await
                    else {
                        return;
                    };
                    match joined_ask
                    {
                        Ok(pair) => pair,
                        Err(e) => (
                            Err(std::io::Error::other(format!("Ask worker task panicked: {}", e)).into()),
                            history_turns.clone(),
                        ),
                    }
                };
                history_turns = updated_history;
                cmd_collector.cancel();
                state.write().pending_cmd_approval = None;
                state.write().thought_phase = None;

                match ask_res {
                    Ok(result) => {
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                        let response_text = result.response;
                        state.write().push_message(MessageRole::Assistant, response_text.clone(), Vec::new());
                        speak_assistant_reply_if_voice(state, &response_text).await;
                    }
                    Err(e) => {
                        let err_msg = format!(
                            "⚠️ {}",
                            uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string())
                        );
                        state.write().push_message(MessageRole::Assistant, err_msg, Vec::new());
                    }
                }
            }
            _ => {
                if !classifier_msg.is_empty() {
                    state.write().thought_phase = None;
                    state.write().push_message(MessageRole::Assistant, classifier_msg.clone(), Vec::new());
                    history_turns.push(BrainTurn {
                        role: "user".to_string(),
                        content: task_to_run.clone(),
                    });
                    history_turns.push(BrainTurn {
                        role: "assistant".to_string(),
                        content: classifier_msg,
                    });
                    let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                } else {
                    let (cmd_cb, cmd_collector) = build_ui_cmd_approval(state);
                    let ask_res = execute_ask_with_options(
                        &effective_task_to_run,
                        &files_to_run,
                        &config,
                        &root,
                        None,
                        None,
                        Some(&mut history_turns),
                        pod_ask_override.as_deref(),
                        Some(cmd_cb),
                    )
                    .await;
                    cmd_collector.cancel();
                    state.write().pending_cmd_approval = None;

                    if let Ok(result) = ask_res {
                        let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                        state.write().thought_phase = None;
                        state.write().push_message(MessageRole::Assistant, result.response, Vec::new());
                    }
                }
            }
        }

        if run_think_pipeline {
            let is_multi_agent = effective_multi_agent;
                if is_multi_agent {
                    // ─── Multi-Agent Supervisor Pipeline ───────────────────────
                    let (event_tx, mut event_rx) = tokio::sync::mpsc::channel::<SupervisorEvent>(32);
                    let mut state_for_events = state;
                    let sess_id_events = sess_id.clone();
                    let root_events = root.clone();
                    let task_events = task_to_run.clone();

                    spawn(async move {
                        while let Some(evt) = event_rx.recv().await {
                            match evt {
                                SupervisorEvent::PlanningStarted => {
                                    state_for_events.write().active_subagent_info =
                                        Some("Prime".to_string());
                                    state_for_events.write().thought_phase =
                                        Some(ThoughtPhase::ResolvingContext);
                                }
                                SupervisorEvent::PlanCreated {
                                    total_subtasks,
                                    ..
                                } => {
                                    state_for_events.write().active_subagent_info =
                                        Some(format!("{} workers planned", total_subtasks));
                                }
                                SupervisorEvent::SubagentStarted {
                                    subagent_idx,
                                    total,
                                    ..
                                } => {
                                    state_for_events.write().active_subagent_info =
                                        Some(format!("Worker {}/{}", subagent_idx, total));
                                    state_for_events.write().thought_phase =
                                        Some(ThoughtPhase::ResolvingContext);
                                }
                                SupervisorEvent::SubagentPhase { phase, .. } => {
                                    state_for_events.write().thought_phase = Some(phase);
                                }
                                SupervisorEvent::EvaluatingSubagent { subagent_idx } => {
                                    state_for_events.write().active_subagent_info =
                                        Some(format!("Review {}", subagent_idx));
                                    state_for_events.write().thought_phase = Some(ThoughtPhase::Auditing);
                                }
                                SupervisorEvent::SubagentCompleted {
                                    subagent_idx,
                                    ..
                                } => {
                                    state_for_events.write().active_subagent_info =
                                        Some(format!("Worker #{} done", subagent_idx));
                                }
                                SupervisorEvent::AllCompleted {
                                    final_summary,
                                    file_object,
                                } => {
                                    state_for_events.write().pending_patch = file_object;
                                    state_for_events.write().active_subagent_info = None;
                                    state_for_events.write().thought_phase = None;
                                    state_for_events.write().push_message(
                                        MessageRole::Assistant,
                                        format!("**Pipeline Complete:** {}", final_summary),
                                        Vec::new(),
                                    );

                                    let current_pod_id = state_for_events.read().active_pod_id.clone();
                                    if let Some(ref pid) = current_pod_id {
                                        let mut s = state_for_events.write();
                                        if let Some(p) = s.pods.iter_mut().find(|p| &p.id == pid) {
                                            p.status = uneven_core::domain::pod::PodStatus::Completed;
                                            p.completed_tasks = (p.completed_tasks + 1).min(p.total_tasks.max(1));
                                        }
                                    }

                                    let mut hist = uneven_core::infrastructure::llm::history_manager::get_history_from_disk(&sess_id_events, &root_events).unwrap_or_default();
                                    hist.push(BrainTurn {
                                        role: "user".to_string(),
                                        content: task_events.clone(),
                                    });
                                    hist.push(BrainTurn {
                                        role: "assistant".to_string(),
                                        content: format!("**Pipeline Complete:** {}", final_summary),
                                    });
                                    let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&hist, &sess_id_events, &root_events);
                                }
                                SupervisorEvent::Failed {
                                    subagent_idx,
                                    reason,
                                } => {
                                    let err_text = match subagent_idx {
                                        Some(idx) => {
                                            format!("Worker #{} encountered an issue: {}", idx, reason)
                                        }
                                        None => format!("Supervisor planning error: {}", reason),
                                    };
                                    state_for_events.write().push_message(MessageRole::Assistant, err_text, Vec::new());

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

                    let multi_res = {
                        let task_c = effective_task_to_run.clone();
                        let files_c = files_to_run.clone();
                        let cfg_c = config.clone();
                        let root_c = root.clone();
                        let Some(joined_multi) = await_cancellable(
                            tokio::spawn(async move {
                                execute_multi_agent_workflow(
                                    &task_c,
                                    &files_c,
                                    &cfg_c,
                                    &root_c,
                                    None,
                                    None,
                                    Some(on_event),
                                )
                                .await
                            }),
                            &mut cancel_rx,
                        )
                        .await
                        else {
                            return;
                        };
                        joined_multi.unwrap_or_else(|e| {
                            Err(std::io::Error::other(format!(
                                "Multi-agent worker panicked: {}",
                                e
                            ))
                            .into())
                        })
                    };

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
                    let phase_collector = spawn(async move {
                        while let Some(phase) = phase_rx.recv().await {
                            if phase == ThoughtPhase::Completed {
                                state_for_phase.write().thought_phase = None;
                            } else {
                                state_for_phase.write().thought_phase = Some(phase);
                            }
                        }
                        state_for_phase.write().thought_phase = None;
                    });

                    let on_phase = move |phase: ThoughtPhase| {
                        let _ = phase_tx.try_send(phase);
                    };

                    let (cmd_cb, cmd_collector) = build_ui_cmd_approval(state);
                    let think_res = {
                        let task_c = effective_task_to_run.clone();
                        let files_c = files_to_run.clone();
                        let cfg_c = config.clone();
                        let root_c = root.clone();
                        let pod_c = pod_think_override.clone();
                        let hist_c = history_turns.clone();
                        let Some(joined_think) = await_cancellable(
                            tokio::spawn(async move {
                                execute_thought_loop_with_options(
                                    &task_c,
                                    &files_c,
                                    &cfg_c,
                                    &root_c,
                                    None,
                                    None,
                                    Some(on_phase),
                                    pod_c.as_deref(),
                                    Some(&hist_c),
                                    Some(cmd_cb),
                                )
                                .await
                            }),
                            &mut cancel_rx,
                        )
                        .await
                        else {
                            return;
                        };
                        joined_think.unwrap_or_else(|e| {
                            Err(std::io::Error::other(format!(
                                "Thought loop worker panicked: {}",
                                e
                            ))
                            .into())
                        })
                    };

                    cmd_collector.cancel();
                    state.write().pending_cmd_approval = None;
                    phase_collector.cancel();
                    state.write().thought_phase = None;

                    let elapsed = start_time.elapsed();

                    match think_res {
                        Ok(result) => {
                            let final_ans = result.final_response.clone();
                            let pending_patch = result.file_object.clone();
                            let commands = result.commands.clone();

                            if is_executing_confirmed_plan && (pending_patch.is_some() || !commands.is_empty()) {
                                let mut summary_lines = Vec::new();
                                if let Some(ref file_obj) = pending_patch {
                                    let results = apply_file_actions(&root, file_obj);
                                    summary_lines.push("**Patches applied:**\n".to_string());
                                    for r in &results {
                                        match &r.kind {
                                            PatchActionKind::Created(p) => summary_lines.push(format!("- Created `{}`", p)),
                                            PatchActionKind::Edited(p) => summary_lines.push(format!("- Edited `{}`", p)),
                                            PatchActionKind::Renamed { from, to } => summary_lines.push(format!("- Renamed `{}` → `{}`", from, to)),
                                            PatchActionKind::Deleted(p) => summary_lines.push(format!("- Deleted `{}`", p)),
                                            PatchActionKind::Appended { path, anchor } => summary_lines.push(format!("- Appended to `{}` (anchor: {})", path, anchor)),
                                            PatchActionKind::Failed { path, reason } => summary_lines.push(format!("- [FAIL] `{}`: {}", path, reason)),
                                            PatchActionKind::SkippedUnsafe(p) => summary_lines.push(format!("- [BLOCKED] Skipped unsafe `{}`", p)),
                                        }
                                    }
                                }

                                if !commands.is_empty() {
                                    if !summary_lines.is_empty() {
                                        summary_lines.push(String::new());
                                    }
                                    summary_lines.push("**Commands executed:**\n".to_string());
                                    for cmd in &commands {
                                        match execute_safe_command(cmd, &root, None).await {
                                            Ok(cmd_res) => {
                                                let status = if cmd_res.success { "[OK]" } else { "[FAIL]" };
                                                summary_lines.push(format!("- {} `{}`", status, cmd));
                                                if !cmd_res.output.trim().is_empty() {
                                                    summary_lines.push(format!("  ```\n  {}\n  ```", cmd_res.output.trim()));
                                                }
                                            }
                                            Err(e) => {
                                                summary_lines.push(format!("- [BLOCKED] `{}`: {}", cmd, e));
                                            }
                                        }
                                    }
                                }

                                let exec_summary = summary_lines.join("\n");
                                let combined_msg = format!("{}\n\n{}", final_ans, exec_summary);

                                state.write().thought_result = Some(result);
                                state.write().pending_patch = None;
                                state.write().thought_phase = None;
                                state.write().push_message(MessageRole::Assistant, combined_msg.clone(), Vec::new());

                                history_turns.push(BrainTurn {
                                    role: "user".to_string(),
                                    content: task_to_run.clone(),
                                });
                                history_turns.push(BrainTurn {
                                    role: "assistant".to_string(),
                                    content: combined_msg,
                                });
                                let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                            } else {
                                state.write().thought_result = Some(result);
                                state.write().pending_patch = pending_patch;
                                state.write().thought_phase = None;
                                state.write().is_reasoning = false;
                                state.write().telemetry = TelemetryData {
                                    tokens_used: 0,
                                    prompt_tokens: 0,
                                    completion_tokens: 0,
                                    cost: 0.0,
                                    saved: 0.0,
                                    elapsed,
                                };

                                state.write().push_message(MessageRole::Assistant, final_ans.clone(), Vec::new());

                                history_turns.push(BrainTurn {
                                    role: "user".to_string(),
                                    content: task_to_run.clone(),
                                });
                                history_turns.push(BrainTurn {
                                    role: "assistant".to_string(),
                                    content: final_ans,
                                });
                                let _ = uneven_core::infrastructure::llm::history_manager::save_history_to_disk(&history_turns, &sess_id, &root);
                            }

                            // Reload pods in state for this session
                            state.write().pods = uneven_core::domain::pod::AgentPod::load_session_pods(&root, &sess_id);

                            let current_pod_id = state.read().active_pod_id.clone();
                            if let Some(ref pid) = current_pod_id {
                                let mut s = state.write();
                                s.pods.retain(|p| &p.id != pid);
                                let _ = uneven_core::domain::pod::AgentPod::save_session_pods(&root, &sess_id, &s.pods);
                                s.active_pod_id = None;
                            }
                        }
                        Err(err) => {
                            state.write().push_message(
                                MessageRole::Assistant,
                                format!("⚠️ Thought loop encountered an error: {}", uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&err.to_string())),
                                Vec::new(),
                            );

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

        if !*cancel_rx.borrow() {
            let mut s = state.write();
            s.active_inference_cancel = None;
            s.is_reasoning = false;
            s.thought_phase = None;
            s.active_subagent_info = None;
        }
    });
}

#[component]
pub fn PromptInput() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let mut prompt_input = crate::utils::BufferedInput::use_buffered_input();
    let mut downloading_model = use_signal(|| None::<String>);
    let mut show_agent_dropdown = use_signal(|| false);
    let mut show_model_dropdown = use_signal(|| false);

    let is_busy = state.read().is_reasoning;
    let is_multi_agent = state.read().multi_agent_mode;
    let has_project = state.read().active_project.is_some();
    let active_pod = state.read().active_pod().cloned();
    let pods = state.read().pods.clone();
    let current_provider = state.read().active_provider.clone();
    let current_model = state.read().active_model.clone();

    let max_chars = uneven_core::infrastructure::translation::MAX_ALLOWED_PROMPT_CHARS;
    let char_count = prompt_input.draft.read().len();
    let is_overflow = char_count > max_chars;
    let is_approaching_limit = char_count > (max_chars * 85 / 100);

    let placeholder_text = if !has_project {
        "Open a project folder to start coding with Uneven...".to_string()
    } else if is_busy {
        if is_multi_agent {
            "Prime Supervisor orchestrating multi-agent pipeline...".to_string()
        } else {
            "Thinking and auditing in progress...".to_string()
        }
    } else if downloading_model.read().is_some() {
        "Downloading local GGUF model files...".to_string()
    } else if let Some(ref pod) = active_pod {
        format!("Instruct {} for this Pod...", pod.prime_name)
    } else {
        "Type a prompt or task...".to_string()
    };


    let model_catalog: &[(&str, &str, &str, &str)] = &[
        ("gemini", "gemini-4-carbon", "Gemini 4 Carbon", "Max"),
        ("gemini", "gemini-4-argon", "Gemini 4 Argon", "Max"),
        ("gemini", "gemini-4-neon", "Gemini 4 Neon", "Large"),
        ("gemini", "gemini-4-hydrogen", "Gemini 4 Hydrogen", "Lite"),
        ("gemini", "gemini-3.8-flash", "Gemini 3.8 Flash", "Fast"),
        ("gemini", "gemini-3.6-flash", "Gemini 3.6 Flash", "Fast"),
        ("gemini", "gemini-3.5-flash", "Gemini 3.5 Flash", "Fast"),
        ("gemini", "gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite", "Lite"),
        ("claude", "claude-fable-5-2", "Claude Fable 5.2", "Max"),
        ("claude", "claude-opus-5-5", "Claude Opus 5.5", "Max"),
        ("claude", "claude-sonnet-5-5", "Claude Sonnet 5.5", "Large"),
        ("claude", "claude-haiku-5-5", "Claude Haiku 5.5", "Fast"),
        ("claude", "claude-opus-4-8", "Claude Opus 4.8", "Max"),
        ("claude", "claude-sonnet-4-6", "Claude Sonnet 4.6", "Large"),
        ("openai", "gpt-6.2-astra", "GPT-6.2 Astra", "Max"),
        ("openai", "gpt-6.2-sol", "GPT-6.2 Sol", "Large"),
        ("openai", "gpt-6.1-terra", "GPT-6.1 Terra", "Vision"),
        ("openai", "gpt-6-luna", "GPT-6 Luna", "Fast"),
        ("openai", "gpt-5.5-pro", "GPT-5.5 Pro", "Max"),
        ("openai", "gpt-5.5", "GPT-5.5", "Large"),
        ("xai", "grok-4.7", "Grok 4.7", "Max"),
        ("xai", "grok-4.3", "Grok 4.3", "Large"),
        ("xai", "grok-3", "Grok 3", "Fast"),
        ("deepseek", "deepseek-v4-pro", "DeepSeek V4 Pro", "Large"),
        ("deepseek", "deepseek-reasoner", "DeepSeek Reasoner (R1)", "Reasoning"),
        ("deepseek", "deepseek-v4.1-flash", "DeepSeek V4.1 Flash", "Fast"),
        ("groq", "llama-3.3-70b-versatile", "Groq Llama 3.3 70B", "Fast"),
        ("mistral", "mistral-large-latest", "Mistral Large", "Large"),
        ("local", "glm-4-9b-q4", "GLM-4 9B Q4 (Local)", "Offline"),
        ("local", "qwen-2.5-1.5b-q8", "Qwen 2.5 1.5B Q8 (Local)", "Offline"),
        ("local", "gemma-3-1b-q8", "Gemma 3 1B Q8 (Local)", "Offline"),
        ("local", "llama-3.2-1b-q4", "Llama 3.2 1B Q4 (Local)", "Offline"),
        ("local", "qwen-2.5-0.5b-q4", "Qwen 2.5 0.5B Q4 (Local)", "Offline"),
        ("ollama", "llama3", "Ollama (llama3)", "Local"),
    ];

    let (active_model_name, active_model_tier) = if current_provider == "default" || current_model == "default" {
        ("Auto (Smart Routing)", "Fast")
    } else {
        model_catalog
            .iter()
            .find(|(p, m, _, _)| *p == current_provider && *m == current_model)
            .map(|(_, _, name, tier)| (*name, *tier))
            .unwrap_or((current_model.as_str(), "Custom"))
    };

    let agent_label = if let Some(ref pod) = active_pod {
        pod.title.clone()
    } else {
        "Master Agent".to_string()
    };

    let line_count = prompt_input.draft.read().split('\n').count().max(1);
    let textarea_rows = line_count.clamp(1, 8);

    rsx! {
        div { class: "w-full max-w-4xl mx-auto flex flex-col bg-[#121212] border border-[#222222] rounded-2xl px-3.5 py-2.5 shadow-2xl relative select-none mb-2",
            // Top Row: Agent Selector Pill (Left) & Subtle "+" File Attachment (Right)
            div { class: "flex items-center justify-between pb-1.5 mb-0.5 relative",
                // Agent Context Switcher Pill
                div { class: "relative flex items-center gap-1.5",
                    div {
                        class: "flex items-center gap-2 pl-3 pr-2.5 py-1 rounded-full text-xs font-mono font-medium bg-[#1c1c1c] hover:bg-[#262626] border border-[#2e2e2e] text-neutral-200 transition-colors cursor-pointer",
                        onclick: move |_| {
                            let curr = show_agent_dropdown();
                            show_agent_dropdown.set(!curr);
                            show_model_dropdown.set(false);
                        },
                        span { "{agent_label}" }
                        span { class: "text-neutral-500 text-[10px]", "▾" }

                        if active_pod.is_some() {
                            span {
                                class: "ml-0.5 w-4 h-4 rounded-full bg-neutral-800 hover:bg-neutral-600 hover:text-white text-neutral-400 flex items-center justify-center text-[9px] transition-all cursor-pointer",
                                title: "Return to main chat",
                                onclick: move |e| {
                                    e.stop_propagation();
                                    state.write().select_pod(None);
                                },
                                "✕"
                            }
                        }
                    }

                    // Agent Switcher Dropdown Popover
                    if show_agent_dropdown() {
                        div { class: "absolute top-9 left-0 z-50 min-w-[220px] bg-[#161616] border border-[#2a2a2a] rounded-xl shadow-2xl py-1 text-xs font-mono",
                            // Option: Master Agent
                            div {
                                class: "px-3 py-2 hover:bg-[#222222] text-neutral-300 hover:text-white cursor-pointer flex items-center justify-between border-b border-[#222222]",
                                onclick: move |_| {
                                    state.write().select_pod(None);
                                    show_agent_dropdown.set(false);
                                },
                                span { "Master Agent" }
                                if active_pod.is_none() {
                                    span { class: "text-emerald-400 text-xs", "✓" }
                                }
                            }

                            // Options: Connected Pods
                            for pod in pods {
                                {
                                    let pid = pod.id.clone();
                                    let ptitle = pod.title.clone();
                                    let is_curr = active_pod.as_ref().map(|p| p.id == pid).unwrap_or(false);
                                    rsx! {
                                        div {
                                            key: "{pid}",
                                            class: "px-3 py-2 hover:bg-[#222222] text-neutral-300 hover:text-white cursor-pointer flex items-center justify-between",
                                            onclick: move |_| {
                                                state.write().select_pod(Some(pid.clone()));
                                                show_agent_dropdown.set(false);
                                            },
                                            span { "{ptitle}" }
                                            if is_curr {
                                                span { class: "text-emerald-400 text-xs", "✓" }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Optional Patch Toggle Pill (Surfaces beside Master Agent when a patch is proposed)
                    if let Some(ref file_obj) = state.read().pending_patch {
                        {
                            let count = file_obj.patch.len();
                            let is_open = state.read().show_patch_viewer;
                            let count_str = if count == 1 { "1 file".to_string() } else { format!("{} files", count) };
                            let pill_class = if is_open {
                                "flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-medium bg-amber-950/40 hover:bg-amber-900/50 border border-amber-600/50 text-amber-300 transition-colors cursor-pointer"
                            } else {
                                "flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-medium bg-[#1c1c1c] hover:bg-[#262626] border border-amber-500/40 text-amber-400 transition-colors cursor-pointer"
                            };
                            rsx! {
                                button {
                                    class: "{pill_class}",
                                    title: "Show or hide proposal diffs",
                                    onclick: move |_| {
                                        let curr = state.read().show_patch_viewer;
                                        state.write().show_patch_viewer = !curr;
                                    },
                                    span { "Patch ({count_str})" }
                                    span { class: "text-[10px] text-amber-400/70", if is_open { "▴" } else { "▾" } }
                                }
                            }
                        }
                    }

                    // Optional SQL Toggle Pill (Surfaces beside Master Agent when a SQL query is pending)
                    if state.read().pending_sql.is_some() {
                        {
                            let is_sql_open = state.read().show_sql_inspector;
                            let pill_class = if is_sql_open {
                                "flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-medium bg-emerald-950/50 hover:bg-emerald-900/60 border border-emerald-600/50 text-emerald-300 transition-colors cursor-pointer shadow-sm"
                            } else {
                                "flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-medium bg-[#1c1c1c] hover:bg-[#262626] border border-emerald-500/40 text-emerald-400 transition-colors cursor-pointer"
                            };
                            rsx! {
                                button {
                                    class: "{pill_class}",
                                    title: "Show or hide SQL approval card",
                                    onclick: move |_| {
                                        let curr = state.read().show_sql_inspector;
                                        state.write().show_sql_inspector = !curr;
                                    },
                                    span { "SQL Approval" }
                                    span { class: "text-[10px] text-emerald-400/70", if is_sql_open { "▴" } else { "▾" } }
                                }
                            }
                        }
                    }
                }

                // Subtle "+" Button to Attach Files
                div { class: "flex items-center gap-1.5",
                    if !state.read().attached_files.is_empty() {
                        span { class: "text-[11px] font-mono text-neutral-400",
                            "{state.read().attached_files.len()} attached"
                        }
                    }
                    button {
                        class: "w-7 h-7 rounded-lg border border-[#262626] bg-[#181818] hover:bg-[#222222] text-neutral-400 hover:text-white flex items-center justify-center text-sm font-mono transition-colors cursor-pointer active:scale-95",
                        title: "Browse and attach files (+)",
                        onclick: move |_| {
                            pick_and_attach_files(state);
                        },
                        "+"
                    }
                }
            }

            // Attached Files Chips
            if !state.read().attached_files.is_empty() {
                div { class: "flex flex-wrap gap-1.5 mb-2",
                    for (idx, f) in state.read().attached_files.iter().enumerate() {
                        span {
                            key: "{f}_{idx}",
                            class: "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-mono bg-[#1c1c1c] border border-[#2a2a2a] text-neutral-200",
                            span { "{f}" }
                            button {
                                class: "hover:text-rose-400 text-neutral-500 font-bold ml-1 transition-colors text-[10px] cursor-pointer",
                                onclick: move |_| {
                                    state.write().remove_attached_file(idx);
                                },
                                "✕"
                            }
                        }
                    }
                }
            }

            // Warning Banner if prompt exceeds max length
            if is_overflow {
                div { class: "flex items-center justify-between gap-2 px-3 py-1.5 mb-2 text-xs font-mono rounded-lg bg-rose-950/60 border border-rose-800 text-rose-300",
                    span { "Prompt length ({char_count}/{max_chars}) exceeds limit. Please use '+' to attach files." }
                    span { class: "text-rose-400 font-bold shrink-0", "+{char_count - max_chars} chars" }
                }
            }

            // Scrollable Command Approval Box (when an active stage requests [EXEC_CMD])
            if let Some(pending_cmd) = state.read().pending_cmd_approval.clone() {
                div { class: "mb-2 p-2 rounded-lg bg-[#121212] border border-[#2a2a2a] flex flex-col gap-2",
                    textarea {
                        class: "w-full h-24 bg-[#0c0c0c] border border-[#242424] rounded-md p-2 text-xs font-mono text-neutral-200 resize-none focus:outline-none overflow-y-auto",
                        readonly: true,
                        value: "{pending_cmd.command}",
                    }
                    div { class: "flex items-center justify-end gap-2",
                        button {
                            class: "px-3 py-1 rounded-md text-xs font-medium bg-[#1d1d1d] hover:bg-[#272727] border border-[#303030] text-neutral-300 cursor-pointer transition-colors",
                            onclick: move |_| resolve_pending_cmd(state, false),
                            "Cancel"
                        }
                        button {
                            class: "px-3 py-1 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer transition-colors",
                            onclick: move |_| resolve_pending_cmd(state, true),
                            "OK"
                        }
                    }
                }
            }

            // Main Input Textarea
            textarea {
                key: "prompt-textarea-{prompt_input.revision}",
                class: "w-full bg-transparent border-0 resize-none text-sm text-neutral-100 placeholder-neutral-500 focus:outline-none font-sans py-0.5 leading-snug scrollbar-none transition-all disabled:opacity-50",
                rows: "{textarea_rows}",
                placeholder: "{placeholder_text}",
                disabled: !has_project || is_busy || downloading_model.read().is_some() || state.read().voice_mode,
                initial_value: "{prompt_input.display}",
                oninput: move |evt| prompt_input.capture(evt.value()),
                onkeydown: move |evt| {
                    if evt.key() == Key::Enter && !evt.modifiers().contains(Modifiers::SHIFT) {
                        evt.prevent_default();
                        submit_prompt(state, prompt_input);
                    }
                }
            }

            // Bottom Controls Row: Model Selector Pill, Multi-Agent Toggle, Char Count, Send Button
            div { class: "flex items-center justify-between pt-2 border-t border-[#1c1c1c] mt-1 relative flex-wrap gap-2",
                // Left Controls: Model Trigger Pill & Multi-Agent Toggle
                div { class: "flex items-center gap-2 relative",
                    // Model Selection Pill: > Gemini 2.5 Flash • Medium ▾
                    div { class: "relative",
                        button {
                            class: "px-3 py-1 text-xs font-mono rounded-lg bg-[#181818] hover:bg-[#202020] border border-[#2a2a2a] text-neutral-300 hover:text-white flex items-center gap-1.5 cursor-pointer transition-all",
                            disabled: is_busy || downloading_model.read().is_some(),
                            onclick: move |_| {
                                let curr = show_model_dropdown();
                                show_model_dropdown.set(!curr);
                                show_agent_dropdown.set(false);
                            },
                            span { class: "text-neutral-500", ">" }
                            span { class: "font-medium", "{active_model_name}" }
                            span { class: "text-neutral-500", "•" }
                            span { class: "text-neutral-400 text-[11px]", "{active_model_tier}" }
                            span { class: "text-neutral-500 text-[10px] ml-0.5", "▾" }
                        }

                        // Model Selection Dropdown Menu
                        if show_model_dropdown() {
                            div { class: "absolute bottom-10 left-0 z-50 w-72 max-h-72 overflow-y-auto bg-[#161616] border border-[#2a2a2a] rounded-xl shadow-2xl py-1 text-xs font-mono scrollbar-none",
                                for (p, m, name, tier) in model_catalog.iter().copied() {
                                    {
                                        let is_sel = current_provider == p && current_model == m;
                                        let p_str = p.to_string();
                                        let m_str = m.to_string();
                                        rsx! {
                                            div {
                                                key: "{p}:{m}",
                                                class: "px-3 py-2 hover:bg-[#222222] text-neutral-300 hover:text-white cursor-pointer flex items-center justify-between",
                                                onclick: move |_| {
                                                    state.write().active_provider = p_str.clone();
                                                    state.write().active_model = m_str.clone();

                                                    if let Some(ref root) = state.read().project_root
                                                        && let Ok(mut cfg) = uneven_core::infrastructure::config::loader::load_config(root) {
                                                            cfg.brain.provider = p_str.clone();
                                                            cfg.brain.model = m_str.clone();
                                                            let _ = uneven_core::infrastructure::config::loader::save_config(root, &cfg);
                                                        }

                                                    if p_str == "local" && !is_local_model_downloaded(&m_str) {
                                                        downloading_model.set(Some(m_str.clone()));
                                                        let target = m_str.clone();
                                                        spawn(async move {
                                                            let _ = ensure_local_model_files(&target).await;
                                                            downloading_model.set(None);
                                                        });
                                                    }

                                                    show_model_dropdown.set(false);
                                                },
                                                div { class: "flex items-center gap-2",
                                                    span { "{name}" }
                                                    span { class: "text-[10px] text-neutral-500", "({tier})" }
                                                }
                                                if is_sel {
                                                    span { class: "text-emerald-400 text-xs", "✓" }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Multi-Agent Toggle Pill
                    button {
                        class: if is_multi_agent {
                            "px-3 py-1 text-xs font-mono font-medium rounded-lg bg-emerald-950/40 border border-emerald-700/60 text-emerald-300 shadow-sm flex items-center gap-1.5 cursor-pointer transition-all"
                        } else {
                            "px-3 py-1 text-xs font-mono rounded-lg bg-[#181818] border border-[#2a2a2a] text-neutral-400 hover:text-neutral-200 hover:bg-[#222222] flex items-center gap-1.5 cursor-pointer transition-all"
                        },
                        disabled: is_busy,
                        title: "Toggle Multi-Agent Mode",
                        onclick: move |_| {
                            let curr = state.read().multi_agent_mode;
                            state.write().multi_agent_mode = !curr;
                        },
                        if is_multi_agent {
                            span { class: "w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" }
                            span { "Multi-Agent: ON" }
                        } else {
                            span { class: "w-1.5 h-1.5 rounded-full bg-neutral-600" }
                            span { "Multi-Agent: OFF" }
                        }
                    }
                }

                // Right Controls: Char Counter & Send Button
                div { class: "flex items-center gap-3",
                    span {
                        class: if is_overflow {
                            "text-[11px] font-mono text-rose-400 font-bold"
                        } else if is_approaching_limit {
                            "text-[11px] font-mono text-amber-400"
                        } else {
                            "text-[11px] font-mono text-neutral-500"
                        },
                        "{char_count}/{max_chars}"
                    }

                    // Voice Mode Toggle Button
                    {
                        let is_voice_active = state.read().voice_mode;
                        let btn_class = if is_voice_active {
                            "p-2 bg-rose-600 hover:bg-rose-500 text-white border-0 rounded-lg transition-all flex items-center justify-center cursor-pointer shadow-sm active:scale-95 disabled:opacity-20 disabled:cursor-not-allowed"
                        } else {
                            "p-2 bg-[#242424] hover:bg-[#323232] text-white border-0 rounded-lg transition-all flex items-center justify-center cursor-pointer disabled:opacity-20 disabled:cursor-not-allowed"
                        };
                        let btn_title = if is_voice_active { "Stop Voice Mode" } else { "Start Voice Mode" };
                        rsx! {
                            button {
                                class: "{btn_class}",
                                title: "{btn_title}",
                                disabled: !has_project || downloading_model.read().is_some(),
                                onclick: move |_| {
                                    let currently_active = state.read().voice_mode;
                                    if currently_active {
                                        state.read().voice_runtime.cancel.store(true, std::sync::atomic::Ordering::Relaxed);
                                        let mut s = state.write();
                                        s.voice_mode = false;
                                        s.voice_speaking = false;
                                        return;
                                    }

                                    state.read().voice_runtime.cancel.store(false, std::sync::atomic::Ordering::Relaxed);
                                    state.write().voice_mode = true;

                                    spawn(async move {
                                        loop {
                                            if !state.read().voice_mode {
                                                break;
                                            }
                                            if state.read().is_reasoning || state.read().voice_speaking {
                                                tokio::time::sleep(std::time::Duration::from_millis(120)).await;
                                                continue;
                                            }
                                            let Some(engine) = state.read().voice_runtime.engine.clone() else {
                                                state.write().voice_mode = false;
                                                break;
                                            };
                                            let cancel = state.read().voice_runtime.cancel.clone();
                                            match engine.listen_prompt(cancel).await {
                                                Ok(Some(transcript)) => {
                                                    if !state.read().voice_mode {
                                                        break;
                                                    }
                                                    let text = transcript.text.trim().to_string();
                                                    if !text.is_empty() && !state.read().is_reasoning {
                                                        prompt_input.set_programmatic(text);
                                                        submit_prompt(state, prompt_input);
                                                    }
                                                }
                                                Ok(None) => {
                                                    if !state.read().voice_mode {
                                                        break;
                                                    }
                                                }
                                                Err(e) => {
                                                    let err_msg = uneven_core::infrastructure::utils::error_sanitizer::sanitize_error_msg(&e.to_string());
                                                    let mut s = state.write();
                                                    s.voice_mode = false;
                                                    s.voice_speaking = false;
                                                    s.push_message(
                                                        MessageRole::Assistant,
                                                        format!("Voice capture unavailable: {}", err_msg),
                                                        Vec::new(),
                                                    );
                                                    break;
                                                }
                                            }
                                        }
                                    });
                                },
                                if is_voice_active {
                                    span { class: "andrsrxn--sound-wave-off w-4 h-4 text-white" }
                                } else {
                                    span { class: "andrsrxn--sound-wave w-4 h-4 text-white" }
                                }
                            }
                        }
                    }

                    if is_busy {
                        button {
                            class: "px-4 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-lg text-xs font-mono transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95",
                            title: "Stop execution",
                            onclick: move |_| state.write().cancel_active_inference(),
                            span { class: "w-2.5 h-2.5 bg-white rounded-[2px] shrink-0" }
                            span { "Stop" }
                        }
                    } else {
                        button {
                            class: "px-4 py-1.5 bg-neutral-100 hover:bg-white text-black font-semibold rounded-lg text-xs font-mono transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-20 disabled:cursor-not-allowed shadow-sm active:scale-95",
                            disabled: !has_project || downloading_model.read().is_some() || prompt_input.draft.read().trim().is_empty() || is_overflow || state.read().voice_mode,
                            onclick: move |_| submit_prompt(state, prompt_input),
                            span { "Send ↑" }
                        }
                    }
                }
            }
        }
    }
}

