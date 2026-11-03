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
    CodeBlock {
        lang: String,
        code: String,
        tokenized_lines: Vec<Vec<CodeToken>>,
    },
    EmptyLine,
}

#[derive(Debug, Clone, PartialEq)]
pub enum CodeToken {
    Keyword(String),
    Type(String),
    StringLiteral(String),
    Comment(String),
    Number(String),
    Plain(String),
}

pub fn tokenize_code_line(line: &str, lang: &str) -> Vec<CodeToken> {
    let lang_lower = lang.to_lowercase();
    let trimmed = line.trim_start();
    let indent_len = line.len() - trimmed.len();
    let indent = &line[..indent_len];

    let mut tokens = Vec::new();
    if !indent.is_empty() {
        tokens.push(CodeToken::Plain(indent.to_string()));
    }

    if trimmed.is_empty() {
        return tokens;
    }

    let comment_prefix = match lang_lower.as_str() {
        "python" | "py" | "bash" | "sh" | "shell" | "zsh" | "toml" | "yaml" | "yml" => Some("#"),
        "sql" => Some("--"),
        _ => Some("//"),
    };

    let chars: Vec<char> = trimmed.chars().collect();
    let mut i = 0;
    let mut current_word = String::new();

    while i < chars.len() {
        // Comment detection
        if let Some(cp) = comment_prefix {
            let cp_chars: Vec<char> = cp.chars().collect();
            if i + cp_chars.len() <= chars.len() && chars[i..i + cp_chars.len()] == cp_chars[..] {
                if !current_word.is_empty() {
                    classify_and_push_word(&mut tokens, &current_word, &lang_lower);
                    current_word.clear();
                }
                let comment_text: String = chars[i..].iter().collect();
                tokens.push(CodeToken::Comment(comment_text));
                return tokens;
            }
        }

        let c = chars[i];

        // String detection
        if c == '"' || c == '\'' || c == '`' {
            if !current_word.is_empty() {
                classify_and_push_word(&mut tokens, &current_word, &lang_lower);
                current_word.clear();
            }
            let quote = c;
            let mut string_literal = String::new();
            string_literal.push(quote);
            i += 1;
            let mut escaped = false;
            while i < chars.len() {
                let ch = chars[i];
                string_literal.push(ch);
                if escaped {
                    escaped = false;
                } else if ch == '\\' {
                    escaped = true;
                } else if ch == quote {
                    i += 1;
                    break;
                }
                i += 1;
            }
            tokens.push(CodeToken::StringLiteral(string_literal));
            continue;
        }

        // Word vs Delimiter
        if c.is_alphanumeric() || c == '_' {
            current_word.push(c);
            i += 1;
        } else {
            if !current_word.is_empty() {
                classify_and_push_word(&mut tokens, &current_word, &lang_lower);
                current_word.clear();
            }
            tokens.push(CodeToken::Plain(c.to_string()));
            i += 1;
        }
    }

    if !current_word.is_empty() {
        classify_and_push_word(&mut tokens, &current_word, &lang_lower);
    }

    tokens
}

fn classify_and_push_word(tokens: &mut Vec<CodeToken>, word: &str, lang: &str) {
    if is_keyword(word, lang) {
        tokens.push(CodeToken::Keyword(word.to_string()));
    } else if is_boolean_or_number(word) {
        tokens.push(CodeToken::Number(word.to_string()));
    } else if is_type_name(word, lang) {
        tokens.push(CodeToken::Type(word.to_string()));
    } else {
        tokens.push(CodeToken::Plain(word.to_string()));
    }
}

