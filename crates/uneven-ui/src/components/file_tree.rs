#![allow(dead_code)]
use crate::state::{AppState, EditorState};
use crate::utils::BufferedInput;
use dioxus::prelude::*;
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CreateKind {
    File,
    Folder,
}

fn create_workspace_entry(
    root: &Path,
    base_dir: &Path,
    raw_name: &str,
    kind: CreateKind,
) -> Result<String, String> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return Err(match kind {
            CreateKind::File => "Enter a file name.".to_string(),
            CreateKind::Folder => "Enter a folder name.".to_string(),
        });
    }

    let rel_input = Path::new(trimmed);
    if rel_input.is_absolute()
        || rel_input
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
    {
        return Err("Use a relative path inside the project.".to_string());
    }

    let target = base_dir.join(rel_input);
    match kind {
        CreateKind::File => {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|_| "Could not create parent folder.".to_string())?;
            }
            match fs::OpenOptions::new().write(true).create_new(true).open(&target) {
                Ok(_) => {
                    let rel = target
                        .strip_prefix(root)
                        .unwrap_or(&target)
                        .to_string_lossy()
                        .replace('\\', "/");
                    Ok(rel)
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    Err("File already exists.".to_string())
                }
                Err(_) => Err("Failed to create file.".to_string()),
            }
        }
        CreateKind::Folder => {
            if target.exists() {
                return Err("Folder already exists.".to_string());
            }
            fs::create_dir_all(&target).map_err(|_| "Failed to create folder.".to_string())?;
            let rel = target
                .strip_prefix(root)
                .unwrap_or(&target)
                .to_string_lossy()
                .replace('\\', "/");
            Ok(rel)
        }
    }
}

fn backup_dir_files_to_obsolete(
    root: &Path,
    dir: &Path,
    snapshots: Option<&uneven_core::infrastructure::snapshots::SnapshotManager>,
    snapshot_ids: &mut Vec<String>,
) {
    if let Ok(read_dir) = fs::read_dir(dir) {
        for entry in read_dir.flatten() {
            let path = entry.path();
            if path.is_dir() {
                backup_dir_files_to_obsolete(root, &path, snapshots, snapshot_ids);
            } else {
                let rel = path
                    .strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/");
                if let Some(mgr) = snapshots {
                    if let Ok(snap) = mgr.take(&rel, "ide_file_tree_delete") {
                        snapshot_ids.push(snap.id);
                    }
                }
                uneven_core::infrastructure::patch::backup_to_obsolete(root, &path, &rel);
            }
        }
    }
}

fn backup_and_delete_entry(
    root: &Path,
    target: &Path,
    is_dir: bool,
) -> Result<Vec<String>, String> {
    if target == root {
        return Err("Cannot delete project root.".to_string());
    }
    let rel = target
        .strip_prefix(root)
        .unwrap_or(target)
        .to_string_lossy()
        .replace('\\', "/");
    if rel == ".uneven" || rel.starts_with(".uneven/") || rel == ".git" || rel.starts_with(".git/") {
        return Err("Protected system directory.".to_string());
    }

    let snap_mgr = uneven_core::infrastructure::snapshots::SnapshotManager::new(root).ok();
    let mut snapshot_ids = Vec::new();

    if is_dir {
        backup_dir_files_to_obsolete(root, target, snap_mgr.as_ref(), &mut snapshot_ids);
        fs::remove_dir_all(target).map_err(|_| "Failed to delete folder.".to_string())?;
    } else {
        if let Some(ref mgr) = snap_mgr {
            if let Ok(snap) = mgr.take(&rel, "ide_file_tree_delete") {
                snapshot_ids.push(snap.id);
            }
        }
        uneven_core::infrastructure::patch::backup_to_obsolete(root, target, &rel);
        fs::remove_file(target).map_err(|_| "Failed to delete file.".to_string())?;
    }

    Ok(snapshot_ids)
}

