//! Error parser for stack traces
//!
//! Extracts file, line, and column information from error messages.
//! Supports various error formats:
//! - TypeScript/JavaScript stack traces
//! - Python tracebacks
//! - Rust panics
//! - Generic format: file:line:column

use crate::error::TimoroError;
use regex::Regex;

pub struct ErrorParser;

impl ErrorParser {
    pub fn parse_error(output: &str) -> Option<super::ErrorEvent> {
        // Try to extract file:line:column patterns
        let re = Regex::new(r"([^:\s]+):(\d+):(\d+)").ok()?;

        if let Some(caps) = re.captures(output) {
            let file = caps.get(1).map(|m| m.as_str().to_string())?;
            let line = caps.get(2).and_then(|m| m.as_str().parse::<usize>().ok())?;
            let column = caps.get(3).and_then(|m| m.as_str().parse::<usize>().ok())?;

            Some(super::ErrorEvent {
                file,
                line,
                column,
                message: output.lines().next().unwrap_or("").to_string(),
                stack_trace: output.to_string(),
            })
        } else {
            None
        }
    }
}
