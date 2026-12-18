use super::config::{
    resolve_server_for_file, resolve_workspace_root, LspServerSpec,
};
use crate::UnevenError;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdout, Command};
use tokio::sync::{mpsc, oneshot, watch, Mutex, OnceCell, Semaphore};

type SessionKey = (PathBuf, String);
type LspSessionMap = HashMap<SessionKey, Arc<OnceCell<Arc<LspClient>>>>;
type IndexingTokensMap = HashMap<String, HashSet<(u64, String)>>;
type IndexingWatchPair = (watch::Sender<Vec<String>>, watch::Receiver<Vec<String>>);

static LSP_SESSIONS: Lazy<Mutex<LspSessionMap>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
static LSP_INIT_QUEUE: Lazy<Semaphore> = Lazy::new(|| Semaphore::new(1));

static NEXT_SESSION_ID: AtomicU64 = AtomicU64::new(1);
static INDEXING_TOKENS: Lazy<std::sync::Mutex<IndexingTokensMap>> =
    Lazy::new(|| std::sync::Mutex::new(HashMap::new()));
static INDEXING_WATCH: Lazy<IndexingWatchPair> =
    Lazy::new(|| watch::channel(Vec::new()));

fn snapshot_indexing_languages(map: &HashMap<String, HashSet<(u64, String)>>) -> Vec<String> {
    map.iter()
        .filter(|(_, tokens)| !tokens.is_empty())
        .map(|(lang, _)| lang.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

fn set_indexing_token(language_id: &str, session_id: u64, token: String, active: bool) {
    let snapshot = {
        let Ok(mut map) = INDEXING_TOKENS.lock() else {
            return;
        };
        if active {
            map.entry(language_id.to_string())
                .or_default()
                .insert((session_id, token));
        } else if let Some(set) = map.get_mut(language_id) {
            set.remove(&(session_id, token));
            if set.is_empty() {
                map.remove(language_id);
            }
        }
        snapshot_indexing_languages(&map)
    };
    let _ = INDEXING_WATCH.0.send(snapshot);
}

fn clear_session_indexing(language_id: &str, session_id: u64) {
    let snapshot = {
        let Ok(mut map) = INDEXING_TOKENS.lock() else {
            return;
        };
        if let Some(set) = map.get_mut(language_id) {
            set.retain(|(sid, _)| *sid != session_id);
            if set.is_empty() {
                map.remove(language_id);
            }
        }
        snapshot_indexing_languages(&map)
    };
    let _ = INDEXING_WATCH.0.send(snapshot);
}

/// Returns the sorted list of language IDs whose LSP server is currently indexing.
pub fn active_indexing_languages() -> Vec<String> {
    INDEXING_TOKENS
        .lock()
        .map(|m| snapshot_indexing_languages(&m))
        .unwrap_or_default()
}

/// Subscribes to changes in the list of actively indexing LSP language IDs.
pub fn subscribe_indexing() -> watch::Receiver<Vec<String>> {
    INDEXING_WATCH.1.clone()
}

pub struct LspClient {
    _child: Mutex<Child>,
    write_tx: mpsc::UnboundedSender<Vec<u8>>,
    pending: Arc<Mutex<HashMap<i64, oneshot::Sender<Value>>>>,
    next_id: AtomicI64,
    opened_docs: Mutex<HashMap<String, i32>>,
}

fn lsp_err(msg: impl Into<String>) -> UnevenError {
    UnevenError::IoError(std::io::Error::other(msg.into()))
}

fn path_to_file_uri(path: &Path) -> String {
    let abs = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let s = abs.to_string_lossy().replace('\\', "/");
    if s.starts_with('/') {
        format!("file://{}", s)
    } else {
        format!("file:///{}", s)
    }
}

pub fn encode_lsp_message(payload: &Value) -> Vec<u8> {
    let body = payload.to_string();
    format!("Content-Length: {}\r\n\r\n{}", body.len(), body).into_bytes()
}

pub async fn read_lsp_message(reader: &mut BufReader<ChildStdout>) -> Result<Value, UnevenError> {
    let mut content_length: Option<usize> = None;
    loop {
        let mut header_line = String::new();
        let n = reader
            .read_line(&mut header_line)
            .await
            .map_err(|e| lsp_err(format!("LSP read header failed: {}", e)))?;
        if n == 0 {
            return Err(lsp_err("LSP server closed stdout"));
        }
        let trimmed = header_line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some(len_str) = trimmed
            .strip_prefix("Content-Length:")
            .or_else(|| trimmed.strip_prefix("content-length:"))
            && let Ok(len) = len_str.trim().parse::<usize>()
        {
            content_length = Some(len);
        }
    }

    let len = content_length.ok_or_else(|| lsp_err("Missing Content-Length header from LSP"))?;
    let mut buf = vec![0u8; len];
    reader
        .read_exact(&mut buf)
        .await
        .map_err(|e| lsp_err(format!("LSP read body failed: {}", e)))?;
    serde_json::from_slice(&buf).map_err(|e| lsp_err(format!("Invalid LSP JSON: {}", e)))
}

const MAX_LSP_THREADS: usize = 1;

/// Caps LSP child process CPU/memory usage to at most `MAX_LSP_THREADS` (1) thread/core,
/// bounds Cargo/Node memory, and lowers scheduling priority so large repositories never freeze the IDE UI.
pub fn configure_lsp_resource_limits(cmd: &mut Command) {
    let threads_str = MAX_LSP_THREADS.to_string();
    cmd.env("RAYON_NUM_THREADS", &threads_str)
        .env("TOKIO_WORKER_THREADS", &threads_str)
        .env("GOMAXPROCS", &threads_str)
        .env("UV_THREADPOOL_SIZE", &threads_str)
        .env("OMP_NUM_THREADS", &threads_str)
        .env("CARGO_BUILD_JOBS", &threads_str)
        .env("NODE_OPTIONS", "--max-old-space-size=512");

    #[cfg(unix)]
    {
        // SAFETY: Only async-signal-safe libc calls (`setpriority`, `sched_getaffinity`,
        // `sched_setaffinity`) are executed between fork and exec.
        unsafe {
            cmd.pre_exec(|| {
                let _ = libc::setpriority(libc::PRIO_PROCESS, 0, 10);

                #[cfg(target_os = "linux")]
                {
                    let mut current_set: libc::cpu_set_t = std::mem::zeroed();
                    if libc::sched_getaffinity(
                        0,
                        std::mem::size_of::<libc::cpu_set_t>(),
                        &mut current_set,
                    ) == 0
                    {
                        let mut capped_set: libc::cpu_set_t = std::mem::zeroed();
                        let mut kept = 0usize;
                        for cpu in 0..libc::CPU_SETSIZE as usize {
                            if libc::CPU_ISSET(cpu, &current_set) {
                                libc::CPU_SET(cpu, &mut capped_set);
                                kept += 1;
                                if kept >= MAX_LSP_THREADS {
                                    break;
                                }
                            }
                        }
                        if kept > 0 {
                            let _ = libc::sched_setaffinity(
                                0,
                                std::mem::size_of::<libc::cpu_set_t>(),
                                &capped_set,
                            );
                        }
                    }
                }

                Ok(())
            });
        }
    }
}

impl LspClient {
    /// Spawns an LSP process with dedicated async writer and continuous stdout reader tasks.
    pub async fn spawn(workspace_root: &Path, spec: &LspServerSpec) -> Result<Arc<Self>, UnevenError> {
        let session_id = NEXT_SESSION_ID.fetch_add(1, Ordering::Relaxed);
        let lang_id = spec.language_id.clone();
        set_indexing_token(&lang_id, session_id, "__init__".to_string(), true);

        let mut cmd = Command::new(&spec.command);
        cmd.args(&spec.args)
            .current_dir(workspace_root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        configure_lsp_resource_limits(&mut cmd);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                clear_session_indexing(&lang_id, session_id);
                let err = lsp_err(format!("LSP '{}' unavailable: {}", spec.command, e));
                eprintln!("[LSP] {}", err);
                return Err(err);
            }
        };

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| {
                clear_session_indexing(&lang_id, session_id);
                lsp_err("Failed to open LSP stdin")
            })?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| {
                clear_session_indexing(&lang_id, session_id);
                lsp_err("Failed to open LSP stdout")
            })?;

        let (write_tx, mut write_rx) = mpsc::unbounded_channel::<Vec<u8>>();
        let pending: Arc<Mutex<HashMap<i64, oneshot::Sender<Value>>>> =
            Arc::new(Mutex::new(HashMap::new()));

        // Dedicated writer task
        tokio::spawn(async move {
            while let Some(bytes) = write_rx.recv().await {
                if stdin.write_all(&bytes).await.is_err() {
                    break;
                }
                if stdin.flush().await.is_err() {
                    break;
                }
            }
        });

        // Dedicated continuous stdout reader task
        let reader_pending = pending.clone();
        let reader_write_tx = write_tx.clone();
        let session_key = (workspace_root.to_path_buf(), spec.command.clone());
        let reader_lang = lang_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            while let Ok(msg) = read_lsp_message(&mut reader).await {
                let method_opt = msg.get("method").and_then(|m| m.as_str());
                if let Some(id_val) = msg.get("id") {
                    if method_opt.is_none() {
                        if let Some(req_id) = id_val.as_i64() {
                            let tx = reader_pending.lock().await.remove(&req_id);
                            if let Some(sender) = tx {
                                let _ = sender.send(msg);
                            }
                        }
                    } else {
                        // Reply to server-to-client requests so the LSP never blocks
                        let method = method_opt.unwrap_or("");
                        let reply_result = if method == "workspace/configuration" {
                            json!([])
                        } else {
                            Value::Null
                        };
                        let ack = json!({
                            "jsonrpc": "2.0",
                            "id": id_val,
                            "result": reply_result
                        });
                        let _ = reader_write_tx.send(encode_lsp_message(&ack));
                    }
                } else if method_opt == Some("$/progress")
                    && let Some(params) = msg.get("params")
                    && let Some(token_val) = params.get("token")
                    && let Some(kind) = params
                        .get("value")
                        .and_then(|v| v.get("kind"))
                        .and_then(|k| k.as_str())
                {
                    let token = token_val
                        .as_str()
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| token_val.to_string());
                    if kind == "begin" {
                        set_indexing_token(&reader_lang, session_id, token, true);
                    } else if kind == "end" {
                        set_indexing_token(&reader_lang, session_id, token, false);
                    }
                }
            }
            clear_session_indexing(&reader_lang, session_id);
            reader_pending.lock().await.clear();
            LSP_SESSIONS.lock().await.remove(&session_key);
        });

        let client = Arc::new(Self {
            _child: Mutex::new(child),
            write_tx,
            pending,
            next_id: AtomicI64::new(1),
            opened_docs: Mutex::new(HashMap::new()),
        });

        let root_uri = path_to_file_uri(workspace_root);
        let mut init_params = json!({
            "processId": std::process::id(),
            "rootUri": root_uri,
            "capabilities": {
                "window": {
                    "workDoneProgress": true
                },
                "textDocument": {
                    "hover": {
                        "contentFormat": ["markdown", "plaintext"]
                    }
                }
            }
        });
        if spec.language_id == "rust" {
            init_params["initializationOptions"] = json!({
                "numThreads": MAX_LSP_THREADS,
                "checkOnSave": false
            });
        }

        if let Err(e) = client.request("initialize", init_params, 20).await {
            set_indexing_token(&lang_id, session_id, "__init__".to_string(), false);
            return Err(e);
        }
        set_indexing_token(&lang_id, session_id, "__init__".to_string(), false);
        client.notify("initialized", json!({}))?;
        eprintln!("[LSP] initialized '{}' ({})", spec.command, spec.language_id);
        Ok(client)
    }

    pub fn notify(&self, method: &str, params: Value) -> Result<(), UnevenError> {
        let msg = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params
        });
        self.write_tx
            .send(encode_lsp_message(&msg))
            .map_err(|_| lsp_err("LSP writer closed"))
    }

    pub async fn request(
        &self,
        method: &str,
        params: Value,
        timeout_secs: u64,
    ) -> Result<Value, UnevenError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);

        let msg = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params
        });
        if self.write_tx.send(encode_lsp_message(&msg)).is_err() {
            self.pending.lock().await.remove(&id);
            return Err(lsp_err("LSP writer closed"));
        }

        match tokio::time::timeout(Duration::from_secs(timeout_secs), rx).await {
            Ok(Ok(resp)) => Ok(resp),
            Ok(Err(_)) => Err(lsp_err(format!("LSP '{}' channel closed", method))),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(lsp_err(format!("LSP '{}' timed out", method)))
            }
        }
    }

    pub async fn did_open(&self, uri: &str, language_id: &str, content: &str) {
        let mut docs = self.opened_docs.lock().await;
        if docs.contains_key(uri) {
            return;
        }
        docs.insert(uri.to_string(), 1);
        let _ = self.notify(
            "textDocument/didOpen",
            json!({
                "textDocument": {
                    "uri": uri,
                    "languageId": language_id,
                    "version": 1,
                    "text": content
                }
            }),
        );
    }

    pub async fn did_change(&self, uri: &str, language_id: &str, content: &str) {
        let mut docs = self.opened_docs.lock().await;
        if let Some(ver) = docs.get_mut(uri) {
            *ver += 1;
            let version = *ver;
            let _ = self.notify(
                "textDocument/didChange",
                json!({
                    "textDocument": { "uri": uri, "version": version },
                    "contentChanges": [{ "text": content }]
                }),
            );
        } else {
            docs.insert(uri.to_string(), 1);
            let _ = self.notify(
                "textDocument/didOpen",
                json!({
                    "textDocument": {
                        "uri": uri,
                        "languageId": language_id,
                        "version": 1,
                        "text": content
                    }
                }),
            );
        }
    }
}