fn restore_last_deleted_entry(mut state: Signal<AppState>) -> bool {
    let maybe_root = state.read().project_root.clone();
    let Some(root) = maybe_root else {
        return false;
    };
    let Some(snapshot_ids) = state.write().file_undo_stack.pop() else {
        return false;
    };
    let Ok(mgr) = uneven_core::infrastructure::snapshots::SnapshotManager::new(&root) else {
        return false;
    };
    let mut restored_any = false;
    for snap_id in snapshot_ids {
        if mgr.restore(&snap_id).is_ok() {
            restored_any = true;
        }
    }
    restored_any
}

#[component]
fn NewEntryRow(
    base_dir: PathBuf,
    depth: usize,
    kind: CreateKind,
    on_created: EventHandler<String>,
    on_cancel: EventHandler<()>,
) -> Element {
    let state = use_context::<Signal<AppState>>();
    let mut name_input = BufferedInput::use_buffered_input();
    let mut err_msg = use_signal(|| None::<String>);
    let padding_left = format!("{}px", (depth * 10) + 6);
    let placeholder = match kind {
        CreateKind::File => "file_name.ext",
        CreateKind::Folder => "folder_name",
    };

    let submit_create = move || {
        let Some(root) = state.read().project_root.clone() else {
            err_msg.set(Some("No active project.".to_string()));
            return;
        };
        match create_workspace_entry(&root, &base_dir, &name_input.text(), kind) {
            Ok(rel_path) => {
                err_msg.set(None);
                name_input.clear();
                on_created.call(rel_path);
            }
            Err(msg) => err_msg.set(Some(msg)),
        }
    };

    let mut submit_enter = submit_create.clone();
    let mut submit_btn = submit_create;

    rsx! {
        div { class: "flex flex-col gap-1 py-1 pr-1.5", style: "padding-left: {padding_left};",
            div { class: "flex items-center gap-1",
                input {
                    key: "new-entry-input-{name_input.revision}",
                    class: "flex-1 min-w-0 bg-[#141414] border border-cyan-700/70 focus:border-cyan-400 rounded px-1.5 py-0.5 text-[11px] font-mono text-neutral-100 placeholder-neutral-500 focus:outline-none",
                    placeholder: "{placeholder}",
                    autofocus: true,
                    initial_value: "{name_input.display}",
                    oninput: move |evt| {
                        name_input.capture(evt.value());
                        if err_msg.read().is_some() {
                            err_msg.set(None);
                        }
                    },
                    onkeydown: move |evt| {
                        if evt.key() == Key::Enter {
                            evt.prevent_default();
                            submit_enter();
                        } else if evt.key() == Key::Escape {
                            evt.prevent_default();
                            on_cancel.call(());
                        }
                    },
                }
                button {
                    class: "px-1.5 py-0.5 rounded bg-cyan-950/70 hover:bg-cyan-900/70 border border-cyan-700/50 text-cyan-300 text-[10px] font-mono cursor-pointer shrink-0",
                    title: if kind == CreateKind::File { "Create file" } else { "Create folder" },
                    onclick: move |_| submit_btn(),
                    "✓"
                }
                button {
                    class: "px-1 py-0.5 rounded bg-[#181818] hover:bg-[#242424] border border-[#2a2a2a] text-neutral-400 hover:text-white text-[10px] font-mono cursor-pointer shrink-0",
                    title: "Cancel",
                    onclick: move |_| on_cancel.call(()),
                    "✕"
                }
            }
            if let Some(ref err) = *err_msg.read() {
                span { class: "text-[10px] font-mono text-rose-400", "{err}" }
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct FileEntry {
    pub name: String,
    pub path: PathBuf,
    pub is_dir: bool,
    pub children: Vec<FileEntry>,
}

fn scan_single_dir(dir: &Path) -> Vec<FileEntry> {
    let mut entries = Vec::new();
    if let Ok(read_dir) = fs::read_dir(dir) {
        for entry in read_dir.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let path = entry.path();
            let is_dir = path.is_dir();

            entries.push(FileEntry {
                name,
                path,
                is_dir,
                children: Vec::new(),
            });
        }
    }

    // Sort: directories first, then alphabetically
    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    entries
}

#[component]
fn FileNode(entry: FileEntry, depth: usize, on_deleted: EventHandler<()>) -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let mut editor_state = use_context::<Signal<EditorState>>();
    let mut is_open = use_signal(|| false);
    let mut children = use_signal(Vec::<FileEntry>::new);
    let mut is_loaded = use_signal(|| false);
    let mut creating_in_dir = use_signal(|| false);
    let mut confirming_delete = use_signal(|| false);
    let padding_left = format!("{}px", (depth * 10) + 6);

    let rel_path = if let Some(ref root) = state.read().project_root {
        entry
            .path
            .strip_prefix(root)
            .unwrap_or(&entry.path)
            .to_string_lossy()
            .to_string()
    } else {
        entry.name.clone()
    };

    let ed_read = editor_state.read();
    let is_active_tab = ed_read
        .active_file_tab()
        .map(|v| v.rel_path == rel_path)
        .unwrap_or(false);
    let is_open_in_tab = ed_read.open_tabs.iter().any(|v| v.rel_path == rel_path);
    drop(ed_read);
    let is_attached = !entry.is_dir && state.read().attached_files.contains(&rel_path);
    let is_env_file = !entry.is_dir && entry.name.starts_with(".env");
    let is_protected = entry.name == ".uneven" || entry.name == ".git";

    let rel_click = rel_path.clone();
    let rel_attach = rel_path.clone();
    let rel_delete = rel_path.clone();
    let path_for_delete = entry.path.clone();
    let dir_path_to_scan = entry.path.clone();
    let dir_path_for_create = entry.path.clone();
    let dir_path_for_refresh = entry.path.clone();
    let dir_path_on_created = entry.path.clone();

    rsx! {
        div { class: "flex flex-col select-none",
            div {
                class: if is_active_tab {
                    "group flex items-center gap-1.5 py-1 px-1.5 rounded bg-cyan-950/60 border border-cyan-700/60 text-white cursor-pointer text-[11px] font-mono transition-colors shadow-sm"
                } else if is_open_in_tab {
                    "group flex items-center gap-1.5 py-1 px-1.5 rounded bg-neutral-900 border border-neutral-700 text-neutral-200 cursor-pointer text-[11px] font-mono transition-colors"
                } else if is_attached {
                    "group flex items-center gap-1.5 py-1 px-1.5 rounded bg-neutral-900/60 border border-neutral-800 text-cyan-300 cursor-pointer text-[11px] font-mono transition-colors"
                } else {
                    "group flex items-center gap-1.5 py-1 px-1.5 rounded hover:bg-neutral-800/60 text-neutral-300 hover:text-white cursor-pointer text-[11px] font-mono transition-colors"
                },
                style: "padding-left: {padding_left};",
                title: if entry.is_dir {
                    "Toggle folder"
                } else {
                    "Click to view/edit file in tabs"
                },
                onclick: move |_| {
                    if entry.is_dir {
                        let next_open = !*is_open.read();
                        if next_open && !*is_loaded.read() {
                            let sub = scan_single_dir(&dir_path_to_scan);
                            children.set(sub);
                            is_loaded.set(true);
                        }
                        is_open.set(next_open);
                    } else {
                        editor_state.write().open_file_tab(rel_click.clone());
                    }
                },

                // Sleek Monochromatic Icons (No yellow emojis!)
                if entry.is_dir {
                    svg {
                        class: if *is_open.read() {
                            "w-3.5 h-3.5 text-neutral-300 shrink-0"
                        } else {
                            "w-3.5 h-3.5 text-neutral-500 group-hover:text-neutral-300 shrink-0"
                        },
                        fill: "none",
                        view_box: "0 0 24 24",
                        stroke: "currentColor",
                        stroke_width: "1.75",
                        path {
                            stroke_linecap: "round",
                            stroke_linejoin: "round",
                            d: "M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z",
                        }
                    }
                } else if entry.name.ends_with(".rs") {
                    span { class: "text-[9px] font-mono font-bold text-cyan-400 shrink-0 px-0.5 rounded bg-cyan-950/50 border border-cyan-800/40", "rs" }
                } else if entry.name.ends_with(".toml") {
                    span { class: "text-[9px] font-mono font-bold text-amber-300 shrink-0 px-0.5 rounded bg-amber-950/40 border border-amber-800/40", "cfg" }
                } else if entry.name.ends_with(".json") {
                    span { class: "text-[9px] font-mono font-bold text-emerald-400 shrink-0 px-0.5 rounded bg-emerald-950/40 border border-emerald-800/40", "json" }
                } else if entry.name.ends_with(".md") {
                    span { class: "text-[9px] font-mono font-bold text-blue-400 shrink-0 px-0.5 rounded bg-blue-950/40 border border-blue-800/40", "md" }
                } else if entry.name.ends_with(".css") || entry.name.ends_with(".html") {
                    span { class: "text-[9px] font-mono font-bold text-indigo-400 shrink-0 px-0.5 rounded bg-indigo-950/40 border border-indigo-800/40", "web" }
                } else {
                    svg {
                        class: "w-3 h-3 text-neutral-500 group-hover:text-neutral-300 shrink-0",
                        fill: "none",
                        view_box: "0 0 24 24",
                        stroke: "currentColor",
                        stroke_width: "1.75",
                        path {
                            stroke_linecap: "round",
                            stroke_linejoin: "round",
                            d: "M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
                        }
                    }
                }

                span { class: "truncate flex-1 text-[11px]", "{entry.name}" }

                if *confirming_delete.read() {
                    div { class: "flex items-center gap-1 ml-auto",
                        span { class: "text-[10px] font-mono text-rose-300", "Delete?" }
                        button {
                            class: "px-1 rounded bg-rose-950/80 hover:bg-rose-900 border border-rose-700/60 text-rose-300 text-[10px] font-mono cursor-pointer",
                            title: "Confirm delete (backup to .uneven/obsolete)",
                            onclick: move |e| {
                                e.stop_propagation();
                                let maybe_root = state.read().project_root.clone();
                                if let Some(root) = maybe_root {
                                    if let Ok(snapshot_ids) = backup_and_delete_entry(&root, &path_for_delete, entry.is_dir) {
                                        let prefix = format!("{}/", rel_delete);
                                        {
                                            let mut ed = editor_state.write();
                                            let indices: Vec<usize> = ed
                                                .open_tabs
                                                .iter()
                                                .enumerate()
                                                .filter(|(_, t)| {
                                                    t.rel_path == rel_delete
                                                        || (entry.is_dir && t.rel_path.starts_with(&prefix))
                                                })
                                                .map(|(i, _)| i)
                                                .rev()
                                                .collect();
                                            for idx in indices {
                                                ed.close_tab(idx);
                                            }
                                        }
                                        {
                                            let mut st = state.write();
                                            st.attached_files.retain(|f| {
                                                f != &rel_delete && !(entry.is_dir && f.starts_with(&prefix))
                                            });
                                            if !snapshot_ids.is_empty() {
                                                st.file_undo_stack.push(snapshot_ids);
                                            }
                                        }
                                        confirming_delete.set(false);
                                        on_deleted.call(());
                                    }
                                }
                            },
                            "✓"
                        }
                        button {
                            class: "px-1 rounded bg-[#181818] hover:bg-[#242424] border border-[#2a2a2a] text-neutral-400 hover:text-white text-[10px] font-mono cursor-pointer",
                            title: "Cancel",
                            onclick: move |e| {
                                e.stop_propagation();
                                confirming_delete.set(false);
                            },
                            "✕"
                        }
                    }
                } else if entry.is_dir {
                    div { class: "flex items-center gap-1 ml-auto",
                        button {
                            class: "p-0.5 rounded text-neutral-500 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-neutral-700 cursor-pointer flex items-center justify-center",
                            title: "New file in folder",
                            onclick: move |e| {
                                e.stop_propagation();
                                if !*is_loaded.read() {
                                    let sub = scan_single_dir(&dir_path_for_refresh);
                                    children.set(sub);
                                    is_loaded.set(true);
                                }
                                is_open.set(true);
                                creating_in_dir.set(true);
                            },
                            span { class: "lucide--file-plus w-3.5 h-3.5" }
                        }
                        if !is_protected {
                            button {
                                class: "p-0.5 rounded text-neutral-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-rose-950/50 cursor-pointer flex items-center justify-center",
                                title: "Delete folder (moves to .uneven/obsolete)",
                                onclick: move |e| {
                                    e.stop_propagation();
                                    confirming_delete.set(true);
                                },
                                span { class: "lucide--trash-2 w-3.5 h-3.5" }
                            }
                        }
                        span { class: "text-[8px] text-neutral-600 group-hover:text-neutral-400 font-mono",
                            if *is_open.read() { "▼" } else { "▶" }
                        }
                    }
                } else {
                    div { class: "flex items-center gap-1 ml-auto",
                        if !is_env_file {
                            button {
                                class: if is_attached {
                                    "text-[10px] text-cyan-400 p-0.5 rounded hover:bg-cyan-900/40 cursor-pointer"
                                } else {
                                    "text-[10px] text-neutral-500 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded hover:bg-neutral-700 cursor-pointer"
                                },
                                title: if is_attached { "Remove from prompt context" } else { "Attach to prompt context (+)" },
                                onclick: move |e| {
                                    e.stop_propagation();
                                    if is_attached {
                                        let pos = state.read().attached_files.iter().position(|f| f == &rel_attach);
                                        if let Some(p) = pos {
                                            state.write().remove_attached_file(p);
                                        }
                                    } else {
                                        state.write().attach_file(rel_attach.clone());
                                    }
                                },
                                if is_attached { "✓" } else { "+" }
                            }
                        }
                        button {
                            class: "p-0.5 rounded text-neutral-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-rose-950/50 cursor-pointer flex items-center justify-center",
                            title: "Delete file (moves to .uneven/obsolete)",
                            onclick: move |e| {
                                e.stop_propagation();
                                confirming_delete.set(true);
                            },
                            span { class: "lucide--trash-2 w-3.5 h-3.5" }
                        }
                    }
                }
            }

            if entry.is_dir && *is_open.read() {
                div { class: "flex flex-col",
                    if *creating_in_dir.read() {
                        NewEntryRow {
                            base_dir: dir_path_for_create.clone(),
                            depth: depth + 1,
                            kind: CreateKind::File,
                            on_created: move |rel_path: String| {
                                let sub = scan_single_dir(&dir_path_on_created);
                                children.set(sub);
                                is_loaded.set(true);
                                creating_in_dir.set(false);
                                editor_state.write().open_file_tab(rel_path);
                            },
                            on_cancel: move |_| creating_in_dir.set(false),
                        }
                    }
                    for child in children.read().iter() {
                        FileNode {
                            key: "{child.path.display()}",
                            entry: child.clone(),
                            depth: depth + 1,
                            on_deleted: {
                                let dir_rescan = entry.path.clone();
                                move |_| {
                                    let sub = scan_single_dir(&dir_rescan);
                                    children.set(sub);
                                    is_loaded.set(true);
                                }
                            },
                        }
                    }
                }
            }
        }
    }
}

#[component]
pub fn FileTree() -> Element {
    let state = use_context::<Signal<AppState>>();
    let mut editor_state = use_context::<Signal<EditorState>>();
    let mut creating_root_kind = use_signal(|| None::<CreateKind>);
    let mut refresh_tick = use_signal(|| 0u64);
    let current_state = state.read();
    let maybe_root = current_state.project_root.clone();

    let can_undo = !current_state.file_undo_stack.is_empty();

    let root = match maybe_root {
        Some(r) => r,
        None => {
            return rsx! {
                div { class: "p-4 text-center text-xs text-neutral-500 font-sans",
                    "Select a project to explore files."
                }
            };
        }
    };

    let root_for_scan = root.clone();
    let files = use_memo(move || {
        let _ = *refresh_tick.read();
        scan_single_dir(&root_for_scan)
    });

    rsx! {
        div {
            class: "flex flex-col flex-1 overflow-y-auto overflow-x-hidden min-h-0 select-none focus:outline-none",
            tabindex: "0",
            onkeydown: move |evt| {
                let is_ctrl = evt.modifiers().contains(Modifiers::CONTROL) || evt.modifiers().contains(Modifiers::META);
                let is_shift = evt.modifiers().contains(Modifiers::SHIFT);
                if is_ctrl && !is_shift && matches!(evt.key(), Key::Character(ref c) if c.eq_ignore_ascii_case("z")) {
                    evt.prevent_default();
                    if restore_last_deleted_entry(state) {
                        let next = refresh_tick.read().wrapping_add(1);
                        refresh_tick.set(next);
                    }
                }
            },
            div { class: "px-2 py-1 text-[10px] font-semibold tracking-wider text-neutral-500 uppercase flex items-center justify-between border-b border-[#1c1c1c] mb-1 gap-1",
                span { "Explorer" }
                div { class: "flex items-center gap-1.5",
                    button {
                        class: "p-1 rounded hover:bg-[#222222] text-neutral-400 hover:text-white cursor-pointer transition-colors flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed",
                        title: "Undo last delete (Ctrl+Z)",
                        disabled: !can_undo,
                        onclick: move |_| {
                            if restore_last_deleted_entry(state) {
                                let next = refresh_tick.read().wrapping_add(1);
                                refresh_tick.set(next);
                            }
                        },
                        span { class: "lucide--undo-2 w-3.5 h-3.5" }
                    }
                    button {
                        class: "p-1 rounded hover:bg-[#222222] text-neutral-400 hover:text-white cursor-pointer transition-colors flex items-center justify-center",
                        title: "New File",
                        onclick: move |_| {
                            let next = match *creating_root_kind.read() {
                                Some(CreateKind::File) => None,
                                _ => Some(CreateKind::File),
                            };
                            creating_root_kind.set(next);
                        },
                        span { class: "lucide--file-plus w-3.5 h-3.5" }
                    }
                    button {
                        class: "p-1 rounded hover:bg-[#222222] text-neutral-400 hover:text-white cursor-pointer transition-colors flex items-center justify-center",
                        title: "New Folder",
                        onclick: move |_| {
                            let next = match *creating_root_kind.read() {
                                Some(CreateKind::Folder) => None,
                                _ => Some(CreateKind::Folder),
                            };
                            creating_root_kind.set(next);
                        },
                        span { class: "lucide--folder-plus w-3.5 h-3.5" }
                    }
                    span { class: "text-[9px] text-neutral-500 font-mono normal-case", "{files.read().len()} items" }
                }
            }
            if let Some(kind) = *creating_root_kind.read() {
                NewEntryRow {
                    base_dir: root.clone(),
                    depth: 0,
                    kind,
                    on_created: move |rel_path: String| {
                        let next = refresh_tick.read().wrapping_add(1);
                        refresh_tick.set(next);
                        creating_root_kind.set(None);
                        if kind == CreateKind::File {
                            editor_state.write().open_file_tab(rel_path);
                        }
                    },
                    on_cancel: move |_| creating_root_kind.set(None),
                }
            }
            div { class: "flex flex-col py-0.5",
                for entry in files.read().iter() {
                    FileNode {
                        key: "{entry.path.display()}",
                        entry: entry.clone(),
                        depth: 0,
                        on_deleted: move |_| {
                            let next = refresh_tick.read().wrapping_add(1);
                            refresh_tick.set(next);
                        },
                    }
                }
            }
        }
    }
}
