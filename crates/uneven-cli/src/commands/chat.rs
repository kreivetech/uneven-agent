use anyhow::Result;
use crate::ui;

pub async fn run(provider: Option<String>, model: Option<String>) -> Result<()> {
    ui::print_info(&format!(
        "Executing 'chat' command. (Rust CLI Stub)\nProvider: {:?}\nModel: {:?}",
        provider, model
    ));
    Ok(())
}
