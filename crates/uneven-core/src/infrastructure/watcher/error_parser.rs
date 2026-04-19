//! Error parser for stack traces
//!
//! Extracts file, line, and column information from error messages.
//! Supports various error formats:
//! - TypeScript/JavaScript stack traces
//! - Python tracebacks
//! - Rust panics
//! - Generic format: file:line:column

use once_cell::sync::Lazy;
use regex::Regex;

/// Matches `<file-path>:<line>:<column>` patterns.
///
/// The file segment must start with a word character or `.`/`/` to avoid
/// matching bare hostnames and URLs (e.g. `http://host:80:443`).
static ERROR_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"([\w./][^:\s]*):(\d+):(\d+)").expect("error_parser: invalid regex")
});

pub struct ErrorParser;

impl ErrorParser {
    pub fn parse_error(output: &str) -> Option<super::ErrorEvent> {
        let caps = ERROR_RE.captures(output)?;

        let file   = caps.get(1).map(|m| m.as_str().to_string())?;
        let line   = caps.get(2).and_then(|m| m.as_str().parse::<usize>().ok())?;
        let column = caps.get(3).and_then(|m| m.as_str().parse::<usize>().ok())?;

        // Use the line that contains the match, not unconditionally the first line.
        let match_start = caps.get(0).unwrap().start();
        let line_start  = output[..match_start].rfind('\n').map_or(0, |i| i + 1);
        let message     = output[line_start..].lines().next().unwrap_or("").to_string();

        Some(super::ErrorEvent {
            file,
            line,
            column,
            message,
            stack_trace: output.to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── happy-path formats ─────────────────────────────────────────────────

    #[test]
    fn parses_typescript_error() {
        let out = "src/app.ts:42:5 - error TS2339: Property 'foo' does not exist";
        let ev  = ErrorParser::parse_error(out).expect("should parse");
        assert_eq!(ev.file,   "src/app.ts");
        assert_eq!(ev.line,   42);
        assert_eq!(ev.column, 5);
        assert!(ev.message.contains("src/app.ts"));
    }

    #[test]
    fn parses_absolute_path() {
        let out = "/home/user/project/src/main.rs:15:3: error[E0382]: use of moved value";
        let ev  = ErrorParser::parse_error(out).expect("should parse");
        assert_eq!(ev.file,   "/home/user/project/src/main.rs");
        assert_eq!(ev.line,   15);
        assert_eq!(ev.column, 3);
    }

    #[test]
    fn parses_relative_dotslash_path() {
        let out = "./lib/util.ts:100:12: SyntaxError";
        let ev  = ErrorParser::parse_error(out).expect("should parse");
        assert_eq!(ev.file,   "./lib/util.ts");
        assert_eq!(ev.line,   100);
        assert_eq!(ev.column, 12);
    }

    #[test]
    fn parses_nested_path() {
        let out = "crates/core/src/lib.rs:7:1 warning: unused import";
        let ev  = ErrorParser::parse_error(out).expect("should parse");
        assert_eq!(ev.file,   "crates/core/src/lib.rs");
        assert_eq!(ev.line,   7);
        assert_eq!(ev.column, 1);
    }

    #[test]
    fn message_is_line_containing_match() {
        let out = "src/foo.ts:1:1: first line\nsrc/bar.ts:2:2: second line";
        let ev  = ErrorParser::parse_error(out).expect("should parse");
        assert_eq!(ev.message, "src/foo.ts:1:1: first line");
    }

    #[test]
    fn message_uses_matching_line_not_first_line() {
        let out = "thread 'main' panicked at 'index out of bounds'\nsrc/main.rs:42:5: note: ...";
        let ev  = ErrorParser::parse_error(out).expect("should parse");
        assert_eq!(ev.message, "src/main.rs:42:5: note: ...");
        assert_eq!(ev.file,    "src/main.rs");
        assert_eq!(ev.line,    42);
        assert_eq!(ev.column,  5);
    }

    #[test]
    fn stack_trace_is_full_output() {
        let out = "src/foo.ts:1:1: err\nstack line 2";
        let ev  = ErrorParser::parse_error(out).expect("should parse");
        assert_eq!(ev.stack_trace, out);
    }

    // ── no-match cases ─────────────────────────────────────────────────────

    #[test]
    fn returns_none_for_empty_string() {
        assert!(ErrorParser::parse_error("").is_none());
    }

    #[test]
    fn returns_none_when_no_pattern() {
        assert!(ErrorParser::parse_error("no errors here at all").is_none());
    }

    #[test]
    fn returns_none_for_missing_column() {
        // only one colon-number pair — not enough for file:line:col
        assert!(ErrorParser::parse_error("file.ts:42").is_none());
    }

    #[test]
    fn returns_none_for_plain_url() {
        // URL has no digit:digit after the host
        assert!(ErrorParser::parse_error("https://example.com/api/v1").is_none());
    }
}
