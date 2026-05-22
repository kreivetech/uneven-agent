use anyhow::Result;
use crate::ui;

pub async fn run() -> Result<()> {
    ui::print_info("Executing 'info' command. (Rust CLI Stub)");
    Ok(())
}
