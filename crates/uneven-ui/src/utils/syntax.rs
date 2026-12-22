use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use two_face::re_exports::syntect;
use syntect::easy::HighlightLines;
use syntect::highlighting::{FontStyle, HighlightState, Highlighter, Style, Theme, ThemeSet};
use syntect::parsing::{ParseState, ScopeStack, SyntaxReference, SyntaxSet};
use two_face::theme::EmbeddedThemeName;

static SYNTAX_SET: OnceLock<SyntaxSet> = OnceLock::new();

pub const COMMUNITY_THEMES: &[(&str, &str)] = &[
    ("CatppuccinMocha", "Catppuccin Mocha (Dark)"),
    ("Dracula", "Dracula (Dark)"),
    ("OneHalfDark", "One Half Dark"),
    ("Nord", "Nord (Dark)"),
    ("GruvboxDark", "Gruvbox Dark"),
    ("MonokaiExtended", "Monokai Extended (Dark)"),
    ("TwoDark", "Two Dark"),
    ("SolarizedDark", "Solarized Dark"),
    ("DarkNeon", "Dark Neon (Black)"),
    ("Leet", "1337 / Leet (Dark)"),
    ("ColdarkDark", "Coldark Dark"),
    ("CatppuccinMacchiato", "Catppuccin Macchiato (Dark)"),
    ("CatppuccinFrappe", "Catppuccin Frappe (Dark)"),
    ("CatppuccinLatte", "Catppuccin Latte (Light)"),
    ("Github", "GitHub (Light)"),
    ("OneHalfLight", "One Half Light"),
    ("GruvboxLight", "Gruvbox Light"),
    ("SolarizedLight", "Solarized Light"),
    ("Custom", "Custom (theme.tmTheme)"),
];

fn syntax_set() -> &'static SyntaxSet {
    SYNTAX_SET.get_or_init(two_face::syntax::extra_newlines)
}

pub fn custom_theme_path() -> PathBuf {
    uneven_core::infrastructure::utils::paths::global_uneven_dir()
        .join("config")
        .join("theme.tmTheme")
}

pub fn ensure_custom_theme_path() -> std::io::Result<PathBuf> {
    let path = custom_theme_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if !path.exists() {
        let starter = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>name</key>
    <string>Uneven Custom</string>
    <key>settings</key>
    <array>
        <dict>
            <key>settings</key>
            <dict>
                <key>background</key>
                <string>#0a0a0a</string>
                <key>foreground</key>
                <string>#cdd6f4</string>
            </dict>
        </dict>
        <dict>
            <key>name</key>
            <string>Comment</string>
            <key>scope</key>
            <string>comment</string>
            <key>settings</key>
            <dict>
                <key>foreground</key>
                <string>#7f849c</string>
                <key>fontStyle</key>
                <string>italic</string>
            </dict>
        </dict>
        <dict>
            <key>name</key>
            <string>Keyword</string>
            <key>scope</key>
            <string>keyword, storage.type</string>
            <key>settings</key>
            <dict>
                <key>foreground</key>
                <string>#cba6f7</string>
            </dict>
        </dict>
        <dict>
            <key>name</key>
            <string>String</string>
            <key>scope</key>
            <string>string</string>
            <key>settings</key>
            <dict>
                <key>foreground</key>
                <string>#a6e3a1</string>
            </dict>
        </dict>
    </array>
</dict>
</plist>
"#;
        std::fs::write(&path, starter)?;
    }
    Ok(path)
}

