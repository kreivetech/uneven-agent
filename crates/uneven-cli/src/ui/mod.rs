use console::style;

#[allow(dead_code)]
pub fn print_info(msg: &str) {
    println!("{}", style(msg).cyan());
}

#[allow(dead_code)]
pub fn print_success(msg: &str) {
    println!("{} {}", style("✓").green().bold(), msg);
}

#[allow(dead_code)]
pub fn print_warning(msg: &str) {
    println!("{} {}", style("⚠").yellow().bold(), style(msg).yellow());
}
