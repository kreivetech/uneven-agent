use catfive::{string, Validator};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

/// Configuration for an external Language Server (stdio JSON-RPC).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspServerSpec {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    pub language_id: String,
}

/// Global extension-to-LSP mapping persisted in `~/.uneven/config/lsp.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspConfigFile {
    pub servers: BTreeMap<String, LspServerSpec>,
}

impl Default for LspConfigFile {
    fn default() -> Self {
        let mut servers = BTreeMap::new();
        let entries = [
            ("rs", "rust-analyzer", vec![], "rust"),
            ("ts", "typescript-language-server", vec!["--stdio"], "typescript"),
            ("tsx", "typescript-language-server", vec!["--stdio"], "typescriptreact"),
            ("js", "typescript-language-server", vec!["--stdio"], "javascript"),
            ("jsx", "typescript-language-server", vec!["--stdio"], "javascriptreact"),
            ("py", "pyright-langserver", vec!["--stdio"], "python"),
            ("go", "gopls", vec![], "go"),
            ("c", "clangd", vec![], "c"),
            ("cpp", "clangd", vec![], "cpp"),
            ("h", "clangd", vec![], "c"),
            ("hpp", "clangd", vec![], "cpp"),
            ("html", "vscode-html-language-server", vec!["--stdio"], "html"),
            ("htm", "vscode-html-language-server", vec!["--stdio"], "html"),
            ("css", "vscode-css-language-server", vec!["--stdio"], "css"),
            ("scss", "vscode-css-language-server", vec!["--stdio"], "scss"),
            ("json", "vscode-json-language-server", vec!["--stdio"], "json"),
        ];

        for (ext, cmd, args, lang_id) in entries {
            servers.insert(
                ext.to_string(),
                LspServerSpec {
                    command: cmd.to_string(),
                    args: args.into_iter().map(String::from).collect(),
                    language_id: lang_id.to_string(),
                },
            );
        }

        Self { servers }
    }
}

/// Ensures `~/.uneven/config/lsp.json` exists and returns its path.
pub fn ensure_default_lsp_config() -> std::io::Result<PathBuf> {
    let path = crate::infrastructure::utils::paths::global_lsp_config_path();
    ensure_default_lsp_config_at(&path)?;
    Ok(path)
}

/// Idempotently writes a default `lsp.json` at `path` if missing.
pub fn ensure_default_lsp_config_at(path: &Path) -> std::io::Result<()> {
    if path.exists() {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(&LspConfigFile::default())
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    fs::write(path, json)
}

/// Loads `~/.uneven/config/lsp.json`, creating defaults if missing.
pub fn load_lsp_config() -> LspConfigFile {
    let path = crate::infrastructure::utils::paths::global_lsp_config_path();
    let _ = ensure_default_lsp_config_at(&path);
    load_lsp_config_from(&path)
}

/// Loads and validates `LspConfigFile` from `path` using `catfive`.
pub fn load_lsp_config_from(path: &Path) -> LspConfigFile {
    let Ok(raw) = fs::read_to_string(path) else {
        return LspConfigFile::default();
    };
    let Ok(parsed) = serde_json::from_str::<LspConfigFile>(&raw) else {
        return LspConfigFile::default();
    };

    let mut valid_servers = BTreeMap::new();
    for (ext, spec) in parsed.servers {
        let clean_ext = ext.trim().trim_start_matches('.').to_lowercase();
        if string().min(1).validate(&clean_ext).is_ok()
            && string().min(1).validate(spec.command.trim()).is_ok()
            && string().min(1).validate(spec.language_id.trim()).is_ok()
        {
            valid_servers.insert(clean_ext, spec);
        }
    }

    if valid_servers.is_empty() {
        LspConfigFile::default()
    } else {
        LspConfigFile {
            servers: valid_servers,
        }
    }
}

/// Resolves the `LspServerSpec` for a file path based on its extension.
pub fn resolve_server_for_file(file_path: &Path) -> Option<LspServerSpec> {
    let ext = file_path.extension()?.to_str()?.to_lowercase();
    let cfg = load_lsp_config();
    cfg.servers.get(&ext).cloned()
}

/// Resolves the true workspace root for a given project directory and language server
/// (e.g. climbing to the Cargo `[workspace]` root for `rust-analyzer`).
pub fn resolve_workspace_root(project_dir: &Path, language_id: &str) -> PathBuf {
    let mut current = Some(project_dir);
    if language_id == "rust" {
        while let Some(dir) = current {
            let cargo_toml = dir.join("Cargo.toml");
            if cargo_toml.is_file()
                && let Ok(text) = fs::read_to_string(&cargo_toml)
                && text.contains("[workspace]")
            {
                return dir.to_path_buf();
            }
            current = dir.parent();
        }
    } else {
        let markers = ["package.json", "tsconfig.json", "pyproject.toml", "go.mod"];
        while let Some(dir) = current {
            if markers.iter().any(|m| dir.join(m).is_file()) {
                return dir.to_path_buf();
            }
            current = dir.parent();
        }
    }
    project_dir.to_path_buf()
}
