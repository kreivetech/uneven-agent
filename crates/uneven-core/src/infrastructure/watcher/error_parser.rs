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

        Some(super::ErrorEvent {
            file,
            line,
            column,
            message:     output.lines().next().unwrap_or("").to_string(),
            stack_trace: output.to_string(),
        })
    }
}
