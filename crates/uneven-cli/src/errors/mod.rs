use console::style;
use anyhow::Error;

pub fn handle_error(err: Error) {
    eprintln!("{} {}", style("✗ Error:").red().bold(), style(err).red());
}
