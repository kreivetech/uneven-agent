use std::fs;
use std::path::Path;
use serde::{Serialize, Deserialize};
use chrono::Local;

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct CallStat {
    pub timestamp: String,
    pub model: String,
    pub prompt_tokens: usize,
    pub completion_tokens: usize,
    pub cost: f64,
    pub saved: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionStats {
    pub total_cost: f64,
    pub total_saved: f64,
    pub monthly_limit: usize,
    pub history: Vec<CallStat>,
}

impl Default for SessionStats {
    fn default() -> Self {
        Self {
            total_cost: 0.0,
            total_saved: 0.0,
            monthly_limit: 1_000_000,
            history: Vec::new(),
        }
    }
}

pub fn get_model_rates(model_id: &str) -> (f64, f64) {
    let m = model_id.to_lowercase();
    if m.contains("deepseek-v4-flash") {
        (0.14 / 1_000_000.0, 0.28 / 1_000_000.0)
    } else if m.contains("gpt-5.4-mini") {
        (0.75 / 1_000_000.0, 4.50 / 1_000_000.0)
    } else if m.contains("claude-haiku-4-5") {
        (1.00 / 1_000_000.0, 5.00 / 1_000_000.0)
    } else if m.contains("gemini-3.5-flash") {
        (1.50 / 1_000_000.0, 9.00 / 1_000_000.0)
    } else if m.contains("mistral-large-latest") {
        (2.00 / 1_000_000.0, 6.00 / 1_000_000.0)
    } else if m.contains("llama-3.3-70b-versatile") {
        (0.59 / 1_000_000.0, 0.79 / 1_000_000.0)
    } else {
        // Modelos locais (llama3.2, deepseek-r1-1.5b-q8, etc.) possuem custo de API nulo
        (0.0, 0.0)
    }
}

pub fn get_comparison_rates() -> (f64, f64) {
    // Tarifas do GPT-5.5 (Flagship) usada para comparação de economia
    (15.00 / 1_000_000.0, 75.00 / 1_000_000.0)
}

pub fn load_stats(project_root: &Path) -> SessionStats {
    let stats_path = project_root.join(".uneven").join("stats.json");
    if stats_path.exists() {
        if let Ok(content) = fs::read_to_string(&stats_path) {
            if let Ok(stats) = serde_json::from_str::<SessionStats>(&content) {
                return stats;
            }
        }
    }
    SessionStats::default()
}

pub fn save_stats(project_root: &Path, stats: &SessionStats) -> Result<(), std::io::Error> {
    let uneven_dir = project_root.join(".uneven");
    fs::create_dir_all(&uneven_dir)?;
    let stats_path = uneven_dir.join("stats.json");
    let content = serde_json::to_string_pretty(stats)?;
    fs::write(stats_path, content)?;
    Ok(())
}

pub fn register_call(
    project_root: &Path,
    model: &str,
    prompt_tokens: usize,
    completion_tokens: usize,
) -> (f64, f64) {
    let (in_rate, out_rate) = get_model_rates(model);
    let (comp_in, comp_out) = get_comparison_rates();

    let cost = (prompt_tokens as f64 * in_rate) + (completion_tokens as f64 * out_rate);
    let comp_cost = (prompt_tokens as f64 * comp_in) + (completion_tokens as f64 * comp_out);
    let saved = comp_cost - cost;

    let mut stats = load_stats(project_root);
    
    let new_stat = CallStat {
        timestamp: Local::now().to_rfc3339(),
        model: model.to_string(),
        prompt_tokens,
        completion_tokens,
        cost,
        saved: if saved > 0.0 { saved } else { 0.0 },
    };

    stats.total_cost += new_stat.cost;
    stats.total_saved += new_stat.saved;
    stats.history.push(new_stat);

    // Salva o histórico com segurança
    let _ = save_stats(project_root, &stats);

    (cost, saved)
}

pub fn calculate_cost_and_saved(model: &str, prompt_tokens: usize, completion_tokens: usize) -> (f64, f64) {
    let (in_rate, out_rate) = get_model_rates(model);
    let (comp_in, comp_out) = get_comparison_rates();
    let cost = (prompt_tokens as f64 * in_rate) + (completion_tokens as f64 * out_rate);
    let comp_cost = (prompt_tokens as f64 * comp_in) + (completion_tokens as f64 * comp_out);
    let saved = comp_cost - cost;
    (cost, if saved > 0.0 { saved } else { 0.0 })
}
