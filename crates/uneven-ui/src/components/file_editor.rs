use crate::components::markdown_view::{tokenize_code_line, CodeToken, MarkdownView};
use crate::state::{AppState, EditorState};
use dioxus::prelude::*;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;
use uneven_core::application::{LspService, MediaService, MediaViewerKind};

const LINE_HEIGHT_PX: f64 = 20.0;
const CHAR_WIDTH_PX: f64 = 7.22;
const EDITOR_PAD_PX: f64 = 12.0;
const DEFAULT_VIEWPORT_LINES: usize = 50;
const OVERSCAN_LINES: usize = 20;

#[derive(Clone, Debug, PartialEq)]
struct HoverPopup {
    x: f64,
    y: f64,
    line: usize,
    word_start: usize,
    word_end: usize,
    markdown: String,
}

fn symbol_word_bounds(content: &str, line_idx: usize, col_idx: usize) -> Option<(usize, usize)> {
    let line_str = content.split('\n').nth(line_idx)?;
    let chars: Vec<char> = line_str.chars().collect();
    let ch = *chars.get(col_idx)?;
    if !(ch.is_ascii_alphanumeric() || ch == '_') {
        return None;
    }
    let mut start = col_idx;
    while start > 0 && (chars[start - 1].is_ascii_alphanumeric() || chars[start - 1] == '_') {
        start -= 1;
    }
    let mut end = col_idx + 1;
    while end < chars.len() && (chars[end].is_ascii_alphanumeric() || chars[end] == '_') {
        end += 1;
    }
    Some((start, end))
}

fn schedule_hover_close(
    mut hover_doc: Signal<Option<HoverPopup>>,
    mut last_hover_word: Signal<Option<(usize, usize, usize)>>,
    hover_inside_popup: Signal<bool>,
    mut hover_close_seq: Signal<u64>,
    delay_ms: u64,
) {
    let next_close = *hover_close_seq.read() + 1;
    hover_close_seq.set(next_close);
    spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
        if *hover_close_seq.read() == next_close && !*hover_inside_popup.read() {
            hover_doc.set(None);
            last_hover_word.set(None);
        }
    });
}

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

