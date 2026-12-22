use crate::routes::Route;
use crate::state::{save_appearance_config, AppState, EditorState, UiTheme};
use crate::utils::syntax::{
    ensure_custom_theme_path, highlight_visible_lines_with_theme, theme_colors, COMMUNITY_THEMES,
};
use dioxus::prelude::*;

const FONT_FAMILY_OPTIONS: &[(&str, &str)] = &[
    (
        "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        "System Mono",
    ),
    ("'JetBrains Mono', ui-monospace, monospace", "JetBrains Mono"),
    ("'Fira Code', ui-monospace, monospace", "Fira Code"),
    ("'Cascadia Code', ui-monospace, monospace", "Cascadia Code"),
    ("'Source Code Pro', ui-monospace, monospace", "Source Code Pro"),
    ("'IBM Plex Mono', ui-monospace, monospace", "IBM Plex Mono"),
];

const FONT_SIZE_OPTIONS: &[u8] = &[14, 15, 16, 17, 18];

const FONT_WEIGHT_OPTIONS: &[(u16, &str)] = &[
    (400, "400 (Regular)"),
    (500, "500 (Medium)"),
    (600, "600 (SemiBold)"),
    (700, "700 (Bold)"),
    (800, "800 (ExtraBold)"),
];

#[component]
pub fn AppearanceSection(mut save_status: Signal<Option<String>>) -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let mut editor_state = use_context::<Signal<EditorState>>();
    let nav = use_navigator();

    let appearance = state.read().appearance.clone();
    let (theme_bg, _, _) = theme_colors(&appearance.editor_theme);
    let line_height_px = (appearance.editor_font_size as u16) + 6;
    let preview_style = format!(
        "font-family: {}; font-size: {}px; font-weight: {}; line-height: {}px; background-color: {};",
        appearance.editor_font_family,
        appearance.editor_font_size,
        appearance.editor_font_weight,
        line_height_px,
        theme_bg
    );

    let sample_lines = [
        "// Theme & typography preview",
        "pub fn apply_appearance(theme: &str) -> bool {",
        "    let ready = !theme.is_empty();",
        "    ready",
        "}",
    ];
    let highlighted_preview = highlight_visible_lines_with_theme(
        "preview.rs",
        &sample_lines,
        0,
        sample_lines.len(),
        &appearance.editor_theme,
    );

    rsx! {
        div { class: "bg-[#111111] border border-[#202020] rounded-xl p-5 flex flex-col gap-5 shadow-xl",
            div { class: "border-b border-[#1c1c1c] pb-3",
                h2 { class: "text-sm font-semibold text-neutral-100", "Appearance & Editor" }
                p { class: "text-xs text-neutral-500 mt-0.5",
                    "Customize interface color mode, editor typography, and syntax highlighting."
                }
            }

            // UI Theme Switcher (Black / White)
            div { class: "bg-[#121212] border border-[#222222] rounded-xl p-4 flex items-center justify-between gap-4 flex-wrap",
                div { class: "flex flex-col gap-0.5",
                    span { class: "text-sm font-medium text-neutral-100", "UI Theme" }
                    span { class: "text-xs text-neutral-500",
                        "Switch the workspace interface between Black and White."
                    }
                }
                div { class: "flex items-center gap-2",
                    button {
                        class: if appearance.ui_theme == UiTheme::Black {
                            "px-3.5 py-1.5 rounded-lg text-xs font-mono font-semibold bg-[#1f1f1f] border border-cyan-500/70 text-neutral-100 cursor-pointer transition-colors"
                        } else {
                            "px-3.5 py-1.5 rounded-lg text-xs font-mono bg-[#161616] hover:bg-[#1c1c1c] border border-[#2a2a2a] text-neutral-400 cursor-pointer transition-colors"
                        },
                        onclick: move |_| {
                            let mut s = state.write();
                            s.appearance.ui_theme = UiTheme::Black;
                            save_appearance_config(&s.appearance);
                            save_status.set(Some("UI theme switched to Black.".to_string()));
                        },
                        "Black"
                    }
                    button {
                        class: if appearance.ui_theme == UiTheme::White {
                            "px-3.5 py-1.5 rounded-lg text-xs font-mono font-semibold bg-[#1f1f1f] border border-cyan-500/70 text-neutral-100 cursor-pointer transition-colors"
                        } else {
                            "px-3.5 py-1.5 rounded-lg text-xs font-mono bg-[#161616] hover:bg-[#1c1c1c] border border-[#2a2a2a] text-neutral-400 cursor-pointer transition-colors"
                        },
                        onclick: move |_| {
                            let mut s = state.write();
                            s.appearance.ui_theme = UiTheme::White;
                            save_appearance_config(&s.appearance);
                            save_status.set(Some("UI theme switched to White.".to_string()));
                        },
                        "White"
                    }
                }
            }

            // Editor Syntax Theme + Edit theme.tmTheme
            div { class: "bg-[#121212] border border-[#222222] rounded-xl p-4 flex flex-col gap-3",
                div { class: "flex items-center justify-between gap-3 flex-wrap",
                    div { class: "flex flex-col gap-0.5",
                        span { class: "text-sm font-medium text-neutral-100", "Editor Syntax Theme" }
                        span { class: "text-xs text-neutral-500",
                            "Choose a built-in palette or edit your custom theme file."
                        }
                    }
                    button {
                        class: "px-3 py-1.5 rounded-lg bg-[#1a1a1a] hover:bg-[#242424] border border-[#2e2e2e] text-xs font-mono text-neutral-200 cursor-pointer transition-colors shrink-0",
                        onclick: move |_| {
                            match ensure_custom_theme_path() {
                                Ok(path) => {
                                    {
                                        let mut s = state.write();
                                        s.appearance.editor_theme = "Custom".to_string();
                                        save_appearance_config(&s.appearance);
                                    }
                                    editor_state.write().open_external_file_tab(path);
                                    nav.push(Route::CockpitPage {});
                                }
                                Err(_) => {
                                    save_status.set(Some(
                                        "[UE-02000001] Failed to open custom theme file.".to_string(),
                                    ));
                                }
                            }
                        },
                        "Edit theme.tmTheme"
                    }
                }
                select {
                    class: "w-full bg-[#141414] border border-[#262626] rounded-lg px-3 py-2 text-xs font-mono text-neutral-100 focus:outline-none focus:border-cyan-500 cursor-pointer",
                    value: "{appearance.editor_theme}",
                    onchange: move |evt| {
                        let chosen = evt.value();
                        let mut s = state.write();
                        s.appearance.editor_theme = chosen.clone();
                        save_appearance_config(&s.appearance);
                        save_status.set(Some(format!("Editor syntax theme set to {}.", chosen)));
                    },
                    for (id, label) in COMMUNITY_THEMES {
                        option {
                            key: "{id}",
                            value: "{id}",
                            selected: appearance.editor_theme == *id,
                            "{label}"
                        }
                    }
                }
            }

            // Editor Typography (Font Family, Size, Weight via select dropdowns)
            div { class: "bg-[#121212] border border-[#222222] rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4",
                div { class: "flex flex-col gap-1.5",
                    label { class: "text-xs font-medium text-neutral-300", "Font Family" }
                    select {
                        class: "bg-[#141414] border border-[#262626] rounded-lg px-3 py-2 text-xs font-mono text-neutral-100 focus:outline-none focus:border-cyan-500 cursor-pointer",
                        value: "{appearance.editor_font_family}",
                        onchange: move |evt| {
                            let mut s = state.write();
                            s.appearance.editor_font_family = evt.value();
                            save_appearance_config(&s.appearance);
                            save_status.set(Some("Editor font family updated.".to_string()));
                        },
                        for (css_val, label) in FONT_FAMILY_OPTIONS {
                            option {
                                key: "{label}",
                                value: "{css_val}",
                                selected: appearance.editor_font_family == *css_val,
                                "{label}"
                            }
                        }
                    }
                }

                div { class: "flex flex-col gap-1.5",
                    label { class: "text-xs font-medium text-neutral-300", "Font Size" }
                    select {
                        class: "bg-[#141414] border border-[#262626] rounded-lg px-3 py-2 text-xs font-mono text-neutral-100 focus:outline-none focus:border-cyan-500 cursor-pointer",
                        value: "{appearance.editor_font_size}",
                        onchange: move |evt| {
                            if let Ok(size) = evt.value().parse::<u8>() {
                                let clamped = size.clamp(14, 18);
                                let mut s = state.write();
                                s.appearance.editor_font_size = clamped;
                                save_appearance_config(&s.appearance);
                                save_status.set(Some(format!("Editor font size set to {}px.", clamped)));
                            }
                        },
                        for size in FONT_SIZE_OPTIONS {
                            option {
                                key: "{size}",
                                value: "{size}",
                                selected: appearance.editor_font_size == *size,
                                "{size}px"
                            }
                        }
                    }
                }

                div { class: "flex flex-col gap-1.5",
                    label { class: "text-xs font-medium text-neutral-300", "Font Weight" }
                    select {
                        class: "bg-[#141414] border border-[#262626] rounded-lg px-3 py-2 text-xs font-mono text-neutral-100 focus:outline-none focus:border-cyan-500 cursor-pointer",
                        value: "{appearance.editor_font_weight}",
                        onchange: move |evt| {
                            if let Ok(weight) = evt.value().parse::<u16>() {
                                let mut s = state.write();
                                s.appearance.editor_font_weight = weight;
                                save_appearance_config(&s.appearance);
                                save_status.set(Some(format!("Editor font weight set to {}.", weight)));
                            }
                        },
                        for (weight, label) in FONT_WEIGHT_OPTIONS {
                            option {
                                key: "{weight}",
                                value: "{weight}",
                                selected: appearance.editor_font_weight == *weight,
                                "{label}"
                            }
                        }
                    }
                }
            }

            // Live Editor Preview
            div { class: "bg-[#121212] border border-[#222222] rounded-xl p-4 flex flex-col gap-2",
                span { class: "text-xs font-medium text-neutral-400", "Live Preview" }
                div {
                    class: "bg-[#0a0a0a] border border-[#1f1f1f] rounded-lg p-3 overflow-x-auto whitespace-pre",
                    style: "{preview_style}",
                    for (idx, spans) in highlighted_preview.iter() {
                        div { key: "{idx}", class: "flex",
                            if spans.is_empty() {
                                span { " " }
                            } else {
                                for (t_idx, (css_style, text)) in spans.iter().enumerate() {
                                    span { key: "{t_idx}", style: "{css_style}", "{text}" }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
