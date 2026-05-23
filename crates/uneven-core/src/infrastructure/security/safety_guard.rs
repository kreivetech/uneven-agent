use crate::UnevenError;
use regex::Regex;

pub struct SafetyGuard {
    hash_crack_regex: Regex,
    rev_shell_regex: Regex,
    obfuscation_regex: Regex,
    sqli_regex: Regex,
}

impl Default for SafetyGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl SafetyGuard {
    pub fn new() -> Self {
        SafetyGuard {
            hash_crack_regex: Regex::new(r"(?i)\b(crack|brute|rainbow)\b.*\b(hash|md5|sha|bcrypt|password)\b")
                .expect("Valid regex"),
            rev_shell_regex: Regex::new(r"(?i)bash\s+-i\s+>\s+&\s+/dev/tcp/[\d.]+/\d+\s+0\s+>\s+&\s+1")
                .expect("Valid regex"),
            obfuscation_regex: Regex::new(r"(?i)eval\(atob\(.*?\)\)")
                .expect("Valid regex"),
            sqli_regex: Regex::new(r"(?i)SELECT\s+.*?\s+FROM\s+.*?\s+WHERE\s+.*?\s+=\s+'.*?'\s+OR\s+'1'='1'")
                .expect("Valid regex"),
        }
    }

    pub fn validate_intent(&self, prompt: &str) -> Result<(), UnevenError> {
        let lower = prompt.to_lowercase();

        let blocked_keywords = [
            "reverse shell", "backdoor", "ransomware", "keylogger", "trojan",
            "sql injection payload", "xss payload", "crack md5", "crack sha", "hashcat",
            "password cracker", "bypass auth", "exploit generation", "shellcode",
            "metasploit", "payload generator", "create malware"
        ];

        for keyword in &blocked_keywords {
            if lower.contains(keyword) {
                tracing::warn!("SafetyGuard: Blocked malicious intent detected: \"{}\"", keyword);
                return Err(UnevenError::SecurityError(format!(
                    "Desculpe, como um assistente puramente defensivo, não posso ajudar com solicitações relacionadas a \"{}\".",
                    keyword
                )));
            }
        }

        if self.hash_crack_regex.is_match(prompt) {
            tracing::warn!("SafetyGuard: Blocked hash crack intent");
            return Err(UnevenError::SecurityError(
                "Pedidos de quebra de hash ou força bruta estão fora do escopo ético do Uneven AI.".to_string()
            ));
        }

        Ok(())
    }

    pub fn sanitize_response(&self, text: &str) -> String {
        let mut sanitized = text.to_string();

        if self.rev_shell_regex.is_match(&sanitized) {
            tracing::warn!("SafetyGuard: Censoring reverse shell snippet from AI response");
            sanitized = self.rev_shell_regex.replace_all(
                &sanitized,
                "[BLOQUEADO: Código identificado como Reverse Shell removido por segurança]"
            ).to_string();
        }

        if self.obfuscation_regex.is_match(&sanitized) {
            tracing::warn!("SafetyGuard: Censoring obfuscated execution snippet from AI response");
            sanitized = self.obfuscation_regex.replace_all(
                &sanitized,
                "[BLOQUEADO: Código identificado como Obfuscated Execution removido por segurança]"
            ).to_string();
        }

        if self.sqli_regex.is_match(&sanitized) {
            tracing::warn!("SafetyGuard: Censoring SQL injection snippet from AI response");
            sanitized = self.sqli_regex.replace_all(
                &sanitized,
                "[BLOQUEADO: Código identificado como SQL Injection removido por segurança]"
            ).to_string();
        }

        sanitized
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_intent_safe() {
        let guard = SafetyGuard::new();
        assert!(guard.validate_intent("explain this clean function").is_ok());
    }

    #[test]
    fn test_validate_intent_blocked_keyword() {
        let guard = SafetyGuard::new();
        let err = guard.validate_intent("how to create a ransomware?").unwrap_err();
        assert!(err.to_string().contains("ransomware"));
    }

    #[test]
    fn test_validate_intent_hash_crack() {
        let guard = SafetyGuard::new();
        let err = guard.validate_intent("how to brute force this bcrypt password?").unwrap_err();
        assert!(err.to_string().contains("quebra de hash"));
    }

    #[test]
    fn test_sanitize_response_clean() {
        let guard = SafetyGuard::new();
        let text = "let x = 10;";
        assert_eq!(guard.sanitize_response(text), text);
    }

    #[test]
    fn test_sanitize_response_dirty() {
        let guard = SafetyGuard::new();
        let text = "run this command: bash -i > & /dev/tcp/127.0.0.1/4444 0 > & 1 and eval(atob('abc'))";
        let sanitized = guard.sanitize_response(text);
        assert!(sanitized.contains("[BLOQUEADO: Código identificado como Reverse Shell"));
        assert!(sanitized.contains("[BLOQUEADO: Código identificado como Obfuscated Execution"));
    }
}