/// Extracts Markdown text from an LSP `textDocument/hover` response.
pub fn extract_hover_markdown(response: &Value) -> Option<String> {
    let result = response.get("result")?;
    if result.is_null() {
        return None;
    }
    let contents = result.get("contents")?;

    if let Some(s) = contents.as_str() {
        let trimmed = s.trim();
        return (!trimmed.is_empty()).then(|| trimmed.to_string());
    }

    if let Some(obj) = contents.as_object()
        && let Some(val) = obj.get("value").and_then(|v| v.as_str())
    {
        let trimmed = val.trim();
        if trimmed.is_empty() {
            return None;
        }
        if let Some(lang) = obj.get("language").and_then(|l| l.as_str()) {
            return Some(format!("```{}\n{}\n```", lang, trimmed));
        }
        return Some(trimmed.to_string());
    }

    if let Some(arr) = contents.as_array() {
        let mut parts = Vec::new();
        for item in arr {
            if let Some(s) = item.as_str() {
                if !s.trim().is_empty() {
                    parts.push(s.trim().to_string());
                }
            } else if let Some(val) = item.get("value").and_then(|v| v.as_str()) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    if let Some(lang) = item.get("language").and_then(|l| l.as_str()) {
                        parts.push(format!("```{}\n{}\n```", lang, trimmed));
                    } else {
                        parts.push(trimmed.to_string());
                    }
                }
            }
        }
        if !parts.is_empty() {
            return Some(parts.join("\n\n"));
        }
    }

    None
}