fn get_file_basename(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn get_tab_badge(name: &str) -> (&'static str, &'static str) {
    if name.ends_with(".rs") {
        ("rs", "text-cyan-400 bg-cyan-950/60 border-cyan-800/60")
    } else if name.ends_with(".toml") {
        ("cfg", "text-amber-300 bg-amber-950/40 border-amber-800/40")
    } else if name.ends_with(".json") {
        ("json", "text-emerald-400 bg-emerald-950/40 border-emerald-800/40")
    } else if name.ends_with(".md") {
        ("md", "text-blue-400 bg-blue-950/40 border-blue-800/40")
    } else if name.ends_with(".css") || name.ends_with(".html") {
        ("web", "text-indigo-400 bg-indigo-950/40 border-indigo-800/40")
    } else if matches!(MediaService::viewer_kind_for_path(name), Some(MediaViewerKind::Image)) {
        ("img", "text-purple-300 bg-purple-950/40 border-purple-800/40")
    } else if matches!(MediaService::viewer_kind_for_path(name), Some(MediaViewerKind::Audio)) {
        ("aud", "text-amber-300 bg-amber-950/40 border-amber-800/40")
    } else {
        ("doc", "text-neutral-400 bg-neutral-900 border-neutral-700")
    }
}

fn tab_dom_suffix(rel_path: &str) -> String {
    let mut hasher = DefaultHasher::new();
    rel_path.hash(&mut hasher);
    format!("{:x}", hasher.finish())
}

fn save_tab_to_disk(
    state: Signal<AppState>,
    mut editor_state: Signal<EditorState>,
    mut is_modified: Signal<bool>,
    mut save_error: Signal<Option<String>>,
    content: Signal<String>,
    path_to_save: &str,
    abs_path: Option<&PathBuf>,
) {
    let target_opt = abs_path
        .cloned()
        .or_else(|| state.read().project_root.as_ref().map(|r| r.join(path_to_save)));
    match target_opt {
        Some(full_path) => {
            if let Some(ref root) = state.read().project_root {
                if let Ok(mgr) = uneven_core::infrastructure::snapshots::SnapshotManager::new(root) {
                    let _ = mgr.take(&full_path.to_string_lossy(), "ide_editor_save");
                }
            }
            match std::fs::write(&full_path, content.read().as_str()) {
            Ok(_) => {
                save_error.set(None);
                is_modified.set(false);
                editor_state.write().set_tab_modified(path_to_save, false);
            }
            Err(_) => {
                save_error.set(Some("[UE-03000001] Failed to save file.".to_string()));
            }
        }
        }
        None => {
            save_error.set(Some("[UE-03000001] Failed to resolve target file path.".to_string()));
        }
    }
}

#[component]
fn EditorTabPane(
    rel_path: String,
    is_active: bool,
    diff_content: Option<String>,
    abs_path: Option<PathBuf>,
) -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let mut editor_state = use_context::<Signal<EditorState>>();

    let is_diff_tab = diff_content.is_some();
    let is_external = abs_path.is_some();
    let media_kind = if is_diff_tab {
        None
    } else {
        MediaService::viewer_kind_for_path(&rel_path)
    };
    let is_media_tab = media_kind.is_some();
    let rel_for_load = rel_path.clone();
    let abs_for_load = abs_path.clone();
    let mut content = use_signal(move || {
        if let Some(diff) = diff_content {
            return diff;
        }
        if is_media_tab {
            return String::new();
        }
        if let Some(abs) = abs_for_load {
            return std::fs::read_to_string(abs).unwrap_or_default();
        }
        let root = state.read().project_root.clone();
        root.and_then(|r| std::fs::read_to_string(r.join(&rel_for_load)).ok())
            .unwrap_or_default()
    });
    let media_preview = if is_media_tab {
        let target_opt = abs_path
            .clone()
            .or_else(|| state.read().project_root.as_ref().map(|r| r.join(&rel_path)));
        target_opt.map(|p| MediaService::read_media_data_uri(&p))
    } else {
        None
    };
    let mut is_modified = use_signal(|| false);
    let save_error = use_signal(|| Option::<String>::None);
    let mut undo_stack = use_signal(Vec::<String>::new);
    let mut redo_stack = use_signal(Vec::<String>::new);
    let is_html_file = rel_path.ends_with(".html") || rel_path.ends_with(".htm");
    let mut is_preview_mode = use_signal(move || is_html_file);
    let mut scroll_top = use_signal(|| 0.0_f64);
    let mut exact_scroll_top = use_signal(|| 0.0_f64);
    let mut scroll_left = use_signal(|| 0.0_f64);
    let mut viewport_height = use_signal(|| (DEFAULT_VIEWPORT_LINES as f64) * LINE_HEIGHT_PX);
    let mut hover_doc = use_signal(|| Option::<HoverPopup>::None);
    let mut hover_seq = use_signal(|| 0_u64);
    let mut last_hover_word = use_signal(|| Option::<(usize, usize, usize)>::None);
    let mut hover_inside_popup = use_signal(|| false);
    let mut hover_close_seq = use_signal(|| 0_u64);
    let mut lsp_change_seq = use_signal(|| 0_u64);

    let dom_suffix = tab_dom_suffix(&rel_path);
    let ta_id = format!("code-editor-input-{}", dom_suffix);
    let hl_id = format!("code-editor-highlight-{}", dom_suffix);
    let gutter_id = format!("code-editor-gutter-{}", dom_suffix);

    let lang = detect_language(&rel_path);
    let is_attached = state.read().attached_files.contains(&rel_path);
    let is_env_file = get_file_basename(&rel_path).starts_with(".env");
    let rel_attach = rel_path.clone();
    let rel_save_btn = rel_path.clone();
    let rel_save_key = rel_path.clone();
    let rel_input = rel_path.clone();
    let rel_mount = rel_path.clone();
    let rel_change = rel_path.clone();
    let rel_hover = rel_path.clone();
    let rel_mouseup = rel_path.clone();
    let abs_save_btn = abs_path.clone();
    let abs_save_key = abs_path.clone();
    let abs_mount = abs_path.clone();
    let abs_change = abs_path.clone();
    let abs_hover = abs_path.clone();
    let ta_id_key = ta_id.clone();
    let rel_undo_key = rel_path.clone();
    let abs_undo_key = abs_path.clone();
    let abs_mouseup = abs_path.clone();

    let ta_id_mount = ta_id.clone();
    let hl_id_mount = hl_id.clone();
    let gutter_id_mount = gutter_id.clone();

    let current_content = content.read();
    let total_lines = current_content.split('\n').count().max(1);
    let total_height_px = (total_lines as f64) * LINE_HEIGHT_PX + (EDITOR_PAD_PX * 4.0);

    let first_visible = ((*scroll_top.read() / LINE_HEIGHT_PX).floor() as usize)
        .saturating_sub(OVERSCAN_LINES);
    let visible_count = (((*viewport_height.read() / LINE_HEIGHT_PX).ceil() as usize)
        .max(DEFAULT_VIEWPORT_LINES))
        + (OVERSCAN_LINES * 2);
    let end_visible = (first_visible + visible_count).min(total_lines);
    let top_spacer_px = (first_visible as f64) * LINE_HEIGHT_PX;

    let visible_lines: Vec<(usize, String)> = current_content
        .split('\n')
        .enumerate()
        .skip(first_visible)
        .take(end_visible.saturating_sub(first_visible))
        .map(|(idx, line)| (idx, line.to_string()))
        .collect();

    rsx! {
        div {
            class: if is_active {
                "flex-1 flex flex-col min-h-0 overflow-hidden"
            } else {
                "hidden"
            },

            // Per-Tab File Toolbar
            div { class: "h-8 bg-[#101010] border-b border-[#1c1c1c] flex items-center justify-between px-3 shrink-0 select-none",
                span { class: "text-[11px] font-mono text-neutral-400 truncate",
                    "{rel_path}"
                }
                div { class: "flex items-center gap-2 shrink-0",
                    if is_html_file {
                        button {
                            class: if *is_preview_mode.read() {
                                "px-2 py-0.5 text-[11px] font-mono rounded bg-emerald-950/60 border border-emerald-600/60 text-emerald-300 cursor-pointer transition-colors"
                            } else {
                                "px-2 py-0.5 text-[11px] font-mono rounded bg-[#1c1c1c] hover:bg-[#262626] border border-[#303030] text-neutral-300 hover:text-white cursor-pointer transition-colors"
                            },
                            onclick: move |_| {
                                let cur = *is_preview_mode.read();
                                is_preview_mode.set(!cur);
                            },
                            if *is_preview_mode.read() { "Dashboard" } else { "Code" }
                        }
                    }

                    if !is_diff_tab && !is_media_tab {
                        if let Some(err) = save_error.read().as_ref() {
                            span { class: "text-[10px] font-mono text-rose-400 bg-rose-950/40 border border-rose-800/40 px-1.5 py-0.5 rounded",
                                "{err}"
                            }
                        }
                        if *is_modified.read() {
                            span { class: "text-[10px] font-mono text-amber-400 bg-amber-950/40 border border-amber-800/40 px-1.5 py-0.5 rounded",
                                "Modified"
                            }
                            button {
                                class: "px-2.5 py-0.5 text-[11px] font-mono font-medium rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer transition-colors",
                                title: "Save changes to disk (Ctrl+S)",
                                onclick: move |_| save_tab_to_disk(state, editor_state, is_modified, save_error, content, &rel_save_btn, abs_save_btn.as_ref()),
                                "Save"
                            }
                        } else {
                            span { class: "text-[10px] font-mono text-emerald-400/80 bg-emerald-950/20 border border-emerald-800/30 px-1.5 py-0.5 rounded",
                                "Saved"
                            }
                        }
                    } else if is_media_tab {
                        span { class: "text-[10px] font-mono text-purple-300 bg-purple-950/40 border border-purple-800/40 px-1.5 py-0.5 rounded",
                            "Media"
                        }
                    } else {
                        span { class: "text-[10px] font-mono text-cyan-300 bg-cyan-950/40 border border-cyan-800/40 px-1.5 py-0.5 rounded",
                            "Diff"
                        }
                    }

                    if !is_env_file && !is_diff_tab && !is_external {
                        button {
                            class: if is_attached {
                                "px-2 py-0.5 text-[11px] font-mono rounded bg-cyan-950/50 border border-cyan-700/60 text-cyan-300 cursor-pointer transition-colors"
                            } else {
                                "px-2 py-0.5 text-[11px] font-mono rounded bg-[#1c1c1c] hover:bg-[#262626] border border-[#303030] text-neutral-300 hover:text-white cursor-pointer transition-colors"
                            },
                            onclick: move |_| {
                                if is_attached {
                                    let pos = state.read().attached_files.iter().position(|f| f == &rel_attach);
                                    if let Some(p) = pos {
                                        state.write().remove_attached_file(p);
                                    }
                                } else {
                                    state.write().attach_file(rel_attach.clone());
                                }
                            },
                            if is_attached { "Attached" } else { "Attach" }
                        }
                    }
                }
            }

            if is_diff_tab {
                div { class: "flex-1 overflow-auto p-3 font-mono text-xs leading-5 bg-[#0a0a0a] select-text",
                    for (idx, line) in current_content.lines().enumerate() {
                        {
                            let line_cls = if line.starts_with('+') && !line.starts_with("+++") {
                                "bg-emerald-950/35 text-emerald-300 px-2 whitespace-pre"
                            } else if line.starts_with('-') && !line.starts_with("---") {
                                "bg-rose-950/35 text-rose-300 px-2 whitespace-pre"
                            } else if line.starts_with("@@") {
                                "text-cyan-400 bg-cyan-950/20 px-2 whitespace-pre"
                            } else if line.starts_with("diff ") || line.starts_with("---") || line.starts_with("+++") {
                                "text-neutral-400 font-semibold px-2 whitespace-pre"
                            } else {
                                "text-neutral-300 px-2 whitespace-pre"
                            };
                            rsx! {
                                div { key: "{idx}", class: "{line_cls}", "{line}" }
                            }
                        }
                    }
                }
            } else if is_media_tab {
                div { class: "flex-1 flex flex-col items-center justify-center p-6 overflow-auto min-h-0 bg-[#0a0a0a]",
                    match &media_preview {
                        Some(Ok((MediaViewerKind::Image, uri))) => rsx! {
                            img {
                                src: "{uri}",
                                alt: "{rel_path}",
                                class: "max-w-full max-h-full object-contain rounded-lg border border-[#222222] shadow-2xl",
                            }
                        },
                        Some(Ok((MediaViewerKind::Audio, uri))) => rsx! {
                            div { class: "flex flex-col items-center gap-3 p-6 rounded-2xl bg-[#111111] border border-[#222222] max-w-md w-full shadow-xl",
                                span { class: "text-xs font-mono text-neutral-300 truncate max-w-full",
                                    "{rel_path}"
                                }
                                audio {
                                    controls: true,
                                    src: "{uri}",
                                    class: "w-full",
                                }
                            }
                        },
                        Some(Err(_)) | None => rsx! {
                            span { class: "text-xs font-mono text-rose-400 bg-rose-950/30 border border-rose-800/40 rounded-lg px-3 py-2",
                                "[UE-03000001] Failed to load media file."
                            }
                        },
                    }
                }
            } else if is_html_file && *is_preview_mode.read() {
                div { class: "flex-1 flex overflow-hidden min-h-0 bg-[#0c0c0c] relative select-auto",
                    iframe {
                        srcdoc: "{current_content}",
                        class: "w-full h-full border-0 bg-transparent select-auto",
                    }
                }
            } else {
                div { class: "flex-1 flex overflow-hidden min-h-0 bg-[#0a0a0a] relative font-mono text-xs leading-5",
                    // Virtualized Line Numbers Gutter
                    div {
                        id: "{gutter_id}",
                        class: "w-12 bg-[#0c0c0c] border-r border-[#1a1a1a] text-right pr-3 select-none text-neutral-600 font-mono text-[11px] py-3 overflow-hidden shrink-0",
                        div {
                            style: "height: {total_height_px}px; position: relative;",
                            div {
                                style: "padding-top: {top_spacer_px}px;",
                                for (idx, _) in visible_lines.iter() {
                                    div { key: "{idx}", class: "h-5 leading-5", "{idx + 1}" }
                                }
                            }
                        }
                    }

                    // Dual-Layer Virtualized Code Canvas
                    div { class: "flex-1 relative h-full overflow-hidden",
                        // Underneath: Windowed Syntax-Highlighted Layer
                        div {
                            id: "{hl_id}",
                            class: "absolute inset-0 p-3 overflow-hidden pointer-events-none select-none font-mono text-xs leading-5 whitespace-pre",
                            div {
                                style: "height: {total_height_px}px; position: relative;",
                                div {
                                    style: "padding-top: {top_spacer_px}px;",
                                    for (idx, line) in visible_lines.iter() {
                                        {
                                            let tokens = tokenize_code_line(line, lang);
                                            rsx! {
                                                div { key: "{idx}", class: "h-5 leading-5 flex",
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

                        // Foreground: Interactive Textarea with Native Scroll Sync (uncontrolled value to preserve caret/scroll)
                        textarea {
                            id: "{ta_id}",
                            class: "absolute inset-0 w-full h-full p-3 font-mono text-xs leading-5 whitespace-pre bg-transparent text-transparent caret-cyan-400 focus:outline-none resize-none border-0 scrollbar-none select-text [overscroll-behavior:contain] [will-change:scroll-position]",
                            spellcheck: "false",
                            autocapitalize: "off",
                            autocorrect: "off",
                            onmounted: move |_| {
                                let ta_js = ta_id_mount.clone();
                                let hl_js = hl_id_mount.clone();
                                let gutter_js = gutter_id_mount.clone();
                                let initial_val = content.read().clone();
                                let _ = document::eval(&format!(
                                    r#"
                                    (() => {{
                                        const ta = document.getElementById({ta:?});
                                        const hl = document.getElementById({hl:?});
                                        const gutter = document.getElementById({gutter:?});
                                        if (!ta) return;
                                        if (ta.value !== {val:?}) {{
                                            ta.value = {val:?};
                                        }}
                                        if (!ta._syncBound) {{
                                            ta._syncBound = true;
                                            const syncScroll = () => {{
                                                if (hl) {{
                                                    hl.scrollTop = ta.scrollTop;
                                                    hl.scrollLeft = ta.scrollLeft;
                                                }}
                                                if (gutter) {{
                                                    gutter.scrollTop = ta.scrollTop;
                                                }}
                                            }};
                                            ta.addEventListener('scroll', syncScroll, {{ passive: true }});
                                            ta.addEventListener('keydown', (e) => {{
                                                if (e.key === 'Tab') {{
                                                    e.preventDefault();
                                                    const start = ta.selectionStart;
                                                    const end = ta.selectionEnd;
                                                    if (e.shiftKey) {{
                                                        const val = ta.value;
                                                        const lineStart = val.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
                                                        let remove = 0;
                                                        while (remove < 4 && val[lineStart + remove] === ' ') remove++;
                                                        if (remove > 0) {{
                                                            ta.setRangeText('', lineStart, lineStart + remove, 'preserve');
                                                            const nextPos = Math.max(lineStart, start - remove);
                                                            ta.setSelectionRange(nextPos, Math.max(nextPos, end - remove));
                                                            ta.dispatchEvent(new Event('input', {{ bubbles: true }}));
                                                        }}
                                                    }} else {{
                                                        ta.setRangeText('    ', start, end, 'end');
                                                        ta.dispatchEvent(new Event('input', {{ bubbles: true }}));
                                                    }}
                                                }}
                                            }});
                                        }}
                                    }})();
                                    "#,
                                    ta = ta_js,
                                    hl = hl_js,
                                    gutter = gutter_js,
                                    val = initial_val,
                                ));
                                if !is_diff_tab {
                                    let root_opt = state.read().project_root.clone();
                                    let file_opt = abs_mount
                                        .clone()
                                        .or_else(|| root_opt.as_ref().map(|r| r.join(&rel_mount)));
                                    if let Some(file_path) = file_opt {
                                        let text_snapshot = content.read().clone();
                                        spawn(async move {
                                            LspService::did_open(&file_path, &text_snapshot).await;
                                        });
                                    }
                                }
                            },
                            onscroll: move |evt| {
                                let top = evt.scroll_top();
                                let left = evt.scroll_left();
                                let height = evt.client_height() as f64;
                                exact_scroll_top.set(top);
                                scroll_left.set(left);
                                hover_doc.set(None);
                                last_hover_word.set(None);
                                if height > 0.0 && (*viewport_height.read() - height).abs() > 20.0 {
                                    viewport_height.set(height);
                                }
                                if (*scroll_top.read() - top).abs() >= LINE_HEIGHT_PX * 2.0 {
                                    scroll_top.set(top);
                                }
                            },
                            onmousemove: move |evt| {
                                let coords = evt.element_coordinates();
                                let raw_y = (coords.y + *exact_scroll_top.read() - EDITOR_PAD_PX).max(0.0);
                                let raw_x = (coords.x + *scroll_left.read() - EDITOR_PAD_PX).max(0.0);
                                let line_u = (raw_y / LINE_HEIGHT_PX).floor() as usize;
                                let col_u = (raw_x / CHAR_WIDTH_PX).floor() as usize;

                                let Some((w_start, w_end)) = symbol_word_bounds(&content.read(), line_u, col_u) else {
                                    last_hover_word.set(None);
                                    let next_seq = *hover_seq.read() + 1;
                                    hover_seq.set(next_seq);
                                    if hover_doc.read().is_some() && !*hover_inside_popup.read() {
                                        schedule_hover_close(
                                            hover_doc,
                                            last_hover_word,
                                            hover_inside_popup,
                                            hover_close_seq,
                                            5000,
                                        );
                                    }
                                    return;
                                };

                                let word_key = (line_u, w_start, w_end);
                                if *last_hover_word.read() == Some(word_key) {
                                    return;
                                }
                                last_hover_word.set(Some(word_key));

                                let next_seq = *hover_seq.read() + 1;
                                hover_seq.set(next_seq);
                                let cancel_close = *hover_close_seq.read() + 1;
                                hover_close_seq.set(cancel_close);
                                let root_opt = state.read().project_root.clone();
                                let file_opt = abs_hover
                                    .clone()
                                    .or_else(|| root_opt.as_ref().map(|r| r.join(&rel_hover)));
                                let popup_x = coords.x;
                                let popup_y = coords.y;

                                if let Some(file_path) = file_opt {
                                    spawn(async move {
                                        match LspService::hover(&file_path, line_u as u32, col_u as u32).await {
                                            Ok(Some(md)) if *hover_seq.read() == next_seq => {
                                                let cancel_close = *hover_close_seq.read() + 1;
                                                hover_close_seq.set(cancel_close);
                                                hover_doc.set(Some(HoverPopup {
                                                    x: popup_x,
                                                    y: popup_y,
                                                    line: line_u,
                                                    word_start: w_start,
                                                    word_end: w_end,
                                                    markdown: md,
                                                }));
                                            }
                                            _ if *hover_seq.read() == next_seq => {
                                                last_hover_word.set(None);
                                            }
                                            _ => {}
                                        }
                                    });
                                }
                            },
                            onmouseup: move |evt| {
                                let coords = evt.element_coordinates();
                                let raw_y = (coords.y + *exact_scroll_top.read() - EDITOR_PAD_PX).max(0.0);
                                let raw_x = (coords.x + *scroll_left.read() - EDITOR_PAD_PX).max(0.0);
                                let line_u = (raw_y / LINE_HEIGHT_PX).floor() as usize;
                                let col_u = (raw_x / CHAR_WIDTH_PX).floor() as usize;

                                // Support text highlighted/selected up to the end of a word (col_u - 1)
                                let bounds = symbol_word_bounds(&content.read(), line_u, col_u)
                                    .map(|(s, e)| (col_u, s, e))
                                    .or_else(|| {
                                        col_u.checked_sub(1).and_then(|prev| {
                                            symbol_word_bounds(&content.read(), line_u, prev)
                                                .map(|(s, e)| (prev, s, e))
                                        })
                                    });

                                if let Some((target_col, w_start, w_end)) = bounds {
                                    let next_seq = *hover_seq.read() + 1;
                                    hover_seq.set(next_seq);
                                    last_hover_word.set(Some((line_u, w_start, w_end)));
                                    let root_opt = state.read().project_root.clone();
                                    let file_opt = abs_mouseup
                                        .clone()
                                        .or_else(|| root_opt.as_ref().map(|r| r.join(&rel_mouseup)));
                                    let popup_x = coords.x;
                                    let popup_y = coords.y;

                                    if let Some(file_path) = file_opt {
                                        spawn(async move {
                                            match LspService::hover(&file_path, line_u as u32, target_col as u32).await {
                                                Ok(Some(md)) if *hover_seq.read() == next_seq => {
                                                    let cancel_close = *hover_close_seq.read() + 1;
                                                    hover_close_seq.set(cancel_close);
                                                    hover_doc.set(Some(HoverPopup {
                                                        x: popup_x,
                                                        y: popup_y,
                                                        line: line_u,
                                                        word_start: w_start,
                                                        word_end: w_end,
                                                        markdown: md,
                                                    }));
                                                }
                                                _ if *hover_seq.read() == next_seq => {
                                                    last_hover_word.set(None);
                                                }
                                                _ => {}
                                            }
                                        });
                                    }
                                }
                            },
                            onmouseleave: move |_| {
                                last_hover_word.set(None);
                                let next_seq = *hover_seq.read() + 1;
                                hover_seq.set(next_seq);
                                if hover_doc.read().is_some() {
                                    schedule_hover_close(
                                        hover_doc,
                                        last_hover_word,
                                        hover_inside_popup,
                                        hover_close_seq,
                                        5000,
                                    );
                                }
                            },
                            oninput: move |evt| {
                                let new_val = evt.value();
                                let prev_val = content.read().clone();
                                if prev_val != new_val {
                                    let mut stack = undo_stack.write();
                                    if stack.last() != Some(&prev_val) {
                                        stack.push(prev_val);
                                        if stack.len() > 200 {
                                            stack.remove(0);
                                        }
                                    }
                                    redo_stack.write().clear();
                                }
                                hover_doc.set(None);
                                last_hover_word.set(None);
                                content.set(new_val.clone());
                                if !*is_modified.read() {
                                    is_modified.set(true);
                                    editor_state.write().set_tab_modified(&rel_input, true);
                                }
                                let root_opt = state.read().project_root.clone();
                                let file_opt = abs_change
                                    .clone()
                                    .or_else(|| root_opt.as_ref().map(|r| r.join(&rel_change)));
                                if let Some(file_path) = file_opt {
                                    let seq = *lsp_change_seq.read() + 1;
                                    lsp_change_seq.set(seq);
                                    spawn(async move {
                                        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                                        if *lsp_change_seq.read() == seq {
                                            LspService::did_change(&file_path, &new_val).await;
                                        }
                                    });
                                }
                            },
                            onkeydown: move |evt| {
                                let is_ctrl = evt.modifiers().contains(Modifiers::CONTROL)
                                    || evt.modifiers().contains(Modifiers::META);
                                let is_shift = evt.modifiers().contains(Modifiers::SHIFT);
                                if is_ctrl && matches!(evt.key(), Key::Character(ref c) if c.eq_ignore_ascii_case("s")) {
                                    evt.prevent_default();
                                    save_tab_to_disk(state, editor_state, is_modified, save_error, content, &rel_save_key, abs_save_key.as_ref());
                                } else if is_ctrl && !is_shift && matches!(evt.key(), Key::Character(ref c) if c.eq_ignore_ascii_case("z")) {
                                    evt.prevent_default();
                                    if let Some(prev) = undo_stack.write().pop() {
                                        let cur = content.read().clone();
                                        redo_stack.write().push(cur);
                                        content.set(prev.clone());
                                        is_modified.set(true);
                                        editor_state.write().set_tab_modified(&rel_undo_key, true);
                                        let ta_js = serde_json::to_string(&ta_id_key).unwrap_or_else(|_| "\"\"".to_string());
                                        let val_js = serde_json::to_string(&prev).unwrap_or_else(|_| "\"\"".to_string());
                                        let _ = document::eval(&format!(
                                            "(() => {{ const ta = document.getElementById({ta}); if (ta) {{ const st = ta.scrollTop; const sl = ta.scrollLeft; ta.value = {val}; ta.scrollTop = st; ta.scrollLeft = sl; }} }})()",
                                            ta = ta_js,
                                            val = val_js,
                                        ));
                                        let root_opt = state.read().project_root.clone();
                                        let file_opt = abs_undo_key
                                            .clone()
                                            .or_else(|| root_opt.as_ref().map(|r| r.join(&rel_undo_key)));
                                        if let Some(file_path) = file_opt {
                                            spawn(async move {
                                                LspService::did_change(&file_path, &prev).await;
                                            });
                                        }
                                    }
                                } else if (is_ctrl && is_shift && matches!(evt.key(), Key::Character(ref c) if c.eq_ignore_ascii_case("z")))
                                    || (is_ctrl && !is_shift && matches!(evt.key(), Key::Character(ref c) if c.eq_ignore_ascii_case("y")))
                                {
                                    evt.prevent_default();
                                    if let Some(next_val) = redo_stack.write().pop() {
                                        let cur = content.read().clone();
                                        undo_stack.write().push(cur);
                                        content.set(next_val.clone());
                                        is_modified.set(true);
                                        editor_state.write().set_tab_modified(&rel_undo_key, true);
                                        let ta_js = serde_json::to_string(&ta_id_key).unwrap_or_else(|_| "\"\"".to_string());
                                        let val_js = serde_json::to_string(&next_val).unwrap_or_else(|_| "\"\"".to_string());
                                        let _ = document::eval(&format!(
                                            "(() => {{ const ta = document.getElementById({ta}); if (ta) {{ const st = ta.scrollTop; const sl = ta.scrollLeft; ta.value = {val}; ta.scrollTop = st; ta.scrollLeft = sl; }} }})()",
                                            ta = ta_js,
                                            val = val_js,
                                        ));
                                        let root_opt = state.read().project_root.clone();
                                        let file_opt = abs_undo_key
                                            .clone()
                                            .or_else(|| root_opt.as_ref().map(|r| r.join(&rel_undo_key)));
                                        if let Some(file_path) = file_opt {
                                            spawn(async move {
                                                LspService::did_change(&file_path, &next_val).await;
                                            });
                                        }
                                    }
                                } else if evt.key() == Key::Escape {
                                    editor_state.write().close_all_tabs();
                                }
                            }
                        }

                        if let Some(ref popup) = *hover_doc.read() {
                            div {
                                class: "absolute z-30 max-w-lg max-h-64 overflow-y-auto overflow-x-auto bg-[#121212] border border-[#2e2e2e] rounded-xl p-3 shadow-2xl select-text",
                                style: "left: {popup.x}px; top: {popup.y + 18.0}px;",
                                onmouseenter: move |_| {
                                    hover_inside_popup.set(true);
                                    let cancel_close = *hover_close_seq.read() + 1;
                                    hover_close_seq.set(cancel_close);
                                },
                                onmouseleave: move |_| {
                                    hover_inside_popup.set(false);
                                    schedule_hover_close(
                                        hover_doc,
                                        last_hover_word,
                                        hover_inside_popup,
                                        hover_close_seq,
                                        300,
                                    );
                                },
                                MarkdownView { content: Some(popup.markdown.clone()) }
                            }
                        }
                    }
                }
            }
        }
    }
}

#[component]
pub fn FileEditor() -> Element {
    let mut editor_state = use_context::<Signal<EditorState>>();
    let current_editor = editor_state.read();
    let open_tabs = current_editor.open_tabs.clone();
    let active_idx = current_editor.active_tab_index;
    drop(current_editor);

    if open_tabs.is_empty() {
        return rsx! {};
    }

    rsx! {
        div { class: "flex-1 flex flex-col bg-[#0e0e0e] border border-[#222222] rounded-xl overflow-hidden my-3 shadow-2xl min-h-0",
            // Multi-Tabs Header Row
            div { class: "h-10 bg-[#121212] border-b border-[#222222] flex items-center justify-between select-none shrink-0 px-2",
                div { class: "flex items-center gap-1 overflow-x-auto scrollbar-none flex-1 pr-3 py-1",
                    for (idx, tab) in open_tabs.iter().enumerate() {
                        {
                            let is_active = idx == active_idx;
                            let fname = get_file_basename(&tab.rel_path);
                            let (badge_text, badge_style) = get_tab_badge(fname);
                            let tab_modified = tab.is_modified;
                            let tab_rel = tab.rel_path.clone();

                            rsx! {
                                div {
                                    key: "{tab_rel}",
                                    class: if is_active {
                                        "group/tab flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#1c1c1c] border border-[#2e2e2e] text-neutral-100 text-xs font-mono font-medium cursor-pointer shadow-sm shrink-0 transition-colors"
                                    } else {
                                        "group/tab flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#141414] hover:bg-[#181818] border border-transparent hover:border-[#262626] text-neutral-400 hover:text-neutral-200 text-xs font-mono cursor-pointer shrink-0 transition-colors"
                                    },
                                    onclick: move |_| {
                                        editor_state.write().select_tab(idx);
                                    },
                                    span { class: "text-[9px] font-bold px-1 rounded border {badge_style}",
                                        "{badge_text}"
                                    }
                                    span { class: "truncate max-w-[140px]", title: "{tab_rel}", "{fname}" }

                                    if tab_modified {
                                        span { class: "text-amber-400 text-[10px] ml-0.5", "●" }
                                    }

                                    button {
                                        class: "text-neutral-500 hover:text-rose-400 text-[10px] ml-1 p-0.5 rounded hover:bg-neutral-800 transition-colors cursor-pointer",
                                        title: "Close tab",
                                        onclick: move |e| {
                                            e.stop_propagation();
                                            editor_state.write().close_tab(idx);
                                        },
                                        "✕"
                                    }
                                }
                            }
                        }
                    }
                }

                // Close All / Return to Chat Button
                div { class: "flex items-center gap-2 shrink-0 pl-2 border-l border-[#222222]",
                    button {
                        class: "px-2 py-1 text-xs font-mono text-neutral-400 hover:text-white bg-[#1a1a1a] hover:bg-[#262626] border border-[#2e2e2e] rounded-lg transition-colors cursor-pointer flex items-center gap-1",
                        title: "Close all tabs and return to chat",
                        onclick: move |_| {
                            editor_state.write().close_all_tabs();
                        },
                        span { "Chat" }
                        span { class: "text-[10px]", "✕" }
                    }
                }
            }

            // Mounted per-tab panes (inactive tabs stay mounted and hidden, no DOM rebuild!)
            for (idx, tab) in open_tabs.iter().enumerate() {
                EditorTabPane {
                    key: "{tab.rel_path}",
                    rel_path: tab.rel_path.clone(),
                    is_active: idx == active_idx,
                    diff_content: tab.diff_content.clone(),
                    abs_path: tab.abs_path.clone(),
                }
            }
        }
    }
}
