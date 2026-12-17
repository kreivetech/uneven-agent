use crate::state::{AppState, EditorState};
use dioxus::prelude::*;
use uneven_core::application::GitService;
use uneven_core::infrastructure::git::GitRepoSnapshot;

fn refresh_git_snapshot(
    root_path: String,
    mut snapshot: Signal<Option<GitRepoSnapshot>>,
    mut selected_remote: Signal<String>,
    mut loading: Signal<bool>,
    mut error_msg: Signal<Option<String>>,
) {
    spawn(async move {
        loading.set(true);
        match GitService::get_snapshot(root_path, 40).await {
            Ok(snap) => {
                if selected_remote.read().is_empty()
                    && let Some(first) = snap.remotes.first()
                {
                    selected_remote.set(first.name.clone());
                }
                snapshot.set(Some(snap));
                error_msg.set(None);
            }
            Err(e) => {
                error_msg.set(Some(e.to_string()));
            }
        }
        loading.set(false);
    });
}

#[component]
pub fn GitPanel() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let mut editor_state = use_context::<Signal<EditorState>>();

    let project_root_str = state
        .read()
        .project_root
        .as_ref()
        .map(|p| p.to_string_lossy().to_string());

    let mut active_tab = use_signal(|| "changes"); // "changes" | "branches" | "graph"
    let snapshot = use_signal(|| Option::<GitRepoSnapshot>::None);
    let loading = use_signal(|| false);
    let mut busy = use_signal(|| false);
    let mut error_msg = use_signal(|| Option::<String>::None);
    let mut status_msg = use_signal(|| Option::<String>::None);
    let mut selected_remote = use_signal(|| "origin".to_string());
    let mut remote_menu_open = use_signal(|| false);
    let mut commit_msg = crate::utils::BufferedInput::use_buffered_input();
    let mut new_branch_name = crate::utils::BufferedInput::use_buffered_input();
    let mut checkout_new_branch = use_signal(|| true);

    use_effect(use_reactive(&project_root_str, move |root_opt| {
        if let Some(root) = root_opt {
            refresh_git_snapshot(root, snapshot, selected_remote, loading, error_msg);
        }
    }));

    let Some(root_str) = project_root_str else {
        return rsx! {
            aside { class: "w-80 lg:w-96 bg-[#0e0e0e] border-l border-[#1c1c1c] flex flex-col shrink-0 select-none",
                div { class: "h-10 px-3 border-b border-[#1c1c1c] flex items-center justify-between",
                    span { class: "text-xs font-mono font-semibold text-neutral-200", "Git" }
                    button {
                        class: "text-neutral-500 hover:text-white text-xs cursor-pointer px-1",
                        onclick: move |_| state.write().show_git_panel = false,
                        "✕"
                    }
                }
                div { class: "p-4 text-xs text-neutral-500 font-sans text-center",
                    "Open a project folder to manage Git & GitHub."
                }
            }
        };
    };

    let snap_read = snapshot.read().clone();
    let current_branch = snap_read
        .as_ref()
        .map(|s| s.current_branch.clone())
        .unwrap_or_else(|| "—".to_string());
    let remotes = snap_read
        .as_ref()
        .map(|s| s.remotes.clone())
        .unwrap_or_default();
    let branches = snap_read
        .as_ref()
        .map(|s| s.branches.clone())
        .unwrap_or_default();
    let commits = snap_read
        .as_ref()
        .map(|s| s.commits.clone())
        .unwrap_or_default();
    let changes = snap_read
        .as_ref()
        .map(|s| s.changes.clone())
        .unwrap_or_default();

    let current_branch_meta = branches.iter().find(|b| b.is_current).cloned();
    let ahead = current_branch_meta.as_ref().map(|b| b.ahead).unwrap_or(0);
    let behind = current_branch_meta.as_ref().map(|b| b.behind).unwrap_or(0);

    let root_refresh = root_str.clone();
    let root_fetch = root_str.clone();
    let root_pull = root_str.clone();
    let root_push = root_str.clone();
    let root_stage_all = root_str.clone();
    let root_commit = root_str.clone();
    let root_commit_push = root_str.clone();
    let root_create_branch = root_str.clone();

    let branch_for_pull = current_branch.clone();
    let branch_for_push = current_branch.clone();
    let branch_for_commit_push = current_branch.clone();

    let is_busy = *busy.read() || *loading.read();

    rsx! {
        aside { class: "w-80 lg:w-96 bg-[#0e0e0e] border-l border-[#1c1c1c] flex flex-col shrink-0 select-none min-h-0 overflow-hidden",
            // Header
            div { class: "px-3 py-2 border-b border-[#1c1c1c] flex flex-col gap-2 shrink-0 bg-[#101010]",
                div { class: "flex items-center justify-between gap-2",
                    div { class: "flex items-center gap-2 min-w-0",
                        span { class: "text-xs font-mono font-semibold text-neutral-100", "Git" }
                        span { class: "px-1.5 py-0.5 rounded bg-cyan-950/50 border border-cyan-800/50 text-cyan-300 text-[10px] font-mono truncate",
                            "{current_branch}"
                        }
                        if ahead > 0 || behind > 0 {
                            span { class: "text-[10px] font-mono text-neutral-400 shrink-0",
                                "+{ahead}/-{behind}"
                            }
                        }
                    }
                    div { class: "flex items-center gap-1 shrink-0",
                        button {
                            class: "p-1.5 rounded bg-[#1a1a1a] hover:bg-[#242424] border border-[#2a2a2a] text-neutral-300 cursor-pointer disabled:opacity-50 flex items-center justify-center",
                            disabled: is_busy,
                            title: "Refresh status",
                            onclick: move |_| {
                                refresh_git_snapshot(root_refresh.clone(), snapshot, selected_remote, loading, error_msg);
                            },
                            span { class: "ui-icon icon-refresh text-xs" }
                        }
                        button {
                            class: "p-1.5 rounded text-neutral-500 hover:text-white cursor-pointer flex items-center justify-center",
                            title: "Close Git panel",
                            onclick: move |_| state.write().show_git_panel = false,
                            span { class: "ui-icon icon-close text-xs" }
                        }
                    }
                }

                // Remote selector (custom dark dropdown for WebKitGTK) & sync actions
                div { class: "flex items-center justify-between gap-1.5 relative",
                    div { class: "relative flex-1 min-w-0",
                        button {
                            class: "w-full bg-[#161616] hover:bg-[#1c1c1c] border border-[#2a2a2a] rounded px-2 py-1 text-[10px] font-mono text-neutral-200 flex items-center justify-between gap-1.5 cursor-pointer",
                            onclick: move |_| {
                                let cur = *remote_menu_open.read();
                                remote_menu_open.set(!cur);
                            },
                            span { class: "truncate",
                                if remotes.is_empty() {
                                    "no remote"
                                } else {
                                    {
                                        let cur_rem = selected_remote.read().clone();
                                        let is_gh = remotes.iter().any(|r| r.name == cur_rem && r.is_github);
                                        if is_gh { format!("{} (GitHub)", cur_rem) } else { cur_rem }
                                    }
                                }
                            }
                            span { class: "ui-icon icon-chevron-down text-[10px] text-neutral-400" }
                        }
                        if *remote_menu_open.read() && !remotes.is_empty() {
                            div { class: "absolute left-0 right-0 top-full mt-1 bg-[#141414] border border-[#2a2a2a] rounded-lg shadow-xl z-30 py-1 flex flex-col",
                                for rem in remotes.iter() {
                                    {
                                        let r_name = rem.name.clone();
                                        let is_sel = *selected_remote.read() == r_name;
                                        rsx! {
                                            button {
                                                key: "{rem.name}",
                                                class: if is_sel {
                                                    "w-full text-left px-2.5 py-1 text-[10px] font-mono bg-cyan-950/50 text-cyan-300 cursor-pointer"
                                                } else {
                                                    "w-full text-left px-2.5 py-1 text-[10px] font-mono text-neutral-300 hover:bg-[#1f1f1f] hover:text-white cursor-pointer"
                                                },
                                                onclick: move |_| {
                                                    selected_remote.set(r_name.clone());
                                                    remote_menu_open.set(false);
                                                },
                                                if rem.is_github { "{rem.name} (GitHub)" } else { "{rem.name}" }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    button {
                        class: "px-2 py-1 rounded bg-[#1a1a1a] hover:bg-[#242424] border border-[#2a2a2a] text-[10px] font-mono text-neutral-300 cursor-pointer disabled:opacity-50 flex items-center gap-1",
                        disabled: is_busy,
                        onclick: move |_| {
                            let r = root_fetch.clone();
                            spawn(async move {
                                busy.set(true);
                                error_msg.set(None);
                                match GitService::fetch(r.clone()).await {
                                    Ok(_) => {
                                        status_msg.set(Some("Fetched remotes.".to_string()));
                                        refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg);
                                    }
                                    Err(e) => error_msg.set(Some(e.to_string())),
                                }
                                busy.set(false);
                            });
                        },
                        span { class: "ui-icon icon-refresh text-[10px]" }
                        span { "Fetch" }
                    }
                    button {
                        class: "px-2 py-1 rounded bg-[#1a1a1a] hover:bg-[#242424] border border-[#2a2a2a] text-[10px] font-mono text-neutral-300 cursor-pointer disabled:opacity-50 flex items-center gap-1",
                        disabled: is_busy || remotes.is_empty(),
                        onclick: move |_| {
                            let r = root_pull.clone();
                            let rem = selected_remote.read().clone();
                            let br = branch_for_pull.clone();
                            spawn(async move {
                                busy.set(true);
                                error_msg.set(None);
                                match GitService::pull(r.clone(), rem, br).await {
                                    Ok(_) => {
                                        status_msg.set(Some("Pulled latest changes.".to_string()));
                                        refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg);
                                    }
                                    Err(e) => error_msg.set(Some(e.to_string())),
                                }
                                busy.set(false);
                            });
                        },
                        span { class: "ui-icon icon-download text-[10px]" }
                        span { "Pull" }
                    }
                    button {
                        class: "px-2 py-1 rounded bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-700/50 text-[10px] font-mono text-emerald-300 cursor-pointer disabled:opacity-50 flex items-center gap-1",
                        disabled: is_busy || remotes.is_empty(),
                        onclick: move |_| {
                            let r = root_push.clone();
                            let rem = selected_remote.read().clone();
                            let br = branch_for_push.clone();
                            spawn(async move {
                                busy.set(true);
                                error_msg.set(None);
                                match GitService::push(r.clone(), rem, br, true).await {
                                    Ok(_) => {
                                        status_msg.set(Some("Pushed to remote.".to_string()));
                                        refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg);
                                    }
                                    Err(e) => error_msg.set(Some(e.to_string())),
                                }
                                busy.set(false);
                            });
                        },
                        span { class: "ui-icon icon-upload text-[10px]" }
                        span { "Push" }
                    }
                }

                // Segmented sub-tabs
                div { class: "flex items-center gap-1 p-0.5 bg-[#151515] rounded-lg border border-[#222222]",
                    button {
                        class: if *active_tab.read() == "changes" {
                            "flex-1 py-1 rounded-md bg-[#222222] text-neutral-100 text-[10px] font-mono font-medium cursor-pointer"
                        } else {
                            "flex-1 py-1 rounded-md text-neutral-500 hover:text-neutral-300 text-[10px] font-mono cursor-pointer"
                        },
                        onclick: move |_| active_tab.set("changes"),
                        "Changes ({changes.len()})"
                    }
                    button {
                        class: if *active_tab.read() == "branches" {
                            "flex-1 py-1 rounded-md bg-[#222222] text-neutral-100 text-[10px] font-mono font-medium cursor-pointer"
                        } else {
                            "flex-1 py-1 rounded-md text-neutral-500 hover:text-neutral-300 text-[10px] font-mono cursor-pointer"
                        },
                        onclick: move |_| active_tab.set("branches"),
                        "Branches ({branches.len()})"
                    }
                    button {
                        class: if *active_tab.read() == "graph" {
                            "flex-1 py-1 rounded-md bg-[#222222] text-neutral-100 text-[10px] font-mono font-medium cursor-pointer"
                        } else {
                            "flex-1 py-1 rounded-md text-neutral-500 hover:text-neutral-300 text-[10px] font-mono cursor-pointer"
                        },
                        onclick: move |_| active_tab.set("graph"),
                        "Tree"
                    }
                }
            }

            // Feedback banner
            if let Some(ref err) = *error_msg.read() {
                div { class: "px-3 py-1.5 bg-rose-950/50 border-b border-rose-800/50 text-[10px] font-mono text-rose-300 flex items-center justify-between gap-2 shrink-0",
                    span { class: "truncate", title: "{err}", "{err}" }
                    button { class: "text-rose-400 hover:text-white cursor-pointer", onclick: move |_| error_msg.set(None), "✕" }
                }
            } else if let Some(ref msg) = *status_msg.read() {
                div { class: "px-3 py-1.5 bg-emerald-950/40 border-b border-emerald-800/40 text-[10px] font-mono text-emerald-300 flex items-center justify-between gap-2 shrink-0",
                    span { class: "truncate", "{msg}" }
                    button { class: "text-emerald-400 hover:text-white cursor-pointer", onclick: move |_| status_msg.set(None), "✕" }
                }
            }

            // Tab Body
            if *active_tab.read() == "changes" {
                div { class: "flex-1 flex flex-col min-h-0 overflow-hidden",
                    div { class: "px-3 py-1.5 border-b border-[#181818] flex items-center justify-between shrink-0",
                        span { class: "text-[10px] font-mono text-neutral-500 uppercase", "Working Tree" }
                        button {
                            class: "px-2 py-0.5 rounded bg-[#1a1a1a] hover:bg-[#242424] border border-[#2a2a2a] text-[10px] font-mono text-neutral-300 cursor-pointer disabled:opacity-50",
                            disabled: is_busy || changes.is_empty(),
                            onclick: move |_| {
                                let r = root_stage_all.clone();
                                spawn(async move {
                                    busy.set(true);
                                    match GitService::stage_all(r.clone()).await {
                                        Ok(_) => refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg),
                                        Err(e) => error_msg.set(Some(e.to_string())),
                                    }
                                    busy.set(false);
                                });
                            },
                            "Stage All"
                        }
                    }

                    div { class: "flex-1 overflow-y-auto px-2 py-1.5 flex flex-col gap-1 min-h-0",
                        if changes.is_empty() {
                            div { class: "py-6 text-center text-[11px] font-mono text-neutral-600",
                                "Working tree clean."
                            }
                        } else {
                            for ch in changes.iter() {
                                {
                                    let path_open = ch.path.clone();
                                    let root_diff = root_str.clone();
                                    let path_stage = ch.path.clone();
                                    let root_stage = root_str.clone();
                                    let is_staged = ch.staged;
                                    let badge_cls = match ch.status_label.as_str() {
                                        "A" => "text-emerald-400",
                                        "D" => "text-rose-400",
                                        "??" => "text-amber-300",
                                        _ => "text-cyan-300",
                                    };

                                    rsx! {
                                        div {
                                            key: "{ch.path}",
                                            class: "group flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-[#161616] text-[11px] font-mono",
                                            div {
                                                class: "flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer",
                                                title: "View diff in editor",
                                                onclick: move |_| {
                                                    let r = root_diff.clone();
                                                    let p = path_open.clone();
                                                    spawn(async move {
                                                        match GitService::get_file_diff(r, p.clone()).await {
                                                            Ok(diff_text) => {
                                                                editor_state.write().open_diff_tab(format!("diff: {}", p), diff_text);
                                                            }
                                                            Err(e) => error_msg.set(Some(e.to_string())),
                                                        }
                                                    });
                                                },
                                                span { class: "text-[10px] font-bold w-4 shrink-0 {badge_cls}", "{ch.status_label}" }
                                                span { class: "truncate text-neutral-300 group-hover:text-white", "{ch.path}" }
                                            }
                                            button {
                                                class: if is_staged {
                                                    "px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/50 text-emerald-300 text-[9px] cursor-pointer shrink-0"
                                                } else {
                                                    "p-1 rounded bg-[#1c1c1c] hover:bg-[#262626] border border-[#2e2e2e] text-neutral-400 hover:text-white cursor-pointer shrink-0 flex items-center justify-center"
                                                },
                                                title: if is_staged { "Unstage file" } else { "Stage file" },
                                                onclick: move |_| {
                                                    let r = root_stage.clone();
                                                    let p = path_stage.clone();
                                                    spawn(async move {
                                                        let res = if is_staged {
                                                            GitService::unstage_file(r.clone(), p).await
                                                        } else {
                                                            GitService::stage_file(r.clone(), p).await
                                                        };
                                                        match res {
                                                            Ok(_) => refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg),
                                                            Err(e) => error_msg.set(Some(e.to_string())),
                                                        }
                                                    });
                                                },
                                                if is_staged {
                                                    "Staged"
                                                } else {
                                                    span { class: "ui-icon icon-plus text-[10px]" }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Deterministic Commit Box (No AI)
                    div { class: "p-2.5 border-t border-[#1c1c1c] bg-[#101010] flex flex-col gap-2 shrink-0",
                        textarea {
                            key: "git-commit-msg-{commit_msg.revision}",
                            class: "w-full h-20 bg-[#151515] border border-[#2a2a2a] focus:border-cyan-700 rounded-lg p-2 text-xs font-mono text-neutral-200 placeholder-neutral-600 focus:outline-none resize-none select-text",
                            placeholder: "Commit message...",
                            initial_value: "{commit_msg.display}",
                            oninput: move |evt| commit_msg.capture(evt.value()),
                        }
                        div { class: "flex items-center gap-1.5",
                            button {
                                class: "flex-1 py-1.5 rounded-lg bg-neutral-100 hover:bg-white text-black font-mono font-semibold text-[11px] cursor-pointer disabled:opacity-40 transition-colors",
                                disabled: is_busy || commit_msg.draft.read().trim().is_empty(),
                                onclick: move |_| {
                                    let r = root_commit.clone();
                                    let msg = commit_msg.text();
                                    spawn(async move {
                                        busy.set(true);
                                        error_msg.set(None);
                                        match GitService::commit(r.clone(), msg).await {
                                            Ok(oid) => {
                                                let short: String = oid.chars().take(7).collect();
                                                commit_msg.clear();
                                                status_msg.set(Some(format!("Committed {}", short)));
                                                refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg);
                                            }
                                            Err(e) => error_msg.set(Some(e.to_string())),
                                        }
                                        busy.set(false);
                                    });
                                },
                                "Send"
                            }
                            button {
                                class: "px-2.5 py-1.5 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-700/50 text-emerald-300 font-mono text-[11px] cursor-pointer disabled:opacity-40 transition-colors",
                                disabled: is_busy || commit_msg.draft.read().trim().is_empty() || remotes.is_empty(),
                                onclick: move |_| {
                                    let r = root_commit_push.clone();
                                    let msg = commit_msg.text();
                                    let rem = selected_remote.read().clone();
                                    let br = branch_for_commit_push.clone();
                                    spawn(async move {
                                        busy.set(true);
                                        error_msg.set(None);
                                        match GitService::commit(r.clone(), msg).await {
                                            Ok(oid) => {
                                                let short: String = oid.chars().take(7).collect();
                                                commit_msg.clear();
                                                match GitService::push(r.clone(), rem, br, true).await {
                                                    Ok(_) => status_msg.set(Some(format!("Committed {} & pushed", short))),
                                                    Err(e) => error_msg.set(Some(e.to_string())),
                                                }
                                                refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg);
                                            }
                                            Err(e) => error_msg.set(Some(e.to_string())),
                                        }
                                        busy.set(false);
                                    });
                                },
                                "Commit & Push"
                            }
                        }
                    }
                }
            } else if *active_tab.read() == "branches" {
                div { class: "flex-1 flex flex-col min-h-0 overflow-hidden",
                    // Create Branch Row
                    div { class: "p-2.5 border-b border-[#1c1c1c] flex flex-col gap-1.5 shrink-0",
                        div { class: "flex items-center gap-1.5",
                            input {
                                key: "git-branch-input-{new_branch_name.revision}",
                                class: "flex-1 bg-[#151515] border border-[#2a2a2a] focus:border-cyan-700 rounded px-2 py-1 text-[11px] font-mono text-neutral-200 placeholder-neutral-600 focus:outline-none select-text",
                                placeholder: "New branch (e.g. feat/auth)",
                                initial_value: "{new_branch_name.display}",
                                oninput: move |evt| new_branch_name.capture(evt.value()),
                            }
                            button {
                                class: "px-2.5 py-1 rounded bg-cyan-950/60 hover:bg-cyan-900/60 border border-cyan-700/50 text-cyan-300 text-[10px] font-mono cursor-pointer disabled:opacity-40 shrink-0",
                                disabled: is_busy || new_branch_name.draft.read().trim().is_empty(),
                                onclick: move |_| {
                                    let r = root_create_branch.clone();
                                    let name = new_branch_name.text();
                                    let do_checkout = *checkout_new_branch.read();
                                    spawn(async move {
                                        busy.set(true);
                                        error_msg.set(None);
                                        match GitService::create_branch(r.clone(), name.clone(), do_checkout).await {
                                            Ok(_) => {
                                                new_branch_name.clear();
                                                status_msg.set(Some(format!("Created branch {}", name.trim())));
                                                refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg);
                                            }
                                            Err(e) => error_msg.set(Some(e.to_string())),
                                        }
                                        busy.set(false);
                                    });
                                },
                                "+ Branch"
                            }
                        }
                        label { class: "flex items-center gap-1.5 text-[10px] font-mono text-neutral-400 cursor-pointer",
                            input {
                                r#type: "checkbox",
                                checked: *checkout_new_branch.read(),
                                onchange: move |evt| checkout_new_branch.set(evt.checked()),
                            }
                            span { "Checkout after creating" }
                        }
                    }

                    // Local & Remote Branches List
                    div { class: "flex-1 overflow-y-auto p-2 flex flex-col gap-1 min-h-0",
                        for br in branches.iter() {
                            {
                                let br_name_co = br.name.clone();
                                let br_name_del = br.name.clone();
                                let root_co = root_str.clone();
                                let root_del = root_str.clone();
                                let is_cur = br.is_current;
                                let is_rem = br.is_remote;
                                let rem_name = br.remote_name.clone().unwrap_or_else(|| "origin".to_string());

                                rsx! {
                                    div {
                                        key: "{br.name}",
                                        class: if is_cur {
                                            "flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-cyan-950/40 border border-cyan-800/50 text-[11px] font-mono"
                                        } else {
                                            "group flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:bg-[#161616] text-[11px] font-mono"
                                        },
                                        div {
                                            class: if !is_rem && !is_cur { "flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer" } else { "flex items-center gap-1.5 min-w-0 flex-1" },
                                            onclick: move |_| {
                                                if !is_rem && !is_cur {
                                                    let r = root_co.clone();
                                                    let b = br_name_co.clone();
                                                    spawn(async move {
                                                        busy.set(true);
                                                        match GitService::checkout_branch(r.clone(), b.clone()).await {
                                                            Ok(_) => {
                                                                status_msg.set(Some(format!("Switched to {}", b)));
                                                                refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg);
                                                            }
                                                            Err(e) => error_msg.set(Some(e.to_string())),
                                                        }
                                                        busy.set(false);
                                                    });
                                                }
                                            },
                                            span { class: if is_rem { "text-[9px] px-1 rounded bg-[#1b1b1b] text-neutral-500" } else if is_cur { "text-cyan-400 text-[10px]" } else { "text-neutral-600 text-[10px]" },
                                                if is_rem { "rem" } else if is_cur { "●" } else { "○" }
                                            }
                                            span { class: if is_cur { "truncate text-white font-medium" } else if is_rem { "truncate text-neutral-400" } else { "truncate text-neutral-300" },
                                                "{br.name}"
                                            }
                                        }
                                        if !is_cur {
                                            button {
                                                class: "p-1 rounded bg-[#1a1a1a] hover:bg-rose-950/60 border border-[#2a2a2a] hover:border-rose-800/60 text-neutral-400 hover:text-rose-300 cursor-pointer shrink-0 flex items-center justify-center",
                                                title: if is_rem { "Delete remote branch" } else { "Delete local branch" },
                                                onclick: move |_| {
                                                    let r = root_del.clone();
                                                    let b = br_name_del.clone();
                                                    let rn = rem_name.clone();
                                                    spawn(async move {
                                                        busy.set(true);
                                                        let res = if is_rem {
                                                            let short_br = b.strip_prefix(&format!("{}/", rn)).unwrap_or(&b).to_string();
                                                            GitService::delete_remote_branch(r.clone(), rn, short_br).await.map(|_| ())
                                                        } else {
                                                            GitService::delete_branch(r.clone(), b.clone(), false).await
                                                        };
                                                        match res {
                                                            Ok(_) => {
                                                                status_msg.set(Some(format!("Deleted branch {}", b)));
                                                                refresh_git_snapshot(r, snapshot, selected_remote, loading, error_msg);
                                                            }
                                                            Err(e) => error_msg.set(Some(e.to_string())),
                                                        }
                                                        busy.set(false);
                                                    });
                                                },
                                                span { class: "ui-icon icon-trash text-[10px]" }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            } else {
                // Graph / Commit Tree
                div { class: "flex-1 overflow-y-auto p-2 flex flex-col gap-1.5 min-h-0",
                    if commits.is_empty() {
                        div { class: "py-6 text-center text-[11px] font-mono text-neutral-600",
                            "No commits found."
                        }
                    } else {
                        for commit in commits.iter() {
                            {
                                let r_commit = root_str.clone();
                                let c_id = commit.id.clone();
                                let c_short = commit.short_id.clone();

                                rsx! {
                                    div {
                                        key: "{commit.id}",
                                        class: "px-2.5 py-2 rounded-lg bg-[#131313] hover:bg-[#181818] border border-[#1f1f1f] hover:border-cyan-800/50 flex flex-col gap-1 cursor-pointer transition-colors",
                                        title: "View commit diff in editor",
                                        onclick: move |_| {
                                            let r = r_commit.clone();
                                            let id = c_id.clone();
                                            let short = c_short.clone();
                                            spawn(async move {
                                                match GitService::get_commit_details(r, id).await {
                                                    Ok(details) => {
                                                        editor_state.write().open_diff_tab(format!("commit: {}", short), details);
                                                    }
                                                    Err(e) => error_msg.set(Some(e.to_string())),
                                                }
                                            });
                                        },
                                        div { class: "flex items-center justify-between gap-2",
                                            div { class: "flex items-center gap-1.5 flex-wrap min-w-0",
                                                span { class: "text-[10px] font-mono text-cyan-400 font-semibold", "{commit.short_id}" }
                                                for r_label in commit.refs.iter() {
                                                    span { class: "px-1 py-0.2 rounded bg-emerald-950/50 border border-emerald-800/40 text-emerald-300 text-[9px] font-mono",
                                                        "{r_label}"
                                                    }
                                                }
                                            }
                                            if commit.parent_ids.len() > 1 {
                                                span { class: "text-[9px] font-mono text-amber-300 shrink-0", "merge" }
                                            }
                                        }
                                        div { class: "text-[11px] font-sans text-neutral-200 leading-snug line-clamp-2",
                                            "{commit.message}"
                                        }
                                        div { class: "text-[10px] font-mono text-neutral-500 flex items-center justify-between",
                                            span { class: "truncate", "{commit.author}" }
                                            if let Some(first_parent) = commit.parent_ids.first() {
                                                span { class: "text-[9px] text-neutral-600",
                                                    "↳ {first_parent.chars().take(7).collect::<String>()}"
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
        }
    }
}
