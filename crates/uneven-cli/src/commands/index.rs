use anyhow::Result;
use console::style;
use indicatif::{ProgressBar, ProgressStyle};
use sha2::Digest;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::sync::Arc;
use uneven_core::infrastructure::config::loader;
use uneven_core::infrastructure::knowledge::chunker::Chunker;
use uneven_core::infrastructure::knowledge::incremental_index::IncrementalIndex;
use uneven_core::infrastructure::knowledge::scanner::ProjectScanner;
use uneven_core::infrastructure::knowledge::DocumentLoader;
use uneven_core::infrastructure::llm::embeddings;
use uneven_core::infrastructure::retrieval::{self, StoredDocument};
use uneven_core::infrastructure::security::SecurityContext;
use uneven_core::infrastructure::utils::process_lock::ProcessLock;

const DEFAULT_MAX_FILE_BYTES: u64 = 2 * 1024 * 1024; // 2 MB
const HARD_SKIP_BYTES: u64 = 50 * 1024 * 1024; // 50 MB

struct CostRule {
    provider: &'static str,
    model_prefix: &'static str,
    usd_per_1k: f64,
}

const COST_TABLE: &[CostRule] = &[
    CostRule { provider: "openai", model_prefix: "text-embedding-3-small", usd_per_1k: 0.000020 },
    CostRule { provider: "openai", model_prefix: "text-embedding-3-large", usd_per_1k: 0.000130 },
    CostRule { provider: "openai", model_prefix: "text-embedding-ada-002", usd_per_1k: 0.000100 },
    CostRule { provider: "openai", model_prefix: "gpt-5.5-pro", usd_per_1k: 0.030000 },
    CostRule { provider: "openai", model_prefix: "gpt-5.5", usd_per_1k: 0.005000 },
    CostRule { provider: "openai", model_prefix: "gpt-5.4-pro", usd_per_1k: 0.030000 },
    CostRule { provider: "openai", model_prefix: "gpt-5.4-mini", usd_per_1k: 0.000750 },
    CostRule { provider: "openai", model_prefix: "gpt-5.4-nano", usd_per_1k: 0.000200 },
    CostRule { provider: "openai", model_prefix: "gpt-5.4", usd_per_1k: 0.002500 },
    CostRule { provider: "openai", model_prefix: "gpt-4o-mini", usd_per_1k: 0.000150 },
    CostRule { provider: "openai", model_prefix: "gpt-4o", usd_per_1k: 0.002500 },
    CostRule { provider: "openai", model_prefix: "gpt-4.1-mini", usd_per_1k: 0.000400 },
    CostRule { provider: "openai", model_prefix: "gpt-4.1-nano", usd_per_1k: 0.000100 },
    CostRule { provider: "openai", model_prefix: "gpt-4.1", usd_per_1k: 0.002000 },
    CostRule { provider: "openai", model_prefix: "o4-mini", usd_per_1k: 0.001100 },
    CostRule { provider: "openai", model_prefix: "o3-mini", usd_per_1k: 0.001100 },
    CostRule { provider: "openai", model_prefix: "o3", usd_per_1k: 0.002000 },
    CostRule { provider: "openai", model_prefix: "o1", usd_per_1k: 0.015000 },
    CostRule { provider: "openai", model_prefix: "*", usd_per_1k: 0.002500 },
    CostRule { provider: "claude", model_prefix: "claude-opus-4", usd_per_1k: 0.005000 },
    CostRule { provider: "claude", model_prefix: "claude-sonnet-4", usd_per_1k: 0.003000 },
    CostRule { provider: "claude", model_prefix: "claude-haiku-4", usd_per_1k: 0.001000 },
    CostRule { provider: "claude", model_prefix: "claude-3-7-sonnet", usd_per_1k: 0.003000 },
    CostRule { provider: "claude", model_prefix: "claude-3-5-sonnet", usd_per_1k: 0.003000 },
    CostRule { provider: "claude", model_prefix: "claude-3-5-haiku", usd_per_1k: 0.000800 },
    CostRule { provider: "claude", model_prefix: "claude-3-opus", usd_per_1k: 0.015000 },
    CostRule { provider: "claude", model_prefix: "*", usd_per_1k: 0.003000 },
    CostRule { provider: "gemini", model_prefix: "gemini-3.1-flash-lite", usd_per_1k: 0.000250 },
    CostRule { provider: "gemini", model_prefix: "gemini-3.1-flash", usd_per_1k: 0.000750 },
    CostRule { provider: "gemini", model_prefix: "gemini-3.1-pro", usd_per_1k: 0.002000 },
    CostRule { provider: "gemini", model_prefix: "gemini-3-flash", usd_per_1k: 0.000500 },
    CostRule { provider: "gemini", model_prefix: "gemini-2.5-flash-lite", usd_per_1k: 0.000100 },
    CostRule { provider: "gemini", model_prefix: "gemini-2.5-flash", usd_per_1k: 0.000300 },
    CostRule { provider: "gemini", model_prefix: "gemini-2.5-pro", usd_per_1k: 0.001250 },
    CostRule { provider: "gemini", model_prefix: "gemini-embedding-2", usd_per_1k: 0.000200 },
    CostRule { provider: "gemini", model_prefix: "gemini-embedding-001", usd_per_1k: 0.000150 },
    CostRule { provider: "gemini", model_prefix: "text-embedding-004", usd_per_1k: 0.000025 },
    CostRule { provider: "gemini", model_prefix: "*", usd_per_1k: 0.000300 },
    CostRule { provider: "ollama", model_prefix: "*", usd_per_1k: 0.0 },
    CostRule { provider: "local", model_prefix: "*", usd_per_1k: 0.0 },
];

