use std::path::Path;
use std::sync::OnceLock;
use two_face::re_exports::syntect;
use syntect::easy::HighlightLines;
use syntect::highlighting::{FontStyle, HighlightState, Highlighter, Style, Theme, ThemeSet};
use syntect::parsing::{ParseState, ScopeStack, SyntaxReference, SyntaxSet};

static SYNTAX_SET: OnceLock<SyntaxSet> = OnceLock::new();
static DEFAULT_THEME: OnceLock<Theme> = OnceLock::new();

fn syntax_set() -> &'static SyntaxSet {
    SYNTAX_SET.get_or_init(two_face::syntax::extra_newlines)
}

fn active_theme() -> &'static Theme {
    DEFAULT_THEME.get_or_init(|| {
        // Allow user-provided TextMate theme override at ~/.uneven/config/theme.tmTheme
        let custom_path = uneven_core::infrastructure::utils::paths::global_uneven_dir()
            .join("config")
            .join("theme.tmTheme");
        if custom_path.is_file()
            && let Ok(custom_theme) = ThemeSet::get_theme(&custom_path)
        {
            return custom_theme;
        }

        let ts = two_face::theme::extra();
        ts[two_face::theme::EmbeddedThemeName::CatppuccinMocha].clone()
    })
}

fn resolve_syntax<'a>(ss: &'a SyntaxSet, file_path: &str) -> &'a SyntaxReference {
    let ext = Path::new(file_path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    ss.find_syntax_by_extension(&ext)
        .or_else(|| {
            let name = Path::new(file_path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");
            ss.find_syntax_by_extension(name)
                .or_else(|| ss.find_syntax_by_first_line(name))
        })
        .unwrap_or_else(|| ss.find_syntax_plain_text())
}

fn style_to_css(style: Style) -> String {
    let fg = style.foreground;
    let mut css = format!("color: rgb({}, {}, {});", fg.r, fg.g, fg.b);
    if style.font_style.contains(FontStyle::ITALIC) {
        css.push_str(" font-style: italic;");
    }
    if style.font_style.contains(FontStyle::BOLD) {
        css.push_str(" font-weight: 600;");
    }
    css
}

/// Highlights only the visible viewport window `[start_idx..end_idx]` while advancing
/// the TextMate parser state across preceding lines so multi-line blocks remain accurate.
pub fn highlight_visible_lines(
    file_path: &str,
    lines: &[&str],
    start_idx: usize,
    end_idx: usize,
) -> Vec<(usize, Vec<(String, String)>)> {
    if start_idx >= end_idx || lines.is_empty() {
        return Vec::new();
    }

    let ss = syntax_set();
    let syntax = resolve_syntax(ss, file_path);
    let theme = active_theme();
    let clamped_end = end_idx.min(lines.len());

    // Advance ParseState quickly up to `start_idx` without building highlight spans.
    let mut parse_state = ParseState::new(syntax);
    let mut line_buf = String::with_capacity(256);
    for line in &lines[..start_idx.min(lines.len())] {
        line_buf.clear();
        line_buf.push_str(line);
        line_buf.push('\n');
        let _ = parse_state.parse_line(&line_buf, ss);
    }

    let mut highlighter = HighlightLines::from_state(
        theme,
        HighlightState::new(&Highlighter::new(theme), ScopeStack::new()),
        parse_state,
    );
    let mut out = Vec::with_capacity(clamped_end.saturating_sub(start_idx));

    for (idx, line) in lines
        .iter()
        .enumerate()
        .take(clamped_end)
        .skip(start_idx)
    {
        line_buf.clear();
        line_buf.push_str(line);
        line_buf.push('\n');
        let spans = match highlighter.highlight_line(&line_buf, ss) {
            Ok(ranges) => ranges
                .into_iter()
                .filter_map(|(style, text)| {
                    let clean = text.trim_end_matches(['\r', '\n']);
                    if clean.is_empty() {
                        None
                    } else {
                        Some((style_to_css(style), clean.to_string()))
                    }
                })
                .collect(),
            Err(_) => {
                if line.is_empty() {
                    Vec::new()
                } else {
                    vec![("color: rgb(229, 229, 229);".to_string(), (*line).to_string())]
                }
            }
        };
        out.push((idx, spans));
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn highlights_rust_multiline_comment_and_keywords() {
        let lines = vec!["/* block", "comment */", "pub fn main() { let x = 42; }"];
        let highlighted = highlight_visible_lines("src/main.rs", &lines, 1, 3);
        assert_eq!(highlighted.len(), 2);
        assert_eq!(highlighted[0].0, 1);
        assert!(!highlighted[0].1.is_empty());
        assert_eq!(highlighted[1].0, 2);
        assert!(highlighted[1].1.len() >= 3);
    }

    #[test]
    fn highlights_vue_ts_and_toml_natively() {
        let vue = vec!["<template><div>{{ msg }}</div></template>"];
        let ts = vec!["export const x: number = 1;"];
        let toml = vec!["[package]\nname = \"uneven\""];
        assert!(highlight_visible_lines("login.vue", &vue, 0, 1)[0].1.len() >= 2);
        assert!(highlight_visible_lines("nuxt.config.ts", &ts, 0, 1)[0].1.len() >= 2);
        assert!(highlight_visible_lines("Cargo.toml", &toml, 0, 1)[0].1.len() >= 1);
    }
}
