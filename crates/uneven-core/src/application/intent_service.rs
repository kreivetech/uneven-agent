use super::think_service::run_single_turn;
use crate::UnevenConfig;

/// Classified user intent for routing between single-turn Q&A and multi-turn build/thought loops.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UserIntent {
    /// Questions, explanations, codebase discovery, architecture advice, greetings.
    Ask,
    /// Code mutations, file creations, refactorings, bug fixes, patch generation.
    Think,
}

/// Fast-path deterministic detection of user intent without calling LLM (0 tokens, 0ms latency).
pub fn fast_detect_intent(input: &str) -> Option<UserIntent> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Some(UserIntent::Ask);
    }

    let lower = trimmed.to_lowercase();

    // Explicit command prefixes
    if lower.starts_with("/ask")
        || lower.starts_with("ask:")
        || lower.starts_with("ask ")
        || lower.starts_with("explain:")
        || lower.starts_with("explain ")
        || lower.starts_with("docs:")
        || lower.starts_with("docs ")
    {
        return Some(UserIntent::Ask);
    }

    if lower.starts_with("/think")
        || lower.starts_with("think:")
        || lower.starts_with("think ")
        || lower.starts_with("plan:")
        || lower.starts_with("plan ")
        || lower.starts_with("build:")
        || lower.starts_with("build ")
    {
        return Some(UserIntent::Think);
    }

    // Portuguese question / exploratory starters
    let ask_starters = [
        "como ", "onde ", "o que ", "oque ", "por que ", "porque ", "qual ", "quais ",
        "quem ", "quando ", "quanto ", "explique ", "me explique ", "diga ", "me diga ",
        "liste ", "resuma ", "mostre ", "analise ", "tem como ", "é possível ", "será que ",
        "pode explicar ", "o que significa ", "qual a diferença ", "olá", "ola", "bom dia",
        "boa tarde", "boa noite", "ajuda", "help",
        // English question / exploratory starters
        "what ", "how ", "why ", "where ", "who ", "when ", "which ", "explain ",
        "tell me ", "list ", "summarize ", "show me ", "is it ", "can you explain ",
        "what is ", "what does ", "difference between ", "hello", "hi", "hey"
    ];

    for starter in &ask_starters {
        if lower.starts_with(starter) {
            return Some(UserIntent::Ask);
        }
    }

    // Direct code mutation / action starters
    let think_starters = [
        "crie ", "cria ", "adicione ", "adiciona ", "refatore ", "refatora ",
        "modifique ", "modifica ", "corrija ", "conserta ", "implemente ", "implementa ",
        "escreva ", "delete ", "remova ", "atualize ", "gere ", "faça ", "mude ",
        "ajuste ", "troque ", "substitua ", "aplique ",
        // English action starters
        "create ", "add ", "refactor ", "modify ", "fix ", "implement ",
        "write ", "delete ", "remove ", "update ", "generate ", "change ",
        "adjust ", "replace ", "patch ", "apply "
    ];

    for starter in &think_starters {
        if lower.starts_with(starter) {
            return Some(UserIntent::Think);
        }
    }

    None
}

/// Classifies user intent: uses fast heuristic check first; falls back to a lightweight LLM micro-call (~20 tokens) if ambiguous.
pub async fn classify_user_intent(input: &str, config: &UnevenConfig) -> UserIntent {
    if let Some(intent) = fast_detect_intent(input) {
        return intent;
    }

    // Micro LLM classification for ambiguous natural language
    let brain = config.get_brain_for_command("chat");
    let threads = brain.local.as_ref().and_then(|l| l.threads).unwrap_or(4);
    let max_context = if brain.provider == "local" { 4096 } else { 1000000 };

    let classifier_system = "You are an intent classification engine. Classify the user input as either ASK (if the user is asking a question, seeking explanations, greeting, or exploring concepts without requesting code changes) or THINK (if the user wants code created, modified, refactored, fixed, or patched). Respond with ONLY one word: ASK or THINK.";

    let mut micro_brain = brain.clone();
    micro_brain.max_tokens = 10;
    micro_brain.temperature = 0.0;

    let prompt = format!("User input: \"{}\"\nIntent (ASK or THINK):", input.trim());

    if let Ok(resp) = run_single_turn(&prompt, classifier_system, &micro_brain, threads, max_context).await {
        let upper = resp.trim().to_uppercase();
        if upper.contains("THINK") {
            return UserIntent::Think;
        }
    }

    // Default fallback is Ask (safe, non-destructive, token-saving)
    UserIntent::Ask
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fast_detect_ask() {
        assert_eq!(fast_detect_intent("Como funciona o sistema de Pods?"), Some(UserIntent::Ask));
        assert_eq!(fast_detect_intent("onde fica o enum PodStatus?"), Some(UserIntent::Ask));
        assert_eq!(fast_detect_intent("qual a diferença entre ask e think?"), Some(UserIntent::Ask));
        assert_eq!(fast_detect_intent("What is the purpose of command_guard?"), Some(UserIntent::Ask));
        assert_eq!(fast_detect_intent("/ask How to run tests?"), Some(UserIntent::Ask));
        assert_eq!(fast_detect_intent("Olá, tudo bem?"), Some(UserIntent::Ask));
    }

    #[test]
    fn test_fast_detect_think() {
        assert_eq!(fast_detect_intent("refatore a função submit_prompt"), Some(UserIntent::Think));
        assert_eq!(fast_detect_intent("crie um novo pod de teste"), Some(UserIntent::Think));
        assert_eq!(fast_detect_intent("adicione um campo status no Pod"), Some(UserIntent::Think));
        assert_eq!(fast_detect_intent("fix bug in translation fallback"), Some(UserIntent::Think));
        assert_eq!(fast_detect_intent("/think migrate sqlite schema"), Some(UserIntent::Think));
    }

    #[test]
    fn test_fast_detect_ambiguous() {
        // Natural language without explicit starter verb falls back to micro LLM
        assert_eq!(fast_detect_intent("Talvez poderiamos ver se isso afeta a performance"), None);
    }
}