fn is_keyword(word: &str, lang: &str) -> bool {
    match lang {
        "rust" | "rs" => matches!(
            word,
            "pub" | "fn" | "let" | "mut" | "struct" | "enum" | "impl" | "trait" | "async"
                | "await" | "use" | "mod" | "match" | "if" | "else" | "return" | "for"
                | "in" | "while" | "loop" | "break" | "continue" | "const" | "static"
                | "self" | "super" | "crate" | "ref" | "move" | "where" | "type" | "unsafe"
        ),
        "typescript" | "ts" | "javascript" | "js" | "tsx" | "jsx" => matches!(
            word,
            "const" | "let" | "var" | "function" | "return" | "if" | "else" | "import"
                | "export" | "from" | "default" | "class" | "extends" | "implements"
                | "interface" | "type" | "async" | "await" | "new" | "this" | "try"
                | "catch" | "finally" | "throw" | "typeof" | "instanceof" | "switch" | "case"
        ),
        "python" | "py" => matches!(
            word,
            "def" | "class" | "import" | "from" | "return" | "if" | "elif" | "else"
                | "for" | "in" | "while" | "try" | "except" | "finally" | "raise"
                | "with" | "as" | "lambda" | "pass" | "yield" | "self" | "async" | "await"
        ),
        "bash" | "sh" | "shell" | "zsh" => matches!(
            word,
            "echo" | "cd" | "mkdir" | "rm" | "cp" | "mv" | "cat" | "grep" | "find"
                | "export" | "source" | "alias" | "if" | "then" | "fi" | "else" | "elif"
                | "for" | "do" | "done" | "case" | "esac" | "sudo" | "curl" | "cargo" | "git"
        ),
        "sql" => matches!(
            word.to_lowercase().as_str(),
            "select" | "from" | "where" | "insert" | "into" | "update" | "set" | "delete"
                | "join" | "left" | "right" | "inner" | "outer" | "on" | "group" | "by"
                | "order" | "having" | "limit" | "offset" | "create" | "table" | "drop"
                | "alter" | "index" | "primary" | "key" | "foreign" | "references" | "and"
                | "or" | "not" | "null" | "as"
        ),
        _ => matches!(
            word,
            "fn" | "let" | "pub" | "struct" | "class" | "def" | "function" | "const"
                | "return" | "if" | "else" | "import" | "from" | "async" | "await"
        ),
    }
}

fn is_boolean_or_number(word: &str) -> bool {
    matches!(word, "true" | "false" | "null" | "nil" | "None" | "True" | "False" | "undefined")
        || word.chars().all(|c| c.is_ascii_digit() || c == '.')
        || (word.starts_with("0x") && word[2..].chars().all(|c| c.is_ascii_hexdigit()))
}

