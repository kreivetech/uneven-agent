use anyhow::Result;
use crate::ui;

pub async fn run(
    dir: Option<String>,
    full: bool,
    dry_run: bool,
    skip_large: bool,
    max_file_size: Option<f64>,
) -> Result<()> {
    ui::print_info(&format!(
        "Executing 'index' command. (Rust CLI Stub)\nDir: {:?}\nFull: {}\nDry Run: {}\nSkip Large: {}\nMax File Size: {:?}",
        dir, full, dry_run, skip_large, max_file_size
    ));
    Ok(())
}
