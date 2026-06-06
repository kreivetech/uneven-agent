use anyhow::Result;
use chrono::{DateTime, Local, Duration, Datelike};
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::llm::pricing::load_stats;
use crate::ui;

pub async fn run() -> Result<()> {
    let root = loader::find_project_root(None);
    let stats = load_stats(&root);

    let now = Local::now();
    let one_hour_ago = now - Duration::hours(1);

    let mut session_tokens = 0;
    let mut session_cost = 0.0;

    let mut today_tokens = 0;
    let mut today_cost = 0.0;

    let mut month_tokens = 0;
    let mut month_cost = 0.0;
    let mut month_saved = 0.0;

    for stat in &stats.history {
        if let Ok(dt) = DateTime::parse_from_rfc3339(&stat.timestamp) {
            let local_dt = dt.with_timezone(&Local);
            let tokens = stat.prompt_tokens + stat.completion_tokens;

            // Session (last 1 hour)
            if local_dt >= one_hour_ago {
                session_tokens += tokens;
                session_cost += stat.cost;
            }

            // Today (local day)
            if local_dt.date_naive() == now.date_naive() {
                today_tokens += tokens;
                today_cost += stat.cost;
            }


            // Month (local month and year)
            if local_dt.year() == now.year() && local_dt.month() == now.month() {
                month_tokens += tokens;
                month_cost += stat.cost;
                month_saved += stat.saved;
            }
        }
    }

    let limit = stats.monthly_limit;
    let percent = if limit > 0 {
        (month_tokens as f64 / limit as f64) * 100.0
    } else {
        0.0
    };

    let bar_width = 20;
    let filled = ((percent / 100.0) * bar_width as f64).round() as usize;
    let filled = filled.min(bar_width);
    let empty = bar_width - filled;

    let filled_str = "█".repeat(filled);
    let empty_str = "░".repeat(empty);
    let bar_colored = format!(
        "[{}{}]",
        ui::green(&filled_str),
        ui::dim(&empty_str)
    );

    println!();
    println!("  {}", ui::accent_bold("◈  CONSUMO DE TOKENS E CUSTOS"));
    println!();

    fn format_num(n: usize) -> String {
        let s = n.to_string();
        let mut result = String::new();
        for (idx, c) in s.chars().rev().enumerate() {
            if idx > 0 && idx % 3 == 0 {
                result.push(',');
            }
            result.push(c);
        }
        result.chars().rev().collect()
    }

    println!("    {} {} tokens ({})", ui::pad("Sessão Atual:", 15), ui::bright(&format_num(session_tokens)), ui::green(&format!("${:.4}", session_cost)));
    println!("    {} {} tokens ({})", ui::pad("Hoje:", 15), ui::bright(&format_num(today_tokens)), ui::green(&format!("${:.4}", today_cost)));
    println!(
        "    {} {} tokens / {} cota limite ({})",
        ui::pad("Mês Atual:", 15),
        ui::bright(&format_num(month_tokens)),
        format_num(limit),
        ui::green(&format!("${:.4}", month_cost))
    );
    println!();
    println!("    {} {} da cota mensal utilizada", bar_colored, ui::accent(&format!("{:.1}%", percent)));
    println!();
    println!(
        "    Você economizou {} este mês rodando local/modelos eficientes em comparação com o GPT-5.5!",
        ui::green(&format!("${:.2}", month_saved))
    );
    println!();

    Ok(())
}