async fn wait_for_language_indexing_to_settle(language_id: &str) {
    // Allow brief window for servers that emit `$/progress` right after `initialized`.
    tokio::time::sleep(Duration::from_millis(150)).await;
    if !active_indexing_languages()
        .iter()
        .any(|l| l == language_id)
    {
        return;
    }

    let mut rx = subscribe_indexing();
    let _ = tokio::time::timeout(Duration::from_secs(30), async {
        while rx.borrow().iter().any(|l| l == language_id) {
            if rx.changed().await.is_err() {
                break;
            }
        }
    })
    .await;
}

async fn get_or_init_client(
    file_path: &Path,
    spec: &LspServerSpec,
) -> Result<Arc<LspClient>, UnevenError> {
    let base_dir = file_path.parent().unwrap_or(file_path);
    let ws_root = resolve_workspace_root(base_dir, &spec.language_id);
    let key = (ws_root.clone(), spec.command.clone());

    let cell = {
        let mut sessions = LSP_SESSIONS.lock().await;
        sessions
            .entry(key.clone())
            .or_insert_with(|| Arc::new(OnceCell::new()))
            .clone()
    };

    if let Some(client) = cell.get() {
        return Ok(client.clone());
    }

    let res = cell
        .get_or_try_init(|| async {
            let _permit = LSP_INIT_QUEUE
                .acquire()
                .await
                .map_err(|_| lsp_err("LSP initialization queue closed"))?;
            let client = LspClient::spawn(&ws_root, spec).await?;
            wait_for_language_indexing_to_settle(&spec.language_id).await;
            Ok(client)
        })
        .await;

    match res {
        Ok(client) => Ok(client.clone()),
        Err(e) => {
            eprintln!("[LSP] Failed to initialize '{}': {}", spec.command, e);
            LSP_SESSIONS.lock().await.remove(&key);
            Err(e)
        }
    }
}