fn resolve_embedded_theme(name: &str) -> EmbeddedThemeName {
    match name {
        "Ansi" => EmbeddedThemeName::Ansi,
        "Base16" => EmbeddedThemeName::Base16,
        "Base16EightiesDark" => EmbeddedThemeName::Base16EightiesDark,
        "Base16MochaDark" => EmbeddedThemeName::Base16MochaDark,
        "Base16OceanDark" => EmbeddedThemeName::Base16OceanDark,
        "Base16OceanLight" => EmbeddedThemeName::Base16OceanLight,
        "Base16_256" => EmbeddedThemeName::Base16_256,
        "CatppuccinFrappe" => EmbeddedThemeName::CatppuccinFrappe,
        "CatppuccinLatte" => EmbeddedThemeName::CatppuccinLatte,
        "CatppuccinMacchiato" => EmbeddedThemeName::CatppuccinMacchiato,
        "CatppuccinMocha" => EmbeddedThemeName::CatppuccinMocha,
        "ColdarkCold" => EmbeddedThemeName::ColdarkCold,
        "ColdarkDark" => EmbeddedThemeName::ColdarkDark,
        "DarkNeon" => EmbeddedThemeName::DarkNeon,
        "Dracula" => EmbeddedThemeName::Dracula,
        "Github" => EmbeddedThemeName::Github,
        "GruvboxDark" => EmbeddedThemeName::GruvboxDark,
        "GruvboxLight" => EmbeddedThemeName::GruvboxLight,
        "InspiredGithub" => EmbeddedThemeName::InspiredGithub,
        "Leet" => EmbeddedThemeName::Leet,
        "MonokaiExtended" => EmbeddedThemeName::MonokaiExtended,
        "MonokaiExtendedBright" => EmbeddedThemeName::MonokaiExtendedBright,
        "MonokaiExtendedLight" => EmbeddedThemeName::MonokaiExtendedLight,
        "MonokaiExtendedOrigin" => EmbeddedThemeName::MonokaiExtendedOrigin,
        "Nord" => EmbeddedThemeName::Nord,
        "OneHalfDark" => EmbeddedThemeName::OneHalfDark,
        "OneHalfLight" => EmbeddedThemeName::OneHalfLight,
        "SolarizedDark" => EmbeddedThemeName::SolarizedDark,
        "SolarizedLight" => EmbeddedThemeName::SolarizedLight,
        "SublimeSnazzy" => EmbeddedThemeName::SublimeSnazzy,
        "TwoDark" => EmbeddedThemeName::TwoDark,
        "Zenburn" => EmbeddedThemeName::Zenburn,
        _ => EmbeddedThemeName::CatppuccinMocha,
    }
}

fn resolve_theme(theme_name: &str) -> Theme {
    if theme_name == "Custom" {
        let custom_path = custom_theme_path();
        if custom_path.is_file()
            && let Ok(custom_theme) = ThemeSet::get_theme(&custom_path)
        {
            return custom_theme;
        }
    }
    let ts = two_face::theme::extra();
    ts[resolve_embedded_theme(theme_name)].clone()
}

/// Returns `(background, gutter_background, foreground)` CSS color strings for the given theme.
pub fn theme_colors(theme_name: &str) -> (String, String, String) {
    let theme = resolve_theme(theme_name);
    let bg = theme
        .settings
        .background
        .map(|c| format!("rgb({}, {}, {})", c.r, c.g, c.b))
        .unwrap_or_else(|| "#0a0a0a".to_string());
    let gutter = theme
        .settings
        .gutter
        .or(theme.settings.background)
        .map(|c| format!("rgb({}, {}, {})", c.r, c.g, c.b))
        .unwrap_or_else(|| bg.clone());
    let fg = theme
        .settings
        .foreground
        .map(|c| format!("rgb({}, {}, {})", c.r, c.g, c.b))
        .unwrap_or_else(|| "#e5e5e5".to_string());
    (bg, gutter, fg)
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
#[cfg(test)]
pub fn highlight_visible_lines(
    file_path: &str,
    lines: &[&str],
    start_idx: usize,
    end_idx: usize,
) -> Vec<(usize, Vec<(String, String)>)> {
    highlight_visible_lines_with_theme(file_path, lines, start_idx, end_idx, "CatppuccinMocha")
}

/// Highlights `[start_idx..end_idx]` using the requested `two-face` theme name or `Custom`.
pub fn highlight_visible_lines_with_theme(
    file_path: &str,
    lines: &[&str],
    start_idx: usize,
    end_idx: usize,
    theme_name: &str,
) -> Vec<(usize, Vec<(String, String)>)> {
    if start_idx >= end_idx || lines.is_empty() {
        return Vec::new();
    }

    let ss = syntax_set();
    let syntax = resolve_syntax(ss, file_path);
    let theme = resolve_theme(theme_name);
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
        &theme,
        HighlightState::new(&Highlighter::new(&theme), ScopeStack::new()),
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
        assert!(!highlight_visible_lines("Cargo.toml", &toml, 0, 1)[0].1.is_empty());
    }
}