fn is_type_name(word: &str, _lang: &str) -> bool {
    matches!(
        word,
        "String" | "str" | "u8" | "u16" | "u32" | "u64" | "usize" | "i8" | "i16" | "i32"
            | "i64" | "isize" | "f32" | "f64" | "bool" | "char" | "Option" | "Result"
            | "Some" | "None" | "Ok" | "Err" | "Vec" | "HashMap" | "HashSet" | "Arc"
            | "Rc" | "Box" | "Mutex" | "Self" | "Promise" | "Array" | "Object"
            | "Boolean" | "Number" | "int" | "float" | "dict" | "list" | "set" | "tuple"
    ) || (word.len() >= 2
        && word.chars().next().map(|c| c.is_ascii_uppercase()).unwrap_or(false)
        && word[1..].chars().any(|c| c.is_ascii_lowercase()))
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
            i += 2;
            let start = i;
            let mut closed = false;
            while i + 1 < chars.len() {
                if chars[i] == marker && chars[i + 1] == marker {
                    let bold_content: String = chars[start..i].iter().collect();
                    if !bold_content.is_empty() {
                        spans.push(InlineSpan::Bold(bold_content));
                    }
                    i += 2;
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
            i += 1;
            let start = i;
            let mut closed = false;
            while i < chars.len() {
                if chars[i] == '`' {
                    let code_content: String = chars[start..i].iter().collect();
                    spans.push(InlineSpan::Code(code_content));
                    i += 1;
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
            i += 1;
            let start = i;
            let mut closed = false;
            while i < chars.len() {
                if chars[i] == '*' {
                    let italic_content: String = chars[start..i].iter().collect();
                    if !italic_content.is_empty() {
                        spans.push(InlineSpan::Italic(italic_content));
                    }
                    i += 1;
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
            let tokenized_lines: Vec<Vec<CodeToken>> = if lang != "diff" {
                code_lines.iter().map(|l| tokenize_code_line(l, &lang)).collect()
            } else {
                Vec::new()
            };
            blocks.push(MarkdownBlock::CodeBlock {
                lang,
                code: code_lines.join("\n"),
                tokenized_lines,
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

        // 3. Heading: #, ##, ###, ####, etc.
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
                        class: "px-1.5 py-0.5 mx-0.5 rounded-md bg-neutral-800/90 text-[12px] font-mono text-cyan-300 border border-neutral-700/60 select-text font-medium",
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
fn HighlightedCodeView(tokenized_lines: Vec<Vec<CodeToken>>) -> Element {
    rsx! {
        code { class: "block font-mono text-xs leading-relaxed select-text",
            for (line_idx, tokens) in tokenized_lines.into_iter().enumerate() {
                div { key: "cl_{line_idx}", class: "table-row hover:bg-white/[0.02]",
                    span { class: "table-cell select-none pr-4 text-right text-neutral-600 text-[11px] w-8 font-mono",
                        "{line_idx + 1}"
                    }
                    span { class: "table-cell whitespace-pre font-mono",
                        for (tok_idx, token) in tokens.into_iter().enumerate() {
                            match token {
                                CodeToken::Keyword(s) => rsx! {
                                    span { key: "t_{tok_idx}", class: "text-cyan-400 font-semibold", "{s}" }
                                },
                                CodeToken::Type(s) => rsx! {
                                    span { key: "t_{tok_idx}", class: "text-sky-300 font-medium", "{s}" }
                                },
                                CodeToken::StringLiteral(s) => rsx! {
                                    span { key: "t_{tok_idx}", class: "text-emerald-300", "{s}" }
                                },
                                CodeToken::Comment(s) => rsx! {
                                    span { key: "t_{tok_idx}", class: "text-neutral-500 italic", "{s}" }
                                },
                                CodeToken::Number(s) => rsx! {
                                    span { key: "t_{tok_idx}", class: "text-amber-300", "{s}" }
                                },
                                CodeToken::Plain(s) => rsx! {
                                    span { key: "t_{tok_idx}", class: "text-neutral-200", "{s}" }
                                },
                            }
                        }
                    }
                }
            }
        }
    }
}

#[component]
pub fn MarkdownView(
    #[props(default)] blocks: Option<Vec<MarkdownBlock>>,
    #[props(default)] content: Option<String>,
) -> Element {
    let rendered_blocks = if let Some(b) = blocks {
        b
    } else if let Some(ref c) = content {
        parse_markdown_blocks(c)
    } else {
        Vec::new()
    };

    rsx! {
        div { class: "flex flex-col space-y-1 font-sans text-xs sm:text-sm text-neutral-200 leading-relaxed select-text",
            for (idx, block) in rendered_blocks.into_iter().enumerate() {
                match block {
                    MarkdownBlock::Heading { level, text } => match level {
                        1 => rsx! {
                            h2 {
                                key: "h_{idx}",
                                class: "text-base font-bold text-cyan-400 mt-4 mb-2 tracking-tight font-sans border-b border-neutral-800/80 pb-1",
                                "{text}"
                            }
                        },
                        2 => rsx! {
                            h3 {
                                key: "h_{idx}",
                                class: "text-sm font-semibold text-cyan-400 mt-3 mb-1.5 tracking-tight font-sans",
                                "{text}"
                            }
                        },
                        3 => rsx! {
                            h4 {
                                key: "h_{idx}",
                                class: "text-[13px] font-medium text-cyan-300 mt-2.5 mb-1 tracking-tight font-sans",
                                "{text}"
                            }
                        },
                        _ => rsx! {
                            h5 {
                                key: "h_{idx}",
                                class: "text-xs font-medium text-cyan-200/90 mt-2 mb-0.5 tracking-tight font-sans",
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
                            span { class: "text-cyan-400/80 select-none text-xs mt-0.5", "•" }
                            div { class: "flex-1",
                                InlineSpansView { spans }
                            }
                        }
                    },
                    MarkdownBlock::NumberedItem { number, spans } => rsx! {
                        div { key: "n_{idx}", class: "flex items-start gap-2 my-0.5 pl-1 leading-relaxed",
                            span { class: "text-cyan-400/90 font-mono text-xs select-none min-w-[18px]", "{number}." }
                            div { class: "flex-1",
                                InlineSpansView { spans }
                            }
                        }
                    },
                    MarkdownBlock::CodeBlock { lang, code, tokenized_lines } => rsx! {
                        div {
                            key: "c_{idx}",
                            class: "my-3 rounded-xl bg-neutral-950 border border-neutral-800/90 overflow-hidden select-text shadow-md",
                            if !lang.is_empty() {
                                div { class: "px-3.5 py-1.5 bg-neutral-900/90 border-b border-neutral-800/70 flex items-center justify-between text-[11px] font-mono text-cyan-400 uppercase tracking-wider select-none font-semibold",
                                    div { class: "flex items-center gap-1.5",
                                        span { class: "w-2 h-2 rounded-full bg-cyan-400/80" }
                                        span { "{lang}" }
                                    }
                                }
                            }
                            pre { class: "p-3.5 overflow-x-auto text-xs font-mono leading-relaxed scrollbar-thin",
                                if lang == "diff" {
                                    for (l_idx, line) in code.lines().enumerate() {
                                        if line.starts_with('+') {
                                            div { key: "dl_{l_idx}", class: "text-emerald-400 bg-emerald-500/10 px-1 -mx-1 rounded-sm", "{line}" }
                                        } else if line.starts_with('-') {
                                            div { key: "dl_{l_idx}", class: "text-rose-400 bg-rose-500/10 px-1 -mx-1 rounded-sm", "{line}" }
                                        } else if line.starts_with("@@") {
                                            div { key: "dl_{l_idx}", class: "text-cyan-400 font-semibold my-0.5", "{line}" }
                                        } else {
                                            div { key: "dl_{l_idx}", class: "text-neutral-400", "{line}" }
                                        }
                                    }
                                } else {
                                    HighlightedCodeView { tokenized_lines: tokenized_lines.clone() }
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
    fn test_tokenize_code_line_syntax_highlighting() {
        let line = "    pub async fn authenticate(name: &str) -> Result<User> { // check auth";
        let tokens = tokenize_code_line(line, "rust");

        assert!(tokens.iter().any(|t| matches!(t, CodeToken::Keyword(k) if k == "pub")));
        assert!(tokens.iter().any(|t| matches!(t, CodeToken::Keyword(k) if k == "async")));
        assert!(tokens.iter().any(|t| matches!(t, CodeToken::Keyword(k) if k == "fn")));
        assert!(tokens.iter().any(|t| matches!(t, CodeToken::Type(ty) if ty == "Result")));
        assert!(tokens.iter().any(|t| matches!(t, CodeToken::Type(ty) if ty == "User")));
        assert!(tokens.iter().any(|t| matches!(t, CodeToken::Comment(c) if c.contains("check auth"))));
    }

    #[test]
    fn test_parse_markdown_blocks_strips_patch_markers() {
        let doc = "Antes\n<<<<<<< SEARCH\nfoo\n=======\nbar\n>>>>>>> REPLACE\nDepois";
        let blocks = parse_markdown_blocks(doc);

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
