use anyhow::Result;
use console::style;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use serde::{Deserialize, Serialize};

use uneven_core::infrastructure::config::loader;
use uneven_core::domain::config::RemoteShellConfig;
use crate::commands::license;

#[derive(Debug, Serialize, Deserialize)]
pub struct RemoteShellResult {
    pub action: String,
    pub message: String,
    pub output: String,
    pub status: String,
}

struct ClassifiedIntent {
    action: String,
    args: Vec<String>,
    is_async: bool,
}

pub async fn run() -> Result<()> {
    license::require_team()?;
    let root = loader::find_project_root(None);
    let config = loader::load_config(&root)?;

    let shell_config = match config.remote_shell {
        Some(c) => c,
        None => {
            eprintln!("{}", style("\n  ✗ remoteShell is not configured in uneven.config.ts\n").red());
            println!("{}", style("  Add a remoteShell section to your config:\n").dim());
            println!("{}", style("  remoteShell: {\n    port: 4242,\n    secret: 'your-secret-token'\n  }").cyan());
            std::process::exit(1);
        }
    };

    run_server(shell_config).await
}

fn extract_file_path(input: &str) -> Option<String> {
    let re = regex::Regex::new(r"(?:^|\s)((?:\.{1,2}/)?(?:[\w.-]+/)*[\w.-]+\.[\w]{1,6})(?:\s|$|[?!,.])").ok()?;
    re.captures(input).map(|c| c[1].to_string())
}

fn looks_like_question(input: &str) -> bool {
    let trimmed = input.trim();
    if trimmed.ends_with('?') {
        return true;
    }
    let starters = [
        "what ", "how ", "why ", "when ", "where ", "who ", "which ", "is ", "are ", "does ",
        "do ", "can ", "could ", "should ", "would ", "will ",
        "o que ", "como ", "por que ", "porque ", "quando ", "onde ", "quem ", "qual ", "quais ",
        "é ", "são ", "será ", "existe ", "tem ", "há ",
        "qué ", "cómo ", "por qué ", "cuándo ", "dónde ", "quién ", "cuál ",
    ];
    let low = trimmed.to_lowercase();
    starters.iter().any(|s| low.starts_with(s))
}

fn classify_intent(raw: &str) -> ClassifiedIntent {
    let input = raw.trim();
    let low = input.to_lowercase();
    let first = low.split_whitespace().next().unwrap_or("");

    if ["exit", "quit", "bye"].iter().any(|w| low.contains(w)) {
        return ClassifiedIntent { action: "exit".to_string(), args: vec![], is_async: false };
    }
    if low.contains("help") {
        return ClassifiedIntent { action: "help".to_string(), args: vec![], is_async: false };
    }
    if low.contains("log") {
        return ClassifiedIntent { action: "log".to_string(), args: vec![], is_async: false };
    }
    if low.contains("undo") {
        return ClassifiedIntent { action: "undo".to_string(), args: vec![], is_async: false };
    }

    if first == "index" {
        return ClassifiedIntent { action: "index".to_string(), args: vec![], is_async: false };
    }
    if first == "scan" {
        return ClassifiedIntent { action: "scan".to_string(), args: vec![], is_async: false };
    }
    if first == "watch" {
        return ClassifiedIntent { action: "watch".to_string(), args: vec![], is_async: true };
    }

    if first == "review" {
        let mut args = vec![];
        let hash_re = regex::Regex::new(r"\b([0-9a-f]{7,40})\b").unwrap();
        let from_re = regex::Regex::new(r"\b(main|master|HEAD~\d+|HEAD\^\d*)\b").unwrap();
        if let Some(cap) = hash_re.captures(input) {
            args.push("--commit".to_string());
            args.push(cap[1].to_string());
        } else if let Some(cap) = from_re.captures(input) {
            args.push("--from".to_string());
            args.push(cap[1].to_string());
        }
        if low.contains("staged") {
            args.push("--staged".to_string());
        }
        return ClassifiedIntent { action: "review".to_string(), args, is_async: false };
    }

    if first == "docs" {
        let mut args = vec![];
        if let Some(file) = extract_file_path(input) {
            args.push(file);
        }
        return ClassifiedIntent { action: "docs".to_string(), args, is_async: false };
    }

    if first == "explain" {
        let mut args = vec![];
        if let Some(file) = extract_file_path(input) {
            args.push(file);
        }
        return ClassifiedIntent { action: "explain".to_string(), args, is_async: false };
    }

    if let Some(file) = extract_file_path(input) {
        if input == file {
            return ClassifiedIntent { action: "explain".to_string(), args: vec![file], is_async: false };
        }
    }

    if looks_like_question(input) {
        return ClassifiedIntent { action: "ask".to_string(), args: vec![input.to_string()], is_async: false };
    }

    ClassifiedIntent { action: "askf".to_string(), args: vec![input.to_string()], is_async: true }
}

