use crate::UnevenError;
use crate::infrastructure::watcher::ErrorEvent;
use crate::infrastructure::agent::{FixSuggestion, strategies, fix};
use crate::infrastructure::reporting::MarkdownLogger;
use crate::infrastructure::llm;
use serde_json::Value;
use std::path::Path;

pub struct AgentOrchestrator {
    logger: MarkdownLogger,
}

impl AgentOrchestrator {
    pub fn new(log_path: &str) -> Self {
        Self {
            logger: MarkdownLogger::new(log_path),
        }
    }

    pub async fn run_fix_for_error(
        &self,
        error: &ErrorEvent,
        auto_fix: bool,
        confirm_before_fix: bool,
    ) -> Result<Option<FixSuggestion>, UnevenError> {
        self.logger.info(&format!("Analyzing error in {}:{}", error.file, error.line));

        // 1. Try Heuristics (Common Fixes)
        let mut suggestion = strategies::find_heuristic_fix(error);

        // 2. LLM Fallback if heuristics failed or low confidence
        if suggestion.is_none() || suggestion.as_ref().unwrap().confidence < 0.6 {
            self.logger.info("Heuristics insufficient. Calling IA for deep analysis...");
            if let Ok(llm_suggestion) = self.suggest_llm_fix(error).await {
                suggestion = Some(llm_suggestion);
            }
        }

        let suggestion = match suggestion {
            Some(s) => s,
            None => {
                self.logger.warn("No fix suggestion could be generated.");
                return Ok(None);
            }
        };

        let pct = (suggestion.confidence * 100.0) as u32;
        self.logger.info(&format!("Fix Suggestion ({}%): {}", pct, suggestion.explanation));

        if suggestion.confidence < 0.5 {
            self.logger.warn(&format!("Confidence too low ({}%) — skipping auto-fix.", pct));
            return Ok(Some(suggestion));
        }

        // 3. Execution Decision
        if auto_fix && !confirm_before_fix {
            self.logger.info("Auto-fix enabled. Applying immediately...");
            self.apply_fix_directly(&suggestion).await?;
        } else {
            self.logger.info("Auto-fix requires confirmation. Posting pending diff...");
            // In a real scenario, this would notify the UI/CLI
        }

        Ok(Some(suggestion))
    }

    async fn suggest_llm_fix(&self, error: &ErrorEvent) -> Result<FixSuggestion, UnevenError> {
        let content = std::fs::read_to_string(&error.file)
            .map_err(|e| UnevenError::IoError(e))?;

        let lines: Vec<&str> = content.lines().collect();
        let start = error.line.saturating_sub(40);
        let end = std::cmp::min(lines.len(), error.line + 40);
        let context_window = lines[start..end].join("\n");

        let prompt = format!(
            r#"You are an expert software engineer. Fix the following error.

### ERROR:
Message : {}
File    : {}:{}

### CONTEXT:
```
{}
```

### INSTRUCTIONS:
Respond in this exact format (no extra text):
EXPLANATION: <one sentence explaining the fix>
FIX: <specific change required>
AFTER_CODE: <the corrected version of the code block>
CONFIDENCE: <number between 0.0 and 1.0>"#,
            error.message, error.file, error.line, context_window
        );

        let response = llm::infer(&prompt).await?;
        let text = response.content.trim();

        // Basic field extraction (matching TS extractField logic)
        let explanation = self.extract_field(text, "EXPLANATION").unwrap_or_default();
        let suggested_fix = self.extract_field(text, "FIX").unwrap_or_default();
        let after_code = self.extract_field(text, "AFTER_CODE").unwrap_or_default();
        let confidence = self.extract_field(text, "CONFIDENCE")
            .and_then(|s| s.parse::<f32>().ok())
            .unwrap_or(0.8);

        Ok(FixSuggestion {
            file: error.file.clone(),
            line: error.line,
            before: context_window, // Simplified before code
            after: after_code,
            confidence,
            explanation,
            suggested_fix,
        })
    }

    async fn apply_fix_directly(&self, suggestion: &FixSuggestion) -> Result<(), UnevenError> {
        // Integrity check: match the TS logic of not overwriting if changed
        // In this native version, we use the infrastructure::agent::fix::apply_patch
        fix::apply_patch(&suggestion.file, &suggestion.before, &suggestion.after).await?;
        
        self.logger.fix_applied(
            &suggestion.file, 
            &suggestion.before, 
            &suggestion.after, 
            &suggestion.explanation
        );
        
        Ok(())
    }

    fn extract_field(&self, text: &str, field: &str) -> Option<String> {
        let marker = format!("{}:", field);
        if let Some(start) = text.find(&marker) {
            let start = start + marker.len();
            let sub = &text[start..];
            let next_marker_pos = ["EXPLANATION:", "FIX:", "AFTER_CODE:", "CONFIDENCE:"]
                .iter()
                .filter_map(|&m| sub.find(m))
                .min();
            
            let val = match next_marker_pos {
                Some(pos) => &sub[..pos],
                None => sub,
            };
            return Some(val.trim().to_string());
        }
        None
    }
}
