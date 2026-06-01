use console::style;
use std::io::Write;

// ─── Cores do Tema (Tokens de Design do Uneven) ───────────────────────────────

pub fn accent(s: &str) -> String {
    truecolor(s, 168, 200, 255) // #a8c8ff - azul gelo / acento primário
}

pub fn bright(s: &str) -> String {
    truecolor(s, 208, 232, 255) // #d0e8ff - destaque brilhante
}

pub fn crystal(s: &str) -> String {
    truecolor(s, 232, 237, 245) // #e8edf5 - texto primário
}

pub fn dim(s: &str) -> String {
    truecolor(s, 107, 122, 150) // #6b7a96 - cinza muted / descrições
}

pub fn green(s: &str) -> String {
    truecolor(s, 0, 255, 140) // #00ff8c - sucesso
}

pub fn rust(s: &str) -> String {
    truecolor(s, 255, 107, 53) // #ff6b35 - avisos / erros
}

#[allow(dead_code)]
pub fn bold(s: &str) -> String {
    truecolor_bold(s, 232, 237, 245)
}

pub fn accent_bold(s: &str) -> String {
    truecolor_bold(s, 168, 200, 255)
}

// ─── Utilitários de Alinhamento ───────────────────────────────────────────────

pub fn pad(str: &str, total: usize) -> String {
    let clean = console::strip_ansi_codes(str);
    let len = clean.chars().count();
    if total > len {
        format!("{}{}", str, " ".repeat(total - len))
    } else {
        str.to_string()
    }
}

pub fn center(str: &str, total: usize) -> String {
    let clean = console::strip_ansi_codes(str);
    let len = clean.chars().count();
    if total > len {
        let left = (total - len) / 2;
        let right = total - len - left;
        format!("{}{}{}", " ".repeat(left), str, " ".repeat(right))
    } else {
        str.to_string()
    }
}

// ─── Componentes Visuais do CLI ───────────────────────────────────────────────

const W: usize = 52; // Largura interna do box de diálogo

pub fn box_header(version: &str) {
    let line1 = format!("◈  𝗨 𝗡 𝗘 𝗩 𝗘 𝗡   𝗔 𝗜   {}  ◈", version);
    let line2 = "autonomous development agent";
    println!();
    println!("{}", accent(&format!("  ╭{}╮", "─".repeat(W))));
    println!("{} {} {}", accent("  │"), " ".repeat(W), accent("│"));
    println!("{} {} {}", accent("  │  "), bright(&center(&line1, W - 4)), accent("  │"));
    println!("{} {} {}", accent("  │  "), dim(&center(line2, W - 4)), accent("  │"));
    println!("{} {} {}", accent("  │"), " ".repeat(W), accent("│"));
    println!("{}", accent(&format!("  ╰{}╯", "─".repeat(W))));
    println!();
}

pub fn box_welcome(version: &str, brain: &str) {
    let line1 = format!("◈  U N E V E N   A I   v{}", version);
    let line2 = "Agent: Snatchy (Senior Engineer)";
    let line3 = format!("Brain: {}", brain);

    println!("{}", accent(&format!("  ╭{}╮", "─".repeat(W))));
    println!("{} {} {}", accent("  │"), " ".repeat(W), accent("│"));
    println!("{} {} {}", accent("  │  "), bright(&pad(&line1, W - 4)), accent("  │"));
    println!("{} {} {}", accent("  │  "), dim(&pad(line2, W - 4)), accent("  │"));
    println!("{} {} {}", accent("  │  "), dim(&pad(&line3, W - 4)), accent("  │"));
    println!("{} {} {}", accent("  │"), " ".repeat(W), accent("│"));
    println!("{}", accent(&format!("  ╰{}╯", "─".repeat(W))));
}

pub fn section(title: &str) {
    println!();
    println!("{}", accent_bold(&format!("  ◈  {}", title)));
    println!();
}

pub fn ok(msg: &str) {
    println!("{} {}", green("  ✓  "), crystal(msg));
}

#[allow(dead_code)]
pub fn fail(msg: &str) {
    println!("{} {}", rust("  ✗  "), crystal(msg));
}

pub fn warn(msg: &str) {
    println!("{} {}", rust("  ⚠  "), crystal(msg));
}

pub fn info(msg: &str) {
    println!("{} {}", accent("  ›  "), dim(msg));
}

pub fn hint(msg: &str) {
    println!("     {}", dim(msg));
}

pub fn blank() {
    println!();
}

pub fn cmd_line(cmd: &str, desc: &str) {
    let padded = pad(cmd, 24);
    println!("     {} {}", accent(&padded), dim(desc));
}

// ─── Funções Legadas (Compatibilidade) ────────────────────────────────────────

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

pub fn truecolor(text: &str, r: u8, g: u8, b: u8) -> String {
    format!("\x1b[38;2;{};{};{}m{}\x1b[0m", r, g, b, text)
}

pub fn truecolor_bold(text: &str, r: u8, g: u8, b: u8) -> String {
    format!("\x1b[1;38;2;{};{};{}m{}\x1b[0m", r, g, b, text)
}

pub struct StreamRenderer {
    prefix: String,
}

impl StreamRenderer {
    pub fn new() -> Self {
        Self {
            prefix: dim("  │  "),
        }
    }

    pub fn push(&mut self, token: &str) {
        for c in token.chars() {
            if c == '\n' {
                print!("\n{}", self.prefix);
            } else {
                print!("{}", crystal(&c.to_string()));
            }
        }
        let _ = std::io::stdout().flush();
    }
}