#[derive(Clone)]
struct FilePlan {
    file_path: String,
    size_bytes: u64,
    estimated_chunks: usize,
    estimated_tokens: usize,
    is_large: bool,
    is_hard_skip: bool,
}

pub async fn run(
    dir: Option<String>,
    full: bool,
    dry_run: bool,
    skip_large: bool,
    max_file_size: Option<f64>,
) -> Result<()> {
    let root = loader::find_project_root(None);
    let mut config = loader::load_config(&root)?;

    let max_file_bytes = max_file_size
        .map(|mb| (mb * 1024.0 * 1024.0) as u64)
        .unwrap_or(DEFAULT_MAX_FILE_BYTES);

    let dirs = if let Some(ref d) = dir {
        vec![d.clone()]
    } else {
        config
            .knowledge
            .as_ref()
            .and_then(|k| k.dirs.clone())
            .unwrap_or_else(|| vec!["./src".to_string()])
    };

    if let Some(ref mut k) = config.knowledge {
        k.dirs = Some(dirs.clone());
    }

    let mut inc_idx = IncrementalIndex::new(&root);
    if full {
        inc_idx.clear();
        println!("{}", style("  Full re-index: incremental state cleared\n").dim());
        inc_idx = IncrementalIndex::new(&root);
    }

    let mut lock = ProcessLock::new(&root);
    if let Some(existing) = lock.acquire("index")? {
        println!(
            "{}",
            style(format!(
                "  ✗ Command 'index' is locked by another active process (PID {}).",
                existing.pid
            ))
            .red()
        );
        {
            use std::io::Write;
            let _ = std::io::stdout().flush();
        }
        std::process::exit(1);
    }

    print!("{}", style("  Scanning files…").dim());
    io::stdout().flush()?;

    let scanner = ProjectScanner::new(&root);
    let file_list = scanner.scan(dirs)?;
    print!("\n\n");

    // Plan
    let brain = &config.brain;
    let rate = resolve_rate(&brain.provider, &brain.model);
    let is_local = brain.provider == "local" || brain.provider == "ollama";
    let chunks_per_sec = if is_local { 2.0 } else { 8.0 };

    let mut file_plans = Vec::new();
    for fp in &file_list {
        let abs_path = root.join(fp);
        let size_bytes = fs::metadata(&abs_path).map(|m| m.len()).unwrap_or(0);
        let is_hard_skip = size_bytes >= HARD_SKIP_BYTES;
        let is_large = size_bytes >= max_file_bytes && !is_hard_skip;

        // Estimate based on file size (chars ≈ bytes for UTF-8 ASCII-heavy code)
        let estimated_chunks = std::cmp::max(1, (size_bytes as f64 / 4096.0).ceil() as usize);
        let estimated_tokens = estimated_chunks * 1024;

        file_plans.push(FilePlan {
            file_path: fp.clone(),
            size_bytes,
            estimated_chunks,
            estimated_tokens,
            is_large,
            is_hard_skip,
        });
    }

    let eligible: Vec<FilePlan> = file_plans.iter().filter(|f| !f.is_hard_skip).cloned().collect();
    let large_files: Vec<FilePlan> = file_plans.iter().filter(|f| f.is_large && !f.is_hard_skip).cloned().collect();
    let hard_skip_files: Vec<FilePlan> = file_plans.iter().filter(|f| f.is_hard_skip).cloned().collect();

    let total_chunks: usize = eligible.iter().map(|f| f.estimated_chunks).sum();
    let total_tokens: usize = eligible.iter().map(|f| f.estimated_tokens).sum();
    let estimated_secs = (total_chunks as f64 / chunks_per_sec).ceil() as u64;
    let estimated_usd = (total_tokens as f64 / 1000.0) * rate;
    let is_free = rate == 0.0;

    print_plan_preview(
        &brain.provider,
        &brain.model,
        eligible.len(),
        total_chunks,
        estimated_secs,
        is_free,
        estimated_usd,
        total_tokens,
        &hard_skip_files,
        &large_files,
        max_file_bytes,
    );

    if dry_run {
        println!("{}", crate::ui::truecolor("  Dry run — nothing indexed.\n", 168, 200, 255));
        return Ok(());
    }

    if eligible.is_empty() && hard_skip_files.is_empty() {
        println!("{}", style("  Nothing to index.\n").dim());
        return Ok(());
    }

    let mut skip_paths = HashSet::new();
    for f in &hard_skip_files {
        skip_paths.insert(f.file_path.clone());
    }

    let mut proceed = true;
    let needs_confirm = !is_free || !large_files.is_empty();

    if console::user_attended() {
        if needs_confirm {
            let choices = if !large_files.is_empty() {
                "[Y]es  [S]kip large files  [C]ancel"
            } else {
                "[Y]es  [C]ancel"
            };

            print!("  Proceed? {} > ", crate::ui::truecolor(choices, 168, 200, 255));
            io::stdout().flush()?;
            let mut input = String::new();
            io::stdin().read_line(&mut input)?;
            let answer = input.trim().to_uppercase();

            if answer == "C" || answer == "CANCEL" {
                println!("{}", style("  Cancelled.\n").dim());
                proceed = false;
            } else if (answer == "S" || answer == "SKIP") && !large_files.is_empty() {
                for f in &large_files {
                    skip_paths.insert(f.file_path.clone());
                }
                let saved_chunks: usize = large_files.iter().map(|f| f.estimated_chunks).sum();
                println!(
                    "{}",
                    style(format!(
                        "  Skipping {} large file(s) — saves ~{} chunks\n",
                        large_files.len(),
                        saved_chunks
                    ))
                    .dim()
                );
            }
        }
    } else if skip_large {
        for f in &large_files {
            skip_paths.insert(f.file_path.clone());
        }
    }

    if !proceed {
        return Ok(());
    }

    println!("{}", style("  Indexing…").dim());

    // Prepare indexing
    retrieval::init_store().await?;
    embeddings::init_embeddings().await?;

    let pruned = inc_idx.prune_deleted_files()?;
    if pruned > 0 {
        println!("{}", style(format!("  Pruned {} deleted file(s) from index", pruned)).dim());
    }

    let mut to_index = Vec::new();
    for f in &eligible {
        if skip_paths.contains(&f.file_path) {
            continue;
        }
        let abs_path = root.join(&f.file_path);
        let status = inc_idx.status(&abs_path.to_string_lossy());
        if status == "new" || status == "modified" {
            to_index.push(f.file_path.clone());
        }
    }

    if to_index.is_empty() {
        println!("{}", crate::ui::truecolor("\n  ✓ Knowledge base is up to date", 0, 255, 140));
        println!("{}", style("  Your project is ready for querying\n").dim());
        return Ok(());
    }

    let spinner = ProgressBar::new_spinner();
    spinner.set_style(
        ProgressStyle::default_spinner()
            .tick_chars("⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏")
            .template("{spinner:.cyan} {msg}")?,
    );
    spinner.enable_steady_tick(std::time::Duration::from_millis(80));

    let security = Arc::new(SecurityContext::new(
        config.security.blocked_columns.clone(),
        config.security.blocked_tables.clone(),
        config.security.masked_columns.clone(),
    ));

    let doc_loader = DocumentLoader::new(security);
    let chunker = Chunker::new(None);
    let mut warnings = 0;

    for (idx, rel_path) in to_index.iter().enumerate() {
        spinner.set_message(format!(
            "[{}/{}] Indexing {}...",
            idx + 1,
            to_index.len(),
            rel_path
        ));

        let abs_path = root.join(rel_path);
        let metadata = fs::metadata(&abs_path)?;
        let size_bytes = metadata.len();

        let ext = abs_path.extension().and_then(|e| e.to_str()).unwrap_or("txt").to_lowercase();
        let doc_type = get_doc_type(&ext);

        let is_supported_binary = matches!(ext.as_str(), "pdf" | "xlsx" | "xls" | "ods" | "docx");

        // Check if binary
        if !is_supported_binary {
            if let Ok(is_binary) = check_binary(&abs_path).await {
                if is_binary {
                    continue;
                }
            } else {
                continue;
            }
        }

        let content_res = match ext.as_str() {
            "csv" => doc_loader.load_csv(&abs_path).await,
            "xlsx" | "xls" | "ods" => doc_loader.load_excel(&abs_path).await,
            "pdf" => doc_loader.load_pdf(&abs_path).await,
            "docx" => doc_loader.load_docx(&abs_path).await,
            _ => uneven_core::infrastructure::knowledge::file_loader::load_file_content(&abs_path.to_string_lossy()).await,
        };

        let content = match content_res {
            Ok(c) => c,
            Err(e) => {
                warnings += 1;
                let log_path = root.join(".uneven").join("log.md");
                let warning_msg = format!("  ⚠ Warning loading {}: {}\n", rel_path, e);
                let _ = fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(log_path)
                    .and_then(|mut file| file.write_all(warning_msg.as_bytes()));
                continue;
            }
        };

        if content.trim().is_empty() {
            continue;
        }

        let doc_id = format!("file_{}", hash_path(rel_path));
        let chunks = chunker.chunk_document(
            &content,
            &doc_id,
            1024,
            256,
            &ext,
            &HashMap::new(),
        );

        let mut stored_docs = Vec::new();
        let mut chunk_ids = Vec::new();
        for chunk in &chunks {
            if let Ok(embedding) = embeddings::generate_embedding(&chunk.content).await {
                let stored_doc = StoredDocument {
                    id: chunk.id.clone(),
                    path: abs_path.to_string_lossy().to_string(),
                    content: chunk.content.clone(),
                    doc_type: doc_type.clone(),
                };
                stored_docs.push((stored_doc, embedding));
                chunk_ids.push(chunk.id.clone());
            }
        }

        if !stored_docs.is_empty() {
            retrieval::add_documents(stored_docs).await?;
        }

        let raw_bytes = fs::read(&abs_path)?;
        let file_hash = IncrementalIndex::hash_buffer(&raw_bytes);
        inc_idx.mark_indexed_with_hash(
            &abs_path.to_string_lossy(),
            file_hash,
            size_bytes,
            chunk_ids,
        );
    }

    // Index URLs from config
    if let Some(ref k) = config.knowledge {
        if let Some(ref urls) = k.urls {
            if !urls.is_empty() {
                spinner.set_message(format!("Scraping and indexing {} URL(s)...", urls.len()));
                let scraper = uneven_core::infrastructure::knowledge::web_loader::WebScraper::new();
                for url in urls {
                    match scraper.fetch_url(url).await {
                        Ok(doc) => {
                            let chunks = chunker.chunk_document(
                                &doc.content,
                                &doc.id,
                                1024,
                                256,
                                "md",
                                &HashMap::new(),
                            );
                            
                            let mut stored_docs = Vec::new();
                            let mut chunk_ids = Vec::new();
                            for chunk in &chunks {
                                if let Ok(embedding) = embeddings::generate_embedding(&chunk.content).await {
                                    let stored_doc = StoredDocument {
                                        id: chunk.id.clone(),
                                        path: url.clone(),
                                        content: chunk.content.clone(),
                                        doc_type: "url".to_string(),
                                    };
                                    stored_docs.push((stored_doc, embedding));
                                    chunk_ids.push(chunk.id.clone());
                                }
                            }
                            
                            if !stored_docs.is_empty() {
                                if let Err(e) = retrieval::add_documents(stored_docs).await {
                                    warnings += 1;
                                    let log_path = root.join(".uneven").join("log.md");
                                    let warning_msg = format!("  ⚠ Warning storing chunks for URL {}: {}\n", url, e);
                                    let _ = fs::OpenOptions::new()
                                        .create(true)
                                        .append(true)
                                        .open(log_path)
                                        .and_then(|mut file| file.write_all(warning_msg.as_bytes()));
                                }
                            }
                        }
                        Err(e) => {
                            warnings += 1;
                            let log_path = root.join(".uneven").join("log.md");
                            let warning_msg = format!("  ⚠ Warning loading URL {}: {}\n", url, e);
                            let _ = fs::OpenOptions::new()
                                .create(true)
                                .append(true)
                                .open(log_path)
                                .and_then(|mut file| file.write_all(warning_msg.as_bytes()));
                        }
                    }
                }
            }
        }
    }

    retrieval::flush_store().await?;
    inc_idx.save()?;

    spinner.finish_and_clear();

    println!("{}", crate::ui::truecolor("\n  ✓ Knowledge base indexed successfully", 0, 255, 140));
    if warnings > 0 {
        println!(
            "{}",
            style(format!(
                "  ⚠  {} file(s) had warnings — check .uneven/log.md",
                warnings
            ))
            .yellow()
        );
    }
    println!("{}", style("  Your project is ready for querying\n").dim());

    Ok(())
}

