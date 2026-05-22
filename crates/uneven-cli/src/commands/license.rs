use anyhow::Result;
use crate::ui;

pub async fn run_activate(key: String) -> Result<()> {
    ui::print_info(&format!(
        "Executing 'license activate' command. (Rust CLI Stub)\nKey: {}",
        key
    ));
    Ok(())
}

pub async fn run_status() -> Result<()> {
    ui::print_info("Executing 'license status' command. (Rust CLI Stub)");
    Ok(())
}

pub async fn run_deactivate() -> Result<()> {
    ui::print_info("Executing 'license deactivate' command. (Rust CLI Stub)");
    Ok(())
}
