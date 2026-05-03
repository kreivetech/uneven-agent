use crate::UnevenError;
use std::path::Path;
use calamine::{Reader, Xlsx, RangeDeserializerBuilder};
use pdf_extract::extract_text;
use std::io::Cursor;

pub struct DocumentLoader;

impl DocumentLoader {
    pub fn new() -> Self {
        DocumentLoader
    }

    pub async fn load_csv(&self, path: &Path) -> Result<String, UnevenError> {
        let path = path.to_path_buf();
        tokio::task::spawn_blocking(move || {
            let mut reader = csv::Reader::from_path(&path)
                .map_err(|e| UnevenError::KnowledgeError(format!("CSV error: {}", e)))?;
            
            let mut markdown = String::new();
            let headers = reader.headers()
                .map_err(|e| UnevenError::KnowledgeError(format!("CSV headers error: {}", e)))?
                .clone();

            markdown.push_str("| ");
            markdown.push_str(&headers.iter().collect::<Vec<_>>().join(" | "));
            markdown.push_str(" |\n");

            markdown.push_str("| ");
            markdown.push_str(&headers.iter().map(|_| "---").collect::<Vec<_>>().join(" | "));
            markdown.push_str(" |\n");

            let mut count = 0;
            for result in reader.records().take(800) {
                let record = result.map_err(|e| UnevenError::KnowledgeError(format!("CSV record error: {}", e)))?;
                markdown.push_str("| ");
                markdown.push_str(&record.iter().collect::<Vec<_>>().join(" | "));
                markdown.push_str(" |\n");
                count += 1;
            }

            Ok(markdown)
        }).await.map_err(|e| UnevenError::KnowledgeError(format!("Task failed: {e}")))?
    }

    pub async fn load_excel(&self, path: &Path) -> Result<String, UnevenError> {
        let path = path.to_path_buf();
        tokio::task::spawn_blocking(move || {
            let mut workbook: Xlsx<_> = calamine::open_workbook(&path)
                .map_err(|e| UnevenError::KnowledgeError(format!("Excel error: {}", e)))?;
            
            let mut markdown = String::new();
            let sheet_names = workbook.sheet_names().to_vec();

            for name in sheet_names {
                if let Ok(range) = workbook.worksheet_range(&name) {
                    markdown.push_str(&format!("## Sheet: {}\n\n", name));
                    
                    let mut rows = range.rows().take(800);
                    if let Some(header_row) = rows.next() {
                        markdown.push_str("| ");
                        markdown.push_str(&header_row.iter().map(|c| c.to_string()).collect::<Vec<_>>().join(" | "));
                        markdown.push_str(" |\n");

                        markdown.push_str("| ");
                        markdown.push_str(&header_row.iter().map(|_| "---").collect::<Vec<_>>().join(" | "));
                        markdown.push_str(" |\n");
                    }

                    for row in rows {
                        markdown.push_str("| ");
                        markdown.push_str(&row.iter().map(|c| c.to_string()).collect::<Vec<_>>().join(" | "));
                        markdown.push_str(" |\n");
                    }
                    markdown.push_str("\n");
                }
            }

            Ok(markdown)
        }).await.map_err(|e| UnevenError::KnowledgeError(format!("Task failed: {e}")))?
    }

    pub async fn load_pdf(&self, path: &Path) -> Result<String, UnevenError> {
        let path = path.to_path_buf();
        tokio::task::spawn_blocking(move || {
            let content = extract_text(&path)
                .map_err(|e| UnevenError::KnowledgeError(format!("PDF error: {}", e)))?;
            
            Ok(format!("## PDF Document: {:?}\n\n{}", path.file_name().unwrap_or_default(), content))
        }).await.map_err(|e| UnevenError::KnowledgeError(format!("Task failed: {e}")))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::NamedTempFile;

    #[tokio::test]
    async fn test_load_csv() {
        let mut file = NamedTempFile::new().unwrap();
        writeln!(file, "name,age\nAlice,30\nBob,25").unwrap();
        
        let loader = DocumentLoader::new();
        let markdown = loader.load_csv(file.path()).await.unwrap();
        
        assert!(markdown.contains("| name | age |"));
        assert!(markdown.contains("| Alice | 30 |"));
        assert!(markdown.contains("| Bob | 25 |"));
    }

    #[tokio::test]
    async fn test_load_missing_file() {
        let loader = DocumentLoader::new();
        let result = loader.load_csv(Path::new("missing.csv")).await;
        assert!(result.is_err());
    }
}

impl Default for DocumentLoader {
    fn default() -> Self {
        Self::new()
    }
}