fn resolve_rate(provider: &str, model: &str) -> f64 {
    let model_lower = model.to_lowercase();
    let candidates: Vec<&CostRule> = COST_TABLE.iter().filter(|r| r.provider == provider).collect();
    if candidates.is_empty() {
        return 0.0;
    }
    for row in &candidates {
        if row.model_prefix == "*" {
            continue;
        }
        if model_lower.starts_with(row.model_prefix) {
            return row.usd_per_1k;
        }
    }
    candidates.iter().find(|r| r.model_prefix == "*").map(|r| r.usd_per_1k).unwrap_or(0.0)
}

fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{}B", bytes)
    } else if bytes < 1024 * 1024 {
        format!("{:.1}KB", bytes as f64 / 1024.0)
    } else if bytes < 1024 * 1024 * 1024 {
        format!("{:.1}MB", bytes as f64 / 1024.0 / 1024.0)
    } else {
        format!("{:.1}GB", bytes as f64 / 1024.0 / 1024.0 / 1024.0)
    }
}

fn format_duration(secs: u64) -> String {
    if secs < 60 {
        format!("~{}s", secs)
    } else if secs < 3600 {
        format!("~{}min", (secs as f64 / 60.0).ceil() as u64)
    } else {
        format!("{:.1}h", secs as f64 / 3600.0)
    }
}

