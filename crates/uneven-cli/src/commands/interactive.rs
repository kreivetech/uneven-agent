use anyhow::Result;
use crate::ui;

pub async fn run() -> Result<()> {
    ui::print_info("Entering interactive natural-language mode. (Rust CLI Stub)");
    Ok(())
}