/// Pre-warms the primary LSP server when a project is selected/opened.
pub async fn warmup_project(project_dir: &Path) {
    let candidate_file = if project_dir.join("Cargo.toml").is_file() {
        Some(project_dir.join("src/main.rs"))
    } else if project_dir.join("tsconfig.json").is_file() {
        Some(project_dir.join("index.ts"))
    } else if project_dir.join("package.json").is_file() {
        Some(project_dir.join("index.js"))
    } else if project_dir.join("pyproject.toml").is_file() {
        Some(project_dir.join("main.py"))
    } else if project_dir.join("go.mod").is_file() {
        Some(project_dir.join("main.go"))
    } else {
        None
    };

    if let Some(file_path) = candidate_file
        && let Some(spec) = resolve_server_for_file(&file_path)
    {
        let _ = get_or_init_client(&file_path, &spec).await;
    }
}

/// Notifies the LSP server when a file tab is opened in the editor.
pub async fn did_open(file_path: &Path, content: &str) {
    let Some(spec) = resolve_server_for_file(file_path) else {
        return;
    };
    let Ok(client) = get_or_init_client(file_path, &spec).await else {
        return;
    };
    let uri = path_to_file_uri(file_path);
    client.did_open(&uri, &spec.language_id, content).await;
}

/// Notifies the LSP server when an open file's content changes.
pub async fn did_change(file_path: &Path, content: &str) {
    let Some(spec) = resolve_server_for_file(file_path) else {
        return;
    };
    let Ok(client) = get_or_init_client(file_path, &spec).await else {
        return;
    };
    let uri = path_to_file_uri(file_path);
    client.did_change(&uri, &spec.language_id, content).await;
}

/// Queries `textDocument/hover` for `(line, character)` without re-sending document text.
pub async fn hover_at(
    file_path: &Path,
    line: u32,
    character: u32,
) -> Result<Option<String>, UnevenError> {
    let Some(spec) = resolve_server_for_file(file_path) else {
        return Ok(None);
    };
    let Ok(client) = get_or_init_client(file_path, &spec).await else {
        return Ok(None);
    };

    let uri = path_to_file_uri(file_path);
    let params = json!({
        "textDocument": { "uri": uri },
        "position": { "line": line, "character": character }
    });

    match client.request("textDocument/hover", params, 30).await {
        Ok(resp) => Ok(extract_hover_markdown(&resp)),
        Err(e) => {
            eprintln!("[LSP] hover error for '{}': {}", spec.command, e);
            Ok(None)
        }
    }
}

/// Shuts down and clears all active LSP sessions (child processes are killed on drop).
pub async fn shutdown_all() {
    LSP_SESSIONS.lock().await.clear();
    if let Ok(mut map) = INDEXING_TOKENS.lock() {
        map.clear();
        let _ = INDEXING_WATCH.0.send(Vec::new());
    }
}
