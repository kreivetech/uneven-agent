use crate::components::markdown_view::{tokenize_code_line, CodeToken};
use crate::state::AppState;
use dioxus::prelude::*;

fn detect_language(path: &str) -> &'static str {
    if path.ends_with(".rs") {
        "rust"
    } else if path.ends_with(".ts") || path.ends_with(".tsx") {
        "typescript"
    } else if path.ends_with(".js") || path.ends_with(".jsx") {
        "javascript"
    } else if path.ends_with(".py") {
        "python"
    } else if path.ends_with(".toml") {
        "toml"
    } else if path.ends_with(".json") {
        "json"
    } else if path.ends_with(".md") {
        "markdown"
    } else if path.ends_with(".css") {
        "css"
    } else if path.ends_with(".html") {
        "html"
    } else if path.ends_with(".sh") || path.ends_with(".bash") {
        "bash"
    } else if path.ends_with(".sql") {
        "sql"
    } else {
        "text"
    }
}

#[component]
pub fn FileEditor() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let current_state = state.read();

    let file_view = match current_state.active_file_view.as_ref() {
        Some(fv) => fv.clone(),
        None => return rsx! {},
    };

    let rel_path = file_view.rel_path.clone();
    let rel_path_attach = file_view.rel_path.clone();
    let is_modified = file_view.is_modified;
    let is_editing = file_view.is_editing;
    let lang = detect_language(&rel_path);
    let is_attached = current_state.attached_files.contains(&rel_path);

    let lines: Vec<&str> = file_view.content.lines().collect();
    let line_count = lines.len().max(1);

    rsx! {
        div { class: "flex-1 flex flex-col bg-[#0e0e0e] border border-[#222222] rounded-xl overflow-hidden my-3 shadow-2xl min-h-0",
            // Header Bar
            div { class: "h-11 bg-[#141414] border-b border-[#222222] px-4 flex items-center justify-between select-none shrink-0",
                // Left: File Info & Status
                div { class: "flex items-center gap-2.5",
                    span { class: "text-xs font-mono font-bold text-cyan-400 bg-cyan-950/60 border border-cyan-800/60 px-1.5 py-0.5 rounded",
                        "{lang}"
                    }
                    span { class: "text-xs font-mono font-medium text-neutral-200 tracking-tight",
                        "{rel_path}"
                    }
                    if is_modified {
                        span { class: "text-[10px] font-mono text-amber-400 bg-amber-950/40 border border-amber-800/40 px-1.5 py-0.5 rounded flex items-center gap-1",
                            span { "●" }
                            span { "Modified" }
                        }
                    } else {
                        span { class: "text-[10px] font-mono text-emerald-400/80 bg-emerald-950/20 border border-emerald-800/30 px-1.5 py-0.5 rounded",
                            "Saved"
                        }
                    }
                    span { class: "text-[10px] font-mono text-neutral-500",
                        "{line_count} lines"
                    }
                }

                // Right: Actions (Attach, Toggle Edit/View, Save, Close)
                div { class: "flex items-center gap-2",
                    // Attach to Chat Button
                    button {
                        class: if is_attached {
                            "px-2.5 py-1 text-xs font-mono rounded-lg bg-cyan-950/50 border border-cyan-700/60 text-cyan-300 flex items-center gap-1 cursor-pointer transition-colors"
                        } else {
                            "px-2.5 py-1 text-xs font-mono rounded-lg bg-[#1c1c1c] hover:bg-[#262626] border border-[#303030] text-neutral-300 hover:text-white flex items-center gap-1 cursor-pointer transition-colors"
                        },
                        title: if is_attached { "Attached to chat context" } else { "Attach to chat prompt context" },
                        onclick: move |_| {
                            if is_attached {
                                let pos = state.read().attached_files.iter().position(|f| f == &rel_path_attach);
                                if let Some(p) = pos {
                                    state.write().remove_attached_file(p);
                                }
                            } else {
                                state.write().attach_file(rel_path_attach.clone());
                            }
                        },
                        span { "📎" }
                        span { if is_attached { "Attached" } else { "Attach to Chat" } }
                    }

                    // Mode Toggle (View vs Edit)
                    button {
                        class: if is_editing {
                            "px-2.5 py-1 text-xs font-mono rounded-lg bg-indigo-950/60 border border-indigo-700/60 text-indigo-300 flex items-center gap-1 cursor-pointer transition-colors"
                        } else {
                            "px-2.5 py-1 text-xs font-mono rounded-lg bg-[#1c1c1c] hover:bg-[#262626] border border-[#303030] text-neutral-300 hover:text-white flex items-center gap-1 cursor-pointer transition-colors"
                        },
                        title: if is_editing { "Switch to Syntax Highlighting Preview" } else { "Switch to Direct Edit Mode" },
                        onclick: move |_| {
                            state.write().toggle_file_editing();
                        },
                        span { if is_editing { "Preview" } else { "Edit" } }
                    }

                    // Save Button
                    if is_modified {
                        button {
                            class: "px-3 py-1 text-xs font-mono font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm flex items-center gap-1 cursor-pointer transition-all active:scale-95",
                            title: "Save changes to disk (Ctrl+S)",
                            onclick: move |_| {
                                let _ = state.write().save_active_file();
                            },
                            span { "Save" }
                        }
                    }

                    // Close Button (Hides Editor and restores Chat)
                    button {
                        class: "w-7 h-7 flex items-center justify-center rounded-lg bg-[#1a1a1a] hover:bg-[#262626] hover:text-rose-400 text-neutral-400 transition-colors cursor-pointer text-xs font-mono border border-[#2c2c2c]",
                        title: "Close file and return to Chat",
                        onclick: move |_| {
                            state.write().close_file_view();
                        },
                        "✕"
                    }
                }
            }

            // Editor / Viewer Body
            div { class: "flex-1 flex overflow-hidden min-h-0 bg-[#0a0a0a]",
                if is_editing {
                    // Direct Editable Textarea
                    textarea {
                        class: "flex-1 h-full bg-[#0a0a0a] text-neutral-200 font-mono text-xs p-4 focus:outline-none resize-none leading-relaxed border-0 scrollbar-none select-text",
                        value: "{file_view.content}",
                        spellcheck: "false",
                        autocapitalize: "off",
                        autocorrect: "off",
                        oninput: move |evt| {
                            state.write().update_file_content(evt.value());
                        },
                        onkeydown: move |evt| {
                            if evt.key() == Key::Character("s".to_string()) && evt.modifiers().contains(Modifiers::CONTROL) {
                                evt.prevent_default();
                                let _ = state.write().save_active_file();
                            } else if evt.key() == Key::Escape {
                                state.write().close_file_view();
                            }
                        }
                    }
                } else {
                    // Syntax-Highlighted Readout View
                    div {
                        class: "flex-1 overflow-y-auto overflow-x-auto p-4 font-mono text-xs leading-relaxed select-text",
                        ondoubleclick: move |_| {
                            state.write().toggle_file_editing();
                        },
                        for (idx, line) in lines.iter().enumerate() {
                            {
                                let tokens = tokenize_code_line(line, lang);
                                let line_num = idx + 1;
                                rsx! {
                                    div { key: "{idx}", class: "flex items-start hover:bg-neutral-900/60 py-0.5 rounded",
                                        // Line Number Column
                                        span { class: "w-12 text-right pr-4 text-neutral-600 select-none shrink-0 font-mono text-[11px]",
                                            "{line_num}"
                                        }
                                        // Code Line Spans
                                        div { class: "flex-1 font-mono whitespace-pre flex flex-wrap",
                                            if tokens.is_empty() {
                                                span { class: "text-transparent", " " }
                                            } else {
                                                for (t_idx, token) in tokens.iter().enumerate() {
                                                    match token {
                                                        CodeToken::Keyword(kw) => rsx! {
                                                            span { key: "{t_idx}", class: "text-indigo-400 font-semibold", "{kw}" }
                                                        },
                                                        CodeToken::Type(ty) => rsx! {
                                                            span { key: "{t_idx}", class: "text-cyan-300 font-medium", "{ty}" }
                                                        },
                                                        CodeToken::StringLiteral(st) => rsx! {
                                                            span { key: "{t_idx}", class: "text-emerald-300", "{st}" }
                                                        },
                                                        CodeToken::Comment(cm) => rsx! {
                                                            span { key: "{t_idx}", class: "text-neutral-500 italic", "{cm}" }
                                                        },
                                                        CodeToken::Number(num) => rsx! {
                                                            span { key: "{t_idx}", class: "text-amber-300", "{num}" }
                                                        },
                                                        CodeToken::Plain(pl) => rsx! {
                                                            span { key: "{t_idx}", class: "text-neutral-200", "{pl}" }
                                                        },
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
}
