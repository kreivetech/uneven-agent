use anyhow::Result;
use crate::ui;

pub async fn run(task: String, provider: Option<String>, model: Option<String>) -> Result<()> {
    ui::print_info(&format!(
        "Executing 'askf' command. (Rust CLI Stub)\nTask: {}\nProvider: {:?}\nModel: {:?}",
        task, provider, model
    ));
    Ok(())
}
