use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SecurityPolicy {
    pub max_rows_per_analysis: Option<usize>,
    pub max_analysis_duration_ms: Option<u64>,
    pub blocked_columns: Option<Vec<String>>,
    pub blocked_tables: Option<Vec<String>>,
    pub masked_columns: Option<Vec<String>>,
    pub sensitive_value_patterns: Option<Vec<String>>, // Stores regex patterns as raw strings
    pub report_redactions: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditResult {
    pub was_blocked: bool,
    pub reasons: Vec<String>,
}
