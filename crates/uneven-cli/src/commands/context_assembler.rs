use anyhow::{anyhow, Result};
use std::fs;
use std::path::Path;
use uneven_core::infrastructure::knowledge::scanner::ProjectScanner;
use uneven_core::infrastructure::llm::{
    InferParams, infer_with_params, embed,
};
use uneven_core::infrastructure::retrieval::{
    semantic_search, assemble_context,
};
use uneven_core::UnevenConfig;

pub struct ContextAssembler;

impl ContextAssembler {
    pub async fn assemble(
        question: &str,
        config: &UnevenConfig,
        brain: &uneven_core::domain::config::BrainConfig,
        root: &Path,
        relevant_paths_override: Option<Vec<String>>,
        history: &[crate::commands::interactive::BrainTurn],
    ) -> Result<String> {
        let mut relevant_paths = relevant_paths_override.unwrap_or_default();

        if relevant_paths.is_empty() {
            let dirs = config.knowledge.as_ref()
                .and_then(|k| k.dirs.clone())
                .unwrap_or_else(|| vec![".".to_string()]);

            let scanner = ProjectScanner::new(root);
            let mut files = scanner.scan(dirs.clone()).unwrap_or_default();

            if let Some(extra_files) = config.knowledge.as_ref().and_then(|k| k.files.clone()) {
                for f in extra_files {
                    let normalized_f = f.replace('\\', "/");
                    let abs_path = root.join(&normalized_f);
                    if abs_path.exists() && abs_path.is_file() {
                        files.push(normalized_f);
                    }
                }
                files.sort();
                files.dedup();
            }

            let files_map = files.join("\n");
            let provider = &brain.provider;

            // Try routing only if provider is not "local" (cloud routing is fast)
            if provider != "local" && !files_map.is_empty() {
                if let Ok(paths) = Self::detect_relevant_paths(&files_map, question, brain, history).await {
                    relevant_paths = paths;
                }
            }
        }

        let mut context = String::new();

        if !relevant_paths.is_empty() {
            context.push_str("## RELEVANT CONTEXT (KNOWLEDGE MAP)\n\n");
            for rel_path_str in relevant_paths {
                let abs_path = root.join(&rel_path_str);
                if abs_path.exists() && abs_path.is_file() {
                    if let Ok(mut content) = fs::read_to_string(&abs_path) {
                        if content.len() > 8000 {
                            content = format!("{}\n// ... (truncated)", &content[..8000]);
                        }
                        context.push_str(&format!("**File: {}**\n```\n{}\n```\n\n", rel_path_str, content));
                    }
                }
            }
        } else {
            // Fallback to vector search
            match Self::fallback_to_vector_search(question).await {
                Ok(ctx) => context.push_str(&ctx),
                Err(_) => context.push_str("(No relevant context found)\n\n"),
            }
        }

        Ok(context)
    }

    async fn detect_relevant_paths(
        files_map: &str,
        question: &str,
        brain: &uneven_core::domain::config::BrainConfig,
        history: &[crate::commands::interactive::BrainTurn],
    ) -> Result<Vec<String>> {
        let router_system = "You are a context router for a coding assistant. Your only job is to identify which files (MAX 5) are relevant to the user's question and return them as a JSON array. Output ONLY the JSON array — no explanation, no markdown, no extra text.";
        
        let mut history_str = String::new();
        if !history.is_empty() {
            history_str.push_str("CONVERSATION HISTORY:\n");
            for turn in history {
                let role_name = if turn.role == "user" { "User" } else { "Assistant" };
                history_str.push_str(&format!("{}: {}\n", role_name, turn.content));
            }
            history_str.push('\n');
        }

        let router_user = format!(
            "{}PROJECT FILES:\n{}\n\nQUESTION: {}\n\nAnswer with ONLY a JSON array of relative paths. If no files are relevant, return [].\nExample: [\"src/controllers/user.js\", \"src/models/user.ts\"]",
            history_str, files_map, question
        );

        let params = InferParams {
            model: brain.model.clone(),
            threads: 4,
            max_tokens: 128,
            temperature: 0.0,
            repeat_penalty: 1.1,
            max_context: 4096,
            grammar: None,
            provider: Some(brain.provider.clone()),
            system: Some(router_system.to_string()),
            history: None,
        };

        let res = infer_with_params(&router_user, &params).await?;
        let text = res.content.trim();

        // Try parsing JSON array: [...]
        if let Some(start_idx) = text.find('[') {
            if let Some(end_idx) = text.rfind(']') {
                let json_str = &text[start_idx..=end_idx];
                if let Ok(parsed) = serde_json::from_str::<Vec<String>>(json_str) {
                    return Ok(parsed.into_iter().take(5).collect());
                }
            }
        }

        // Line by line fallback
        let mut paths = Vec::new();
        for line in text.lines() {
            let clean = line.trim()
                .trim_matches(|c| c == '"' || c == '\'' || c == ',' || c == ';' || c == '[' || c == ']')
                .to_string();
            if (clean.contains('/') || clean.contains('.')) && !clean.contains(' ') {
                paths.push(clean);
            }
        }
        Ok(paths.into_iter().take(5).collect())
    }

    async fn fallback_to_vector_search(question: &str) -> Result<String> {
        let query_emb = embed(question).await
            .map_err(|e| anyhow!("Failed to generate embedding: {}", e))?;

        let results = semantic_search(query_emb, 3).await
            .map_err(|e| anyhow!("Failed vector search: {}", e))?;

        Ok(assemble_context(&results))
    }
}
