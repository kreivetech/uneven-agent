//! Generic stdio JSON-RPC Language Server Protocol (LSP) client and config registry.

pub mod client;
pub mod config;

pub use client::{
    active_indexing_languages, configure_lsp_resource_limits, did_change, did_open,
    extract_hover_markdown, hover_at, shutdown_all, subscribe_indexing, warmup_project, LspClient,
};
pub use config::{
    ensure_default_lsp_config, ensure_default_lsp_config_at, load_lsp_config,
    load_lsp_config_from, resolve_server_for_file, resolve_workspace_root, LspConfigFile,
    LspServerSpec,
};

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn test_default_lsp_config_includes_html_and_css() {
        let cfg = LspConfigFile::default();
        assert!(cfg.servers.contains_key("rs"));
        assert!(cfg.servers.contains_key("ts"));
        assert!(cfg.servers.contains_key("py"));
        assert!(cfg.servers.contains_key("html"));
        assert!(cfg.servers.contains_key("css"));
    }

    #[test]
    fn test_ensure_and_load_lsp_config_roundtrip() {
        let temp = tempdir().unwrap();
        let cfg_path = temp.path().join("lsp.json");
        ensure_default_lsp_config_at(&cfg_path).unwrap();
        assert!(cfg_path.is_file());

        let loaded = load_lsp_config_from(&cfg_path);
        assert_eq!(loaded.servers.get("html").unwrap().language_id, "html");
        assert_eq!(loaded.servers.get("css").unwrap().language_id, "css");
    }

    #[test]
    fn test_resolve_workspace_root_climbs_to_cargo_workspace() {
        let temp = tempdir().unwrap();
        std::fs::write(temp.path().join("Cargo.toml"), "[workspace]\nmembers = [\"sub\"]\n").unwrap();
        let sub = temp.path().join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("Cargo.toml"), "[package]\nname = \"sub\"\n").unwrap();

        assert_eq!(resolve_workspace_root(&sub, "rust"), temp.path());
    }

    #[test]
    fn test_extract_hover_markdown_variants() {
        let markup = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "result": {
                "contents": { "kind": "markdown", "value": "```rust\nfn foo()\n```\nDocs here." }
            }
        });
        assert_eq!(
            extract_hover_markdown(&markup).as_deref(),
            Some("```rust\nfn foo()\n```\nDocs here.")
        );

        let empty = json!({ "jsonrpc": "2.0", "id": 2, "result": null });
        assert!(extract_hover_markdown(&empty).is_none());
    }

    #[tokio::test]
    async fn test_lsp_client_reader_loop_handles_interleaved_notifications() {
        // Spawn a tiny Python mock LSP server that sends notifications + server request before hover response
        let py_script = r#"
import sys, json

def read_msg():
    length = 0
    while True:
        line = sys.stdin.buffer.readline()
        if not line:
            return None
        s = line.decode().strip()
        if s == '':
            break
        if s.lower().startswith('content-length:'):
            length = int(s.split(':', 1)[1].strip())
    body = sys.stdin.buffer.read(length)
    return json.loads(body.decode())

def send_msg(obj):
    raw = json.dumps(obj).encode()
    sys.stdout.buffer.write(f"Content-Length: {len(raw)}\r\n\r\n".encode() + raw)
    sys.stdout.buffer.flush()

while True:
    msg = read_msg()
    if msg is None:
        break
    method = msg.get('method')
    if method == 'initialize':
        send_msg({"jsonrpc": "2.0", "id": msg["id"], "result": {"capabilities": {"hoverProvider": True}}})
    elif method == 'initialized':
        send_msg({"jsonrpc": "2.0", "method": "$/progress", "params": {"token": "idx", "value": {"kind": "begin", "title": "Indexing"}}})
    elif method == 'textDocument/hover':
        send_msg({"jsonrpc": "2.0", "id": 99, "method": "window/workDoneProgress/create", "params": {"token": "t"}})
        ack = read_msg()
        assert ack["id"] == 99
        send_msg({"jsonrpc": "2.0", "method": "$/progress", "params": {"token": "idx", "value": {"kind": "end"}}})
        send_msg({"jsonrpc": "2.0", "id": msg["id"], "result": {"contents": {"kind": "markdown", "value": "mock hover doc"}}})
"#;

        let temp = tempdir().unwrap();
        let spec = LspServerSpec {
            command: "python3".to_string(),
            args: vec!["-u".to_string(), "-c".to_string(), py_script.to_string()],
            language_id: "rust".to_string(),
        };

        let client = LspClient::spawn(temp.path(), &spec).await.unwrap();
        client.did_open("file:///tmp/main.rs", "rust", "fn main() {}").await;
        let resp = client
            .request(
                "textDocument/hover",
                json!({ "textDocument": { "uri": "file:///tmp/main.rs" }, "position": { "line": 0, "character": 3 } }),
                5,
            )
            .await
            .unwrap();
        assert_eq!(extract_hover_markdown(&resp).as_deref(), Some("mock hover doc"));
    }

    #[tokio::test]
    async fn test_configure_lsp_resource_limits_caps_threads_and_affinity() {
        let mut cmd = tokio::process::Command::new("python3");
        cmd.arg("-c").arg(
            "import os; print(os.environ['RAYON_NUM_THREADS'], os.environ['GOMAXPROCS'], len(os.sched_getaffinity(0)))",
        );
        configure_lsp_resource_limits(&mut cmd);
        let output = cmd.output().await.unwrap();
        assert!(output.status.success());
        let stdout = String::from_utf8_lossy(&output.stdout);
        let parts: Vec<&str> = stdout.split_whitespace().collect();
        assert_eq!(parts[0], "1");
        assert_eq!(parts[1], "1");
        #[cfg(target_os = "linux")]
        {
            let cpus: usize = parts[2].parse().unwrap();
            assert!(cpus <= 1);
        }
    }
}
