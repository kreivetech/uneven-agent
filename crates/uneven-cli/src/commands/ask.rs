use anyhow::Result;
use crate::ui;

pub async fn run(question: String, provider: Option<String>, model: Option<String>) -> Result<()> {
    ui::print_info(&format!(
        "Executing 'ask' command. (Rust CLI Stub)\nQuestion: {}\nProvider: {:?}\nModel: {:?}",
        question, provider, model
    ));
    Ok(())
}
