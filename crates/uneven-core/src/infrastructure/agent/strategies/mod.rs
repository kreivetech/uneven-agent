pub mod typescript;
pub mod detector;

use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::FixSuggestion;

pub fn find_heuristic_fix(error: &ErrorEvent) -> Option<FixSuggestion> {
    // Priority 1: TypeScript
    if let Some(suggestion) = typescript::suggest(error) {
        return Some(suggestion);
    }

    // Add more strategies here (Rust, Go, Python, etc.)

    None
}
