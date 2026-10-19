#![allow(dead_code)]
use crate::state::AppState;
use dioxus::prelude::*;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq)]
pub struct FileEntry {
    pub name: String,
    pub path: PathBuf,
    pub is_dir: bool,
    pub children: Vec<FileEntry>,
}

fn scan_directory(dir: &Path, depth: usize) -> Vec<FileEntry> {
    if depth > 4 {
        return Vec::new();
    }
    let mut entries = Vec::new();
    if let Ok(read_dir) = fs::read_dir(dir) {
        for entry in read_dir.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            // Ignore hidden and heavy build directories
            if name.starts_with('.')
                || name == "target"
                || name == "node_modules"
                || name == "dist"
                || name == "obsolete"
            {
                continue;
            }

            let path = entry.path();
            let is_dir = path.is_dir();
            let children = if is_dir {
                scan_directory(&path, depth + 1)
            } else {
                Vec::new()
            };

            entries.push(FileEntry {
                name,
                path,
                is_dir,
                children,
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

fn get_file_icon(name: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "📁";
    }
    if name.ends_with(".rs") {
        "🦀"
    } else if name.ends_with(".toml") {
        "⚙️"
    } else if name.ends_with(".md") {
        "📝"
    } else if name.ends_with(".json") {
        "📋"
    } else if name.ends_with(".css") || name.ends_with(".html") {
        "🎨"
    } else {
        "📄"
    }
}

#[component]
fn FileNode(entry: FileEntry, depth: usize) -> Element {
    let mut is_open = use_signal(|| depth < 1);
    let padding_left = format!("{}px", (depth * 12) + 8);
    let icon = get_file_icon(&entry.name, entry.is_dir);

    rsx! {
        div { class: "flex flex-col select-none",
            div {
                class: "flex items-center gap-1.5 py-1 px-1.5 rounded hover:bg-neutral-800/60 cursor-pointer text-[11px] text-neutral-300 font-mono transition-colors",
                style: "padding-left: {padding_left};",
                onclick: move |_| {
                    if entry.is_dir {
                        is_open.toggle();
                    }
                },
                span { class: "text-[12px]", "{icon}" }
                span { class: "truncate", "{entry.name}" }
                if entry.is_dir {
                    span { class: "text-[9px] text-neutral-600 ml-auto font-sans",
                        if *is_open.read() { "▼" } else { "▶" }
                    }
                }
            }

            if entry.is_dir && *is_open.read() {
                div { class: "flex flex-col",
                    for child in entry.children {
                        FileNode { key: "{child.path.display()}", entry: child, depth: depth + 1 }
                    }
                }
            }
        }
    }
}

#[component]
pub fn FileTree() -> Element {
    let state = use_context::<Signal<AppState>>();
    let root = state.read().project_root.clone().unwrap_or_else(|| std::path::PathBuf::from("."));

    let files = use_memo(move || scan_directory(&root, 0));

    rsx! {
        div { class: "flex flex-col flex-1 overflow-y-auto overflow-x-hidden min-h-0",
            div { class: "px-2 py-1 text-[10px] font-semibold tracking-wider text-neutral-500 uppercase flex items-center justify-between",
                span { "Project Explorer" }
                span { class: "text-[9px] text-neutral-600 font-mono", "{files.read().len()} items" }
            }
            div { class: "flex flex-col py-1",
                for entry in files.read().iter() {
                    FileNode { key: "{entry.path.display()}", entry: entry.clone(), depth: 0 }
                }
            }
        }
    }
}
