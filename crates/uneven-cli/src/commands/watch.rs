use anyhow::Result;
use crate::ui;

pub async fn run(
    commands: Vec<String>,
    ignore: Vec<String>,
    provider: Option<String>,
    model: Option<String>,
) -> Result<()> {
    ui::print_info(&format!(
        "Executing 'watch' command. (Rust CLI Stub)\nCommands: {:?}\nIgnore: {:?}\nProvider: {:?}\nModel: {:?}",
        commands, ignore, provider, model
    ));
    Ok(())
}
