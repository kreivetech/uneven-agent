use anyhow::{anyhow, Result};
use console::style;
use futures::StreamExt;
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use uneven_core::domain::consts::models::{EMBEDDING_FILES, LOCAL_MODEL_CATALOG};
use uneven_core::infrastructure::utils::hardware_detector::HardwareDetector;
use uneven_core::infrastructure::config::loader;

pub async fn run() -> Result<()> {
    println!("\n{}", style("◈ UNEVEN AI SETUP").cyan().bold());
    println!();

    // 1. Hardware scan
    let detector = HardwareDetector::new();
    let hardware = detector.detect_system()?;

    let recommended_threads = hardware.cpu_cores.clamp(2, 8);
    let recommended_gpu_layers = if hardware.gpu.detected { hardware.gpu.gpu_layers } else { 0 };

    println!("  {}", style("Hardware Scan Results:").bold().white());
    println!("    CPU Cores : {}", hardware.cpu_cores);
    println!("    RAM       : {} GB", (hardware.ram_total_mb as f64 / 1024.0).round());
    if hardware.gpu.detected {
        if let Some(ref name) = hardware.gpu.name {
            println!("    GPU       : {}", name);
        }
        if let Some(free) = hardware.gpu.vram_free {
            println!("    VRAM Free : {} MB", free);
        }
    } else {
        println!("    GPU       : None detected");
    }

    if hardware.is_weak_system {
        println!("  {}", style("⚠ Low hardware detected! Local LLM might be slow.").yellow());
    } else {
        println!("  {}", style("✓ System meets recommended standards.").green());
    }
    println!();

    // 2. Prepares workspace
    println!("  {}", style("Preparing workspace...").dim());
    fs::create_dir_all(".uneven/cache")?;
    fs::create_dir_all(".uneven/models/embeddings")?;
    fs::create_dir_all(".uneven/logs")?;
    fs::create_dir_all("uneven-reports")?;
    println!("  {} Workspace ready (.uneven/ and uneven-reports/)", style("✓").green());
    println!();

    // 3. Selection of brain type
    println!("{}", style("Which brain type should power Uneven?").bold().white());
    println!("  {}  {}         {}", style("1").dim(), style("Snatchy").cyan(), style("— Native engine, local & offline, runs on your hardware").dim());
    println!("  {}  {} {}", style("2").dim(), style("Cloud Connection").cyan(), style("— Remote models or Ollama, requires API/network").dim());
    println!();

    print!("  Selection [1-2] (default: 1): ");
    io::stdout().flush()?;
    let mut brain_choice = String::new();
    io::stdin().read_line(&mut brain_choice)?;
    let brain_choice = brain_choice.trim();

    let provider;
    let model_id;

    if brain_choice == "2" {
        println!("\n{}", style("Select your Provider:").bold().white());
        let providers = [
            ("1", "gemini", "Gemini (Google) — Best value"),
            ("2", "openai", "GPT (OpenAI) — Industry standard"),
            ("3", "claude", "Claude (Anthropic) — High intelligence"),
            ("4", "deepseek", "DeepSeek — Advanced efficiency"),
            ("5", "mistral", "Mistral — European open-weight"),
            ("6", "groq", "Groq — Ultra-fast inference"),
            ("7", "ollama", "Ollama — Local API server"),
        ];

        for p in &providers {
            println!("  {}  {}  {}", style(p.0).dim(), style(p.1.to_uppercase()).cyan(), style(p.2).dim());
        }
        println!();

        print!("  Selection [1-7] (default: 1): ");
        io::stdout().flush()?;
        let mut prov_choice = String::new();
        io::stdin().read_line(&mut prov_choice)?;
        let prov_choice = prov_choice.trim();

        provider = match prov_choice {
            "2" => "openai",
            "3" => "claude",
            "4" => "deepseek",
            "5" => "mistral",
            "6" => "groq",
            "7" => "ollama",
            _ => "gemini",
        };

        model_id = match provider {
            "openai" => "gpt-4o-mini".to_string(),
            "claude" => "claude-3-5-haiku-latest".to_string(),
            "deepseek" => "deepseek-chat".to_string(),
            "mistral" => "mistral-large-latest".to_string(),
            "groq" => "llama-3.3-70b-versatile".to_string(),
            "ollama" => "llama3".to_string(),
            _ => "gemini-2.5-flash".to_string(),
        };
    } else {
        provider = "local";
        // Local model prompt
        println!("\n{}", style("Choose your local model:").bold().white());
        for (i, entry) in LOCAL_MODEL_CATALOG.iter().enumerate() {
            let recommended_tag = if entry.id == hardware.recommended_model_id {
                style(" (Recommended)").green().bold().to_string()
            } else {
                "".to_string()
            };
            println!(
                "  {}  {}{}\n      RAM: {} | Storage: {}",
                style(i + 1).dim(),
                style(entry.label).cyan(),
                recommended_tag,
                style(entry.ram).dim(),
                style(entry.storage).dim()
            );
        }
        println!();

        print!("  Selection [1-{}] (default recommended): ", LOCAL_MODEL_CATALOG.len());
        io::stdout().flush()?;
        let mut model_choice = String::new();
        io::stdin().read_line(&mut model_choice)?;
        let model_choice = model_choice.trim();

        let index = model_choice.parse::<usize>().unwrap_or(0);
        let selected_entry = if index > 0 && index <= LOCAL_MODEL_CATALOG.len() {
            &LOCAL_MODEL_CATALOG[index - 1]
        } else {
            // Find recommended or fallback
            LOCAL_MODEL_CATALOG.iter()
                .find(|m| m.id == hardware.recommended_model_id)
                .unwrap_or(&LOCAL_MODEL_CATALOG[0])
        };

        model_id = selected_entry.id.to_string();
    }

    println!("\n{} Brain set to {}", style("✓").green(), style(provider.to_uppercase()).bold().green());
    println!("{} Model set to {}", style("✓").green(), style(&model_id).bold().green());

    // 4. Writes uneven.config.ts if missing
    let config_ts_path = Path::new("uneven.config.ts");
    if !config_ts_path.exists() {
        let template = format!(
            "import {{ UnevenConfig }} from './types'\n\n\
             export default {{\n\
             \tbrain: {{\n\
             \t\tprovider: '{}',\n\
             \t\tmodel: '{}',\n\
             \t\ttemperature: 0.3,\n\
             \t\tmaxTokens: 2048,\n\
             \t\tlocal: {{\n\
             \t\t\tthreads: {},\n\
             \t\t\tgpuLayers: {},\n\
             \t\t\tunloadTimeout: 10\n\
             \t\t}}\n\
             \t}},\n\
             \tknowledge: {{\n\
             \t\tdirs: ['./src'],\n\
             \t\tfiles: ['./README.md'],\n\
             \t\turls: []\n\
             \t}},\n\
             \twatch: {{\n\
             \t\tterminal: 'npm run dev',\n\
             \t\tautoFix: true,\n\
             \t\tconfirmBeforeFix: false,\n\
             \t\tdirs: ['./src']\n\
             \t}},\n\
             \tlog: {{\n\
             \t\tpath: './.uneven/logs/main.md'\n\
             \t}}\n\
             }} as UnevenConfig\n",
            provider, model_id, recommended_threads, recommended_gpu_layers
        );
        fs::write(config_ts_path, template)?;
        println!("{} uneven.config.ts created", style("✓").green());
    } else {
        println!("{} uneven.config.ts already exists — skipping creation", style("◈").dim());
    }

    // 5. Sincroniza config.json usando o loader nativo do Rust
    let root = loader::find_project_root(None);
    loader::sync_config_from_ts(&root)
        .map_err(|e| anyhow!("Failed to sync config.json: {}", e))?;
    println!("{} Runtime config saved to .uneven/config.json", style("✓").green());

    // 6. Update .gitignore
    let gitignore_path = Path::new(".gitignore");
    let mut gitignore_content = if gitignore_path.exists() {
        fs::read_to_string(gitignore_path).unwrap_or_default()
    } else {
        String::new()
    };

    let mut updated = false;
    if !gitignore_content.contains(".uneven") {
        if !gitignore_content.is_empty() && !gitignore_content.ends_with('\n') {
            gitignore_content.push('\n');
        }
        gitignore_content.push_str("\n# Uneven\n.uneven/\n");
        updated = true;
    }
    if !gitignore_content.contains("models/") {
        gitignore_content.push_str("models/\n");
        updated = true;
    }
    if !gitignore_content.contains("uneven-reports/") {
        gitignore_content.push_str("uneven-reports/\n");
        updated = true;
    }

    if updated {
        fs::write(gitignore_path, gitignore_content)?;
        println!("{} .gitignore updated", style("✓").green());
    }

    // 7. Downloads embedding model files
    println!("\n{}", style("Embedding model (all-MiniLM-L6-v2, 384-dim)").bold().white());
    println!("  Used for semantic search across your codebase — always required.");
    println!();

    for file_entry in EMBEDDING_FILES {
        let dest = Path::new(file_entry.dest);
        if dest.exists() {
            println!("  {} {} already present — skipping", style("✓").green(), Path::new(file_entry.dest).file_name().unwrap_or_default().to_string_lossy());
            continue;
        }
        download_file(file_entry.url, dest, &dest.file_name().unwrap_or_default().to_string_lossy()).await?;
    }

    // 8. Downloads local LLM model files if local provider selected
    if provider == "local" {
        let catalog_entry = LOCAL_MODEL_CATALOG.iter()
            .find(|m| m.id == model_id)
            .unwrap_or(&LOCAL_MODEL_CATALOG[0]);

        println!("\n{}", style(format!("Snatchy Local Engine ({} — {})", catalog_entry.label, catalog_entry.storage)).bold().white());
        println!("  Runs 100% on your machine, totally offline.");
        println!();

        for file_entry in catalog_entry.files {
            let dest = Path::new(file_entry.dest);
            if dest.exists() {
                println!("  {} {} already present — skipping", style("✓").green(), Path::new(file_entry.dest).file_name().unwrap_or_default().to_string_lossy());
                continue;
            }
            if let Err(err) = download_file(file_entry.url, dest, &dest.file_name().unwrap_or_default().to_string_lossy()).await {
                println!("  {} Could not download {} automatically: {}", style("⚠").yellow(), Path::new(file_entry.dest).file_name().unwrap_or_default().to_string_lossy(), err);
                println!("  {} If the model requires a HuggingFace token, set HF_TOKEN env var.", style("ⓘ").blue());
            }
        }
    }

    // Footer advice
    println!("\n{}", style("────────────────────────────────────────────────────").dim());
    println!("\n{}", style("  ◈ You're all set! Here's what to do next:").bold().cyan());
    println!("\n    {}         — index your codebase for semantic search", style("uneven-ai index").white().bold());
    println!("    {}  — test the brain", style("uneven-ai ask \"hello\"").white().bold());
    println!("    {}        — launch the full autonomous agent", style("uneven-ai start").white().bold());
    println!("    {}      — run a security analysis\n", style("uneven-ai pentest").white().bold());

    Ok(())
}

async fn download_file(url: &str, dest_path: &Path, label: &str) -> Result<()> {
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let client = reqwest::Client::new();
    let res = client.get(url).send().await
        .map_err(|e| anyhow!("Failed to download {}: {}", label, e))?;

    if !res.status().is_success() {
        return Err(anyhow!("Failed to download {}, status code: {}", label, res.status()));
    }

    let total_size = res.content_length().unwrap_or(0);

    let pb = indicatif::ProgressBar::new(total_size);
    pb.set_style(
        indicatif::ProgressStyle::default_bar()
            .template("{spinner:.green} [{elapsed_precise}] [{wide_bar:.cyan/blue}] {bytes}/{total_bytes} ({eta})")?
            .progress_chars("#>-")
    );
    pb.set_message(format!("Downloading {}", label));

    let mut file = fs::File::create(dest_path)?;
    let mut stream = res.bytes_stream();

    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| anyhow!("Error while downloading chunk: {}", e))?;
        file.write_all(&chunk)?;
        let new_pos = std::cmp::min(pb.position() + chunk.len() as u64, total_size);
        pb.set_position(new_pos);
    }

    pb.finish_with_message(format!("Downloaded {}", label));
    Ok(())
}