fn format_usd(usd: f64) -> String {
    if usd == 0.0 {
        "free".to_string()
    } else if usd < 0.0001 {
        "< $0.0001".to_string()
    } else if usd < 0.01 {
        format!("~$${:.4}", usd)
    } else if usd < 1.0 {
        format!("~$${:.3}", usd)
    } else {
        format!("~$${:.2}", usd)
    }
}

fn hash_path(file_path: &str) -> String {
    let mut hasher = sha2::Sha256::new();
    hasher.update(file_path.as_bytes());
    let hex = format!("{:x}", hasher.finalize());
    hex[..12].to_string()
}

fn get_doc_type(ext: &str) -> String {
    match ext {
        "csv" | "xlsx" | "xls" | "ods" => "database".to_string(),
        _ => "file".to_string(),
    }
}

async fn check_binary<P: AsRef<Path>>(file_path: P) -> io::Result<bool> {
    use std::io::Read;
    let mut file = fs::File::open(file_path)?;
    let mut buffer = vec![0; 4096];
    let n = file.read(&mut buffer)?;
    for &b in buffer.iter().take(n) {
        if b == 0 {
            return Ok(true);
        }
    }
    Ok(false)
}

#[allow(clippy::too_many_arguments)]
fn print_plan_preview(
    provider: &str,
    model: &str,
    total_files: usize,
    total_chunks: usize,
    estimated_secs: u64,
    is_free: bool,
    estimated_usd: f64,
    total_tokens: usize,
    hard_skips: &[FilePlan],
    large_files: &[FilePlan],
    max_file_bytes: u64,
) {
    let border = crate::ui::truecolor("  ┌─────────────────────────────────────────────┐", 168, 200, 255);
    let title_line = format!(
        "  {}  {}                             {}",
        crate::ui::truecolor("│", 168, 200, 255),
        crate::ui::truecolor_bold("◈ Index Preview", 232, 237, 245),
        crate::ui::truecolor("│", 168, 200, 255)
    );
    let bottom_border = crate::ui::truecolor("  └─────────────────────────────────────────────┘", 168, 200, 255);

    println!("{}", border);
    println!("{}", title_line);
    println!("{}", bottom_border);
    println!();

    let provider_label = match provider {
        "local" => "Local (Candle)",
        "ollama" => "Ollama",
        "openai" => "OpenAI",
        "claude" => "Claude (Anthropic)",
        "gemini" => "Gemini (Google)",
        p => p,
    };

    println!(
        "{} {} / {}",
        style("  Brain : ").dim(),
        crate::ui::truecolor(provider_label, 232, 237, 245),
        style(model).dim()
    );
    println!();

    println!("{} {}", style("  Files to index  : ").dim(), total_files);
    println!("{} {}", style("  Estimated chunks: ").dim(), total_chunks);
    println!("{} {}", style("  Estimated time  : ").dim(), format_duration(estimated_secs));

    if is_free {
        println!("{} {}", style("  Estimated cost  : ").dim(), crate::ui::truecolor("free  (local/Ollama)", 0, 255, 140));
    } else {
        let cost_color = if estimated_usd < 0.01 {
            (0, 255, 140)
        } else if estimated_usd < 0.10 {
            (168, 200, 255)
        } else if estimated_usd < 1.00 {
            (255, 204, 0)
        } else {
            (255, 107, 53)
        };
        println!(
            "{} {}{}",
            style("  Estimated cost  : ").dim(),
            crate::ui::truecolor(&format_usd(estimated_usd), cost_color.0, cost_color.1, cost_color.2),
            style(format!(
                " ({:.1}K tokens × {}/{})",
                total_tokens as f64 / 1000.0,
                provider,
                model
            ))
            .dim()
        );
    }

    if !hard_skips.is_empty() {
        println!();
        println!(
            "{}",
            style(format!(
                "  ✗ {} file(s) exceed {} — always skipped:",
                hard_skips.len(),
                format_bytes(HARD_SKIP_BYTES)
            ))
            .red()
        );
        for f in hard_skips.iter().take(5) {
            println!(
                "      {}  {}",
                style(format!("{:>8}", format_bytes(f.size_bytes))).dim(),
                f.file_path
            );
        }
        if hard_skips.len() > 5 {
            println!("      … and {} more", hard_skips.len() - 5);
        }
    }

    if !large_files.is_empty() {
        println!();
        println!(
            "{}",
            style(format!(
                "  ⚠  {} large file(s) above {}:",
                large_files.len(),
                format_bytes(max_file_bytes)
            ))
            .yellow()
        );
        for f in large_files.iter().take(8) {
            println!(
                "      {}  ~{} chunks  {}",
                style(format!("{:>8}", format_bytes(f.size_bytes))).dim(),
                f.estimated_chunks,
                crate::ui::truecolor(&f.file_path, 232, 237, 245)
            );
        }
        if large_files.len() > 8 {
            println!("      … and {} more", large_files.len() - 8);
        }
    }
    println!();
}
