use std::path::{Path, PathBuf};
use ignore::WalkBuilder;
use crate::domain::error::UnevenError;

pub struct ProjectScanner {
    root: PathBuf,
}

impl ProjectScanner {
    pub fn new<P: AsRef<Path>>(root: P) -> Self {
        Self {
            root: root.as_ref().to_path_buf(),
        }
    }

    /// Scans the provided directories (relative to root) and returns a list of relative paths.
    pub fn scan(&self, dirs: Vec<String>) -> Result<Vec<String>, UnevenError> {
        if dirs.is_empty() {
            return Ok(Vec::new());
        }

        let mut files = Vec::new();
        let walker = WalkBuilder::new(&self.root)
            .hidden(false)
            .git_ignore(true)
            .add_custom_ignore_filename(".gitignore")
            .build();

        for result in walker {
            match result {
                Ok(entry) => {
                    if entry.file_type().is_some_and(|ft| ft.is_file()) {
                        if let Ok(rel) = entry.path().strip_prefix(&self.root) {
                            let rel_str = rel.to_string_lossy().to_string();
                            
                            // Check if this file is within one of the requested dirs
                            if dirs.iter().any(|d| {
                                d == "." || d.is_empty() || rel_str.starts_with(d)
                            }) {
                                files.push(rel_str);
                            }
                        }
                    }
                }
                Err(_e) => {
                    // Silent fail for individual file scan warnings to avoid information leakage.
                    // The overall scan will still return a Result.
                }
            }
        }

        files.sort();
        files.dedup();
        Ok(files)
    }

    /// Generates a compact string representation of the project structure for LLM context.
    pub fn generate_map(&self, dirs: Vec<String>, max_files: usize) -> Result<String, UnevenError> {
        let files = self.scan(dirs)?;
        if files.is_empty() {
            return Ok("(No files found in project root)".to_string());
        }

        let total = files.len();
        let list = if total > max_files {
            let mut s = files[..max_files].join("\n");
            s.push_str(&format!("\n... (and {} more files)", total - max_files));
            s
        } else {
            files.join("\n")
        };

        Ok(list)
    }
}

pub fn get_directory_map(root: &str, dirs: Vec<String>, max_files: usize) -> Result<String, UnevenError> {
    let scanner = ProjectScanner::new(root);
    scanner.generate_map(dirs, max_files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use std::fs;

    #[test]
    fn test_scanner_basic() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        
        fs::create_dir(root.join("src")).unwrap();
        fs::write(root.join("src/main.rs"), "fn main() {}").unwrap();
        fs::write(root.join("README.md"), "# Test").unwrap();
        
        let scanner = ProjectScanner::new(root);
        let files = scanner.scan(vec!["src".to_string(), "README.md".to_string()]).unwrap();
        
        assert_eq!(files.len(), 2);
        assert!(files.contains(&"src/main.rs".to_string()));
        assert!(files.contains(&"README.md".to_string()));
    }

    #[test]
    fn test_scanner_gitignore() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        
        fs::write(root.join(".gitignore"), "node_modules/\n*.log").unwrap();
        fs::create_dir(root.join("node_modules")).unwrap();
        fs::write(root.join("node_modules/index.js"), "console.log(1)").unwrap();
        fs::write(root.join("app.log"), "error").unwrap();
        fs::write(root.join("app.rs"), "fn main() {}").unwrap();
        
        let scanner = ProjectScanner::new(root);
        let files = scanner.scan(vec![".".to_string()]).unwrap();
        
        assert!(files.contains(&"app.rs".to_string()));
        assert!(!files.contains(&"node_modules/index.js".to_string()));
        assert!(!files.contains(&"app.log".to_string()));
    }

    #[test]
    fn test_generate_map_truncation() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        
        for i in 1..=5 {
            fs::write(root.join(format!("file{}.txt", i)), "data").unwrap();
        }
        
        let scanner = ProjectScanner::new(root);
        let map = scanner.generate_map(vec![".".to_string()], 2).unwrap();
        
        assert!(map.contains("file1.txt"));
        assert!(map.contains("file2.txt"));
        assert!(map.contains("... (and 3 more files)"));
    }
}