async fn execute_intent(intent: ClassifiedIntent) -> RemoteShellResult {
    let exe = match std::env::current_exe() {
        Ok(e) => e,
        Err(e) => {
            return RemoteShellResult {
                action: intent.action,
                message: "Failed to locate executable".to_string(),
                output: e.to_string(),
                status: "error".to_string(),
            };
        }
    };

    let mut args = vec![];
    args.push(intent.action.clone());
    args.extend(intent.args);

    if intent.is_async {
        let mut cmd = std::process::Command::new(&exe);
        cmd.args(&args);
        cmd.stdin(std::process::Stdio::null());
        cmd.stdout(std::process::Stdio::null());
        cmd.stderr(std::process::Stdio::null());
        
        #[cfg(unix)]
        unsafe {
            use std::os::unix::process::CommandExt;
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        
        match cmd.spawn() {
            Ok(_) => RemoteShellResult {
                action: intent.action.clone(),
                message: format!("Command '{}' started in the background.", intent.action),
                output: String::new(),
                status: "async".to_string(),
            },
            Err(e) => RemoteShellResult {
                action: intent.action,
                message: "Failed to spawn command in background".to_string(),
                output: e.to_string(),
                status: "error".to_string(),
            }
        }
    } else {
        let mut cmd = std::process::Command::new(&exe);
        cmd.args(&args);
        match cmd.output() {
            Ok(output) => {
                let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                let combined = if stderr.is_empty() {
                    stdout
                } else if stdout.is_empty() {
                    stderr
                } else {
                    format!("{}\n{}", stdout, stderr)
                };
                
                let success = output.status.success();
                RemoteShellResult {
                    action: intent.action.clone(),
                    message: format!("Command '{}' completed.", intent.action),
                    output: combined,
                    status: if success { "ok".to_string() } else { "error".to_string() },
                }
            }
            Err(e) => RemoteShellResult {
                action: intent.action,
                message: "Failed to execute command".to_string(),
                output: e.to_string(),
                status: "error".to_string(),
            }
        }
    }
}

pub async fn run_server(config: RemoteShellConfig) -> Result<()> {
    let port = config.port;
    let secret = config.secret.clone();
    let allowed_origins = config.cors.as_ref().and_then(|c| c.allowed_origins.clone());

    if config.https.is_some() {
        println!("{}", style("  ⚠ TLS/HTTPS configured. HTTPS server is only supported in TS version. Starting in HTTP mode...").yellow());
    }

    let addr = format!("0.0.0.0:{}", port);
    let listener = TcpListener::bind(&addr).await?;

    println!("\n  ┌─────────────────────────────────────────────────┐");
    println!("  │  ◈  UNEVEN REMOTE SHELL                         │");
    println!("  │  Listening for messages from external tools     │");
    println!("  └─────────────────────────────────────────────────┘\n");
    println!("  {} Server running on http://{}", style("✓").green().bold(), addr);
    println!("  {} Endpoints:", style("◈").dim());
    println!("    {} POST /message    {}", style("POST").cyan(), style("{ \"text\": \"index my project\" }").dim());
    println!("    {} GET  /health     {}", style("GET ").cyan(), style("→ { \"status\": \"ok\", \"version\": \"...\" }").dim());
    
    if secret.is_some() {
        println!("  {} Auth required: Authorization: Bearer <secret>", style("🔒").yellow());
    }
    println!("  Press Ctrl+C to stop.\n");

    let rate_limit_map = Arc::new(Mutex::new(HashMap::<String, Vec<Instant>>::new()));
    let limit_rpm = config.rate_limit.as_ref().and_then(|r| r.requests_per_minute).unwrap_or(60);

    loop {
        let (mut stream, _) = match listener.accept().await {
            Ok(val) => val,
            Err(_) => continue,
        };

        let secret_clone = secret.clone();
        let origins_clone = allowed_origins.clone();
        let rate_limit_map_clone = rate_limit_map.clone();

        tokio::spawn(async move {
            let mut buf = [0; 4096];
            let mut request_bytes = Vec::new();
            
            // Read until headers end
            loop {
                let n = match stream.read(&mut buf).await {
                    Ok(n) if n > 0 => n,
                    _ => return,
                };
                request_bytes.extend_from_slice(&buf[..n]);
                if request_bytes.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
                if request_bytes.len() > 16384 {
                    // Limit headers size
                    return;
                }
            }

            let request_str = String::from_utf8_lossy(&request_bytes);
            let mut lines = request_str.lines();
            
            let request_line = match lines.next() {
                Some(line) => line,
                None => return,
            };

            let parts: Vec<&str> = request_line.split_whitespace().collect();
            if parts.len() < 3 {
                return;
            }
            let method = parts[0];
            let path = parts[1];

            // Parse headers
            let mut headers = HashMap::new();
            for line in lines {
                if line.is_empty() {
                    break;
                }
                let header_parts: Vec<&str> = line.splitn(2, ':').collect();
                if header_parts.len() == 2 {
                    headers.insert(
                        header_parts[0].trim().to_lowercase(),
                        header_parts[1].trim().to_string(),
                    );
                }
            }

            // CORS verification
            if let Some(ref origins) = origins_clone {
                if let Some(origin) = headers.get("origin") {
                    if !origins.contains(origin) {
                        let res = "HTTP/1.1 403 Forbidden\r\nContent-Length: 22\r\n\r\n{\"error\":\"Forbidden\"}";
                        let _ = stream.write_all(res.as_bytes()).await;
                        return;
                    }
                }
            }

            // Authentication
            if let Some(ref sec) = secret_clone {
                let auth_header = headers.get("authorization").cloned().unwrap_or_default();
                let provided = auth_header.replace("Bearer ", "");
                if provided != *sec {
                    let res = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 25\r\n\r\n{\"error\":\"Unauthorized\"}";
                    let _ = stream.write_all(res.as_bytes()).await;
                    return;
                }
            }

            // GET /health
            if method == "GET" && path == "/health" {
                let body = "{\"status\":\"ok\",\"version\":\"1.12.0\"}";
                let res = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(res.as_bytes()).await;
                return;
            }

            // POST /message
            if method == "POST" && path == "/message" {
                let session_id = headers.get("x-session-id").cloned().unwrap_or_else(|| "default".to_string());

                // Rate limiting
                let is_limited = {
                    let mut map = rate_limit_map_clone.lock().unwrap();
                    let now = Instant::now();
                    let timestamps = map.entry(session_id.clone()).or_default();
                    timestamps.retain(|t| now.duration_since(*t) < Duration::from_secs(60));
                    if timestamps.len() >= limit_rpm as usize {
                        true
                    } else {
                        timestamps.push(now);
                        false
                    }
                };

                if is_limited {
                    let body = "{\"error\":\"Too Many Requests\"}";
                    let res = format!(
                        "HTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(res.as_bytes()).await;
                    return;
                }

                // Get Content-Length
                let content_length = headers
                    .get("content-length")
                    .and_then(|l| l.parse::<usize>().ok())
                    .unwrap_or(0);

                if content_length > 65536 {
                    let res = "HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\n\r\n";
                    let _ = stream.write_all(res.as_bytes()).await;
                    return;
                }

                // Read request body
                let header_end_idx = request_str.find("\r\n\r\n").unwrap() + 4;
                let mut body_bytes = request_bytes[header_end_idx..].to_vec();
                while body_bytes.len() < content_length {
                    let n = match stream.read(&mut buf).await {
                        Ok(n) if n > 0 => n,
                        _ => break,
                    };
                    body_bytes.extend_from_slice(&buf[..n]);
                }

                let body_str = String::from_utf8_lossy(&body_bytes[..content_length.min(body_bytes.len())]);
                let parsed: serde_json::Value = match serde_json::from_str(&body_str) {
                    Ok(val) => val,
                    Err(_) => {
                        let res = "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n";
                        let _ = stream.write_all(res.as_bytes()).await;
                        return;
                    }
                };

                let text = parsed.get("text").and_then(|t| t.as_str()).unwrap_or("").trim();
                if text.is_empty() {
                    let res = "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n";
                    let _ = stream.write_all(res.as_bytes()).await;
                    return;
                }

                let intent = classify_intent(text);
                let result = execute_intent(intent).await;
                
                let response_body = match serde_json::to_string(&result) {
                    Ok(body) => body,
                    Err(_) => "{\"error\":\"Internal Server Error\"}".to_string(),
                };

                let res = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    response_body.len(),
                    response_body
                );
                let _ = stream.write_all(res.as_bytes()).await;
                return;
            }

            let res = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
            let _ = stream.write_all(res.as_bytes()).await;
        });
    }
}

