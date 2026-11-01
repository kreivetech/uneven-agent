use dioxus::prelude::*;

#[derive(Debug, Clone, PartialEq)]
pub enum InlineSpan {
    Text(String),
    Bold(String),
    Code(String),
    Italic(String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum MarkdownBlock {
    Heading { level: usize, text: String },
    Paragraph(Vec<InlineSpan>),
    BulletItem(Vec<InlineSpan>),
    NumberedItem { number: String, spans: Vec<InlineSpan> },
    CodeBlock { lang: String, code: String },
    EmptyLine,
}

pub fn parse_inline_spans(line: &str) -> Vec<InlineSpan> {
    let mut spans = Vec::new();
    let mut i = 0;
    let chars: Vec<char> = line.chars().collect();
    let mut current_text = String::new();

    while i < chars.len() {
        // Bold: **...** or __...__
        if (i + 1 < chars.len() && chars[i] == '*' && chars[i + 1] == '*')
            || (i + 1 < chars.len() && chars[i] == '_' && chars[i + 1] == '_')
        {
            let marker = chars[i];
            if !current_text.is_empty() {
                spans.push(InlineSpan::Text(current_text.clone()));
                current_text.clear();
            }
            i += 2; // skip opening ** or __
            let start = i;
            let mut closed = false;
            while i + 1 < chars.len() {
                if chars[i] == marker && chars[i + 1] == marker {
                    let bold_content: String = chars[start..i].iter().collect();
                    if !bold_content.is_empty() {
                        spans.push(InlineSpan::Bold(bold_content));
                    }
                    i += 2; // skip closing marker
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed {
                let remaining: String = chars[start..].iter().collect();
                current_text.push(marker);
                current_text.push(marker);
                current_text.push_str(&remaining);
                break;
            }
            continue;
        }

        // Inline code: `...`
        if chars[i] == '`' {
            if !current_text.is_empty() {
                spans.push(InlineSpan::Text(current_text.clone()));
                current_text.clear();
            }
            i += 1; // skip opening `
            let start = i;
            let mut closed = false;
            while i < chars.len() {
                if chars[i] == '`' {
                    let code_content: String = chars[start..i].iter().collect();
                    spans.push(InlineSpan::Code(code_content));
                    i += 1; // skip closing `
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed {
                let remaining: String = chars[start..].iter().collect();
                current_text.push('`');
                current_text.push_str(&remaining);
                break;
            }
            continue;
        }

        // Italic: *...*
        if chars[i] == '*' && (i + 1 >= chars.len() || chars[i + 1] != '*') {
            if !current_text.is_empty() {
                spans.push(InlineSpan::Text(current_text.clone()));
                current_text.clear();
            }
            i += 1; // skip opening *
            let start = i;
            let mut closed = false;
            while i < chars.len() {
                if chars[i] == '*' {
                    let italic_content: String = chars[start..i].iter().collect();
                    if !italic_content.is_empty() {
                        spans.push(InlineSpan::Italic(italic_content));
                    }
                    i += 1; // skip closing *
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed {
                let remaining: String = chars[start..].iter().collect();
                current_text.push('*');
                current_text.push_str(&remaining);
                break;
            }
            continue;
        }

        current_text.push(chars[i]);
        i += 1;
    }

    if !current_text.is_empty() {
        spans.push(InlineSpan::Text(current_text));
    }

    spans
}

pub fn parse_markdown_blocks(content: &str) -> Vec<MarkdownBlock> {
    let sanitized = uneven_core::infrastructure::utils::markdown_cleaner::clean_markdown_for_display(content);
    let mut blocks = Vec::new();
    let lines: Vec<&str> = sanitized.lines().collect();
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

        // 1. Code Block: ```lang ... ```
        if trimmed.starts_with("```") {
            let lang = trimmed.trim_start_matches('`').trim().to_string();
            let mut code_lines = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                code_lines.push(lines[i]);
                i += 1;
            }
            blocks.push(MarkdownBlock::CodeBlock {
                lang,
                code: code_lines.join("\n"),
            });
            i += 1;
            continue;
        }

        // 2. Empty Line
        if trimmed.is_empty() {
            blocks.push(MarkdownBlock::EmptyLine);
            i += 1;
            continue;
        }

        // 3. Heading: #, ##, ###, ####, etc. (Stripping raw '#' and converting to clean levels)
        if trimmed.starts_with('#') {
            let mut level = 0;
            for c in trimmed.chars() {
                if c == '#' {
                    level += 1;
                } else {
                    break;
                }
            }
            if level > 0 && level <= 6 {
                let header_text = trimmed[level..].trim().to_string();
                blocks.push(MarkdownBlock::Heading {
                    level,
                    text: header_text,
                });
                i += 1;
                continue;
            }
        }

        // 4. Bullet item: "- ", "* ", "• "
        if (trimmed.starts_with("- ") || trimmed.starts_with("* ") || trimmed.starts_with("• "))
            && trimmed.len() >= 2
        {
            let item_text = if trimmed.starts_with("• ") {
                &trimmed[3..]
            } else {
                &trimmed[2..]
            };
            let spans = parse_inline_spans(item_text);
            blocks.push(MarkdownBlock::BulletItem(spans));
            i += 1;
            continue;
        }

        // 5. Numbered item: "1. ", "2. ", etc.
        let mut is_numbered = false;
        if let Some(dot_idx) = trimmed.find('.')
            && dot_idx > 0 && dot_idx <= 4 && trimmed[..dot_idx].chars().all(|c| c.is_ascii_digit())
                && let Some(rest) = trimmed[dot_idx + 1..].strip_prefix(' ') {
                    let num = trimmed[..dot_idx].to_string();
                    let spans = parse_inline_spans(rest.trim_start());
                    blocks.push(MarkdownBlock::NumberedItem {
                        number: num,
                        spans,
                    });
                    is_numbered = true;
                    i += 1;
                }
        if is_numbered {
            continue;
        }

        // 6. Regular Paragraph
        let spans = parse_inline_spans(trimmed);
        blocks.push(MarkdownBlock::Paragraph(spans));
        i += 1;
    }

    blocks
}

#[component]
fn InlineSpansView(spans: Vec<InlineSpan>) -> Element {
    rsx! {
        for (idx, span) in spans.into_iter().enumerate() {
            match span {
                InlineSpan::Text(s) => rsx! {
                    span { key: "{idx}", "{s}" }
                },
                InlineSpan::Bold(s) => rsx! {
                    strong { key: "{idx}", class: "font-semibold text-neutral-100", "{s}" }
                },
                InlineSpan::Code(s) => rsx! {
                    code {
                        key: "{idx}",
                        class: "px-1.5 py-0.5 mx-0.5 rounded bg-[#44475a] text-[12px] font-mono text-[#50fa7b] select-text font-medium",
                        "{s}"
                    }
                },
                InlineSpan::Italic(s) => rsx! {
                    em { key: "{idx}", class: "italic text-neutral-300", "{s}" }
                },
            }
        }
    }
}

#[component]
pub fn MarkdownView(content: String) -> Element {
    let blocks = parse_markdown_blocks(&content);

    rsx! {
        div { class: "flex flex-col space-y-1 font-sans text-xs sm:text-sm text-neutral-200 leading-relaxed select-text",
            for (idx, block) in blocks.into_iter().enumerate() {
                match block {
                    MarkdownBlock::Heading { level, text } => match level {
                        1 => rsx! {
                            h2 {
                                key: "h_{idx}",
                                class: "text-base font-bold text-[#bd93f9] mt-3 mb-1.5 tracking-tight font-sans",
                                "{text}"
                            }
                        },
                        2 => rsx! {
                            h3 {
                                key: "h_{idx}",
                                class: "text-sm font-semibold text-[#8be9fd] mt-2.5 mb-1 tracking-tight font-sans",
                                "{text}"
                            }
                        },
                        3 => rsx! {
                            h4 {
                                key: "h_{idx}",
                                class: "text-[13px] font-semibold text-[#50fa7b] mt-2 mb-0.5 tracking-tight font-sans",
                                "{text}"
                            }
                        },
                        _ => rsx! {
                            h5 {
                                key: "h_{idx}",
                                class: "text-xs font-semibold text-[#ffb86c] mt-1.5 mb-0.5 tracking-tight font-sans",
                                "{text}"
                            }
                        },
                    },
                    MarkdownBlock::Paragraph(spans) => rsx! {
                        p { key: "p_{idx}", class: "my-0.5 leading-relaxed",
                            InlineSpansView { spans }
                        }
                    },
                    MarkdownBlock::BulletItem(spans) => rsx! {
                        div { key: "b_{idx}", class: "flex items-start gap-2 my-0.5 pl-1 leading-relaxed",
                            span { class: "text-[#ff79c6] select-none text-xs mt-0.5", "•" }
                            div { class: "flex-1",
                                InlineSpansView { spans }
                            }
                        }
                    },
                    MarkdownBlock::NumberedItem { number, spans } => rsx! {
                        div { key: "n_{idx}", class: "flex items-start gap-2 my-0.5 pl-1 leading-relaxed",
                            span { class: "text-[#8be9fd] font-mono text-xs select-none min-w-[18px]", "{number}." }
                            div { class: "flex-1",
                                InlineSpansView { spans }
                            }
                        }
                    },
                    MarkdownBlock::CodeBlock { lang, code } => rsx! {
                        div {
                            key: "c_{idx}",
                            class: "my-2 rounded-xl bg-[#282a36] overflow-hidden select-text shadow-sm",
                            if !lang.is_empty() {
                                div { class: "px-3 py-1 bg-[#21222c] flex items-center justify-between text-[10px] font-mono text-[#ff79c6] uppercase tracking-wider select-none font-semibold",
                                    span { "{lang}" }
                                }
                            }
                            pre { class: "p-3 overflow-x-auto text-xs font-mono text-[#f8f8f2] leading-relaxed scrollbar-thin",
                                if lang == "diff" {
                                    for (l_idx, line) in code.lines().enumerate() {
                                        if line.starts_with('+') {
                                            div { key: "dl_{l_idx}", class: "text-[#50fa7b] bg-[#50fa7b]/10 px-1 -mx-1 rounded-sm", "{line}" }
                                        } else if line.starts_with('-') {
                                            div { key: "dl_{l_idx}", class: "text-[#ff5555] bg-[#ff5555]/10 px-1 -mx-1 rounded-sm", "{line}" }
                                        } else {
                                            div { key: "dl_{l_idx}", class: "text-[#f8f8f2]/70", "{line}" }
                                        }
                                    }
                                } else {
                                    code { "{code}" }
                                }
                            }
                        }
                    },
                    MarkdownBlock::EmptyLine => rsx! {
                        div { key: "e_{idx}", class: "h-1" }
                    },
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_inline_spans_bold_and_code() {
        let text = "Here is **bold text** and `some_code()` alongside *italic*.";
        let spans = parse_inline_spans(text);

        assert!(spans.iter().any(|s| matches!(s, InlineSpan::Bold(b) if b == "bold text")));
        assert!(spans.iter().any(|s| matches!(s, InlineSpan::Code(c) if c == "some_code()")));
        assert!(spans.iter().any(|s| matches!(s, InlineSpan::Italic(i) if i == "italic")));
    }

    #[test]
    fn test_parse_markdown_blocks_headings() {
        let doc = "### Proposta de Arquitetura\nTexto explicativo.\n\n- Item 1\n- Item 2";
        let blocks = parse_markdown_blocks(doc);

        assert!(matches!(&blocks[0], MarkdownBlock::Heading { level: 3, text } if text == "Proposta de Arquitetura"));
        assert!(matches!(&blocks[1], MarkdownBlock::Paragraph(_)));
        assert!(matches!(&blocks[2], MarkdownBlock::EmptyLine));
        assert!(matches!(&blocks[3], MarkdownBlock::BulletItem(_)));
        assert!(matches!(&blocks[4], MarkdownBlock::BulletItem(_)));
    }

    #[test]
    fn test_parse_markdown_blocks_strips_patch_markers() {
        let doc = "Antes\n<<<<<<< SEARCH\nfoo\n=======\nbar\n>>>>>>> REPLACE\nDepois";
        let blocks = parse_markdown_blocks(doc);

        // Raw search conflict block was replaced with clean replacement ("bar")
        let rendered: Vec<String> = blocks
            .into_iter()
            .filter_map(|b| match b {
                MarkdownBlock::Paragraph(spans) => Some(
                    spans
                        .into_iter()
                        .map(|s| match s {
                            InlineSpan::Text(t) => t,
                            _ => String::new(),
                        })
                        .collect::<String>(),
                ),
                _ => None,
            })
            .collect();

        assert_eq!(rendered, vec!["Antes", "bar", "Depois"]);
    }
}
