//! Web content loader/scraper using reqwest and regex-based HTML cleaning
//! to convert web pages into readable text/markdown for indexing.

use std::collections::HashMap;
use std::time::Duration;
use reqwest::Client;
use regex::Regex;
use crate::UnevenError;
use once_cell::sync::Lazy;

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone)]
pub struct WebDocument {
    pub id: String,
    pub url: String,
    pub content: String,
    pub title: String,
    pub metadata: HashMap<String, String>,
}

pub struct WebScraper {
    client: Client,
    user_agent: String,
}

impl Default for WebScraper {
    fn default() -> Self {
        Self::new()
    }
}

impl WebScraper {
    pub fn new() -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| Client::new());
        WebScraper {
            client,
            user_agent: "Uneven Bot 1.0 (+https://github.com/uneven-agent/uneven-llm)".to_string(),
        }
    }

    pub async fn fetch_url(&self, url: &str) -> Result<WebDocument, UnevenError> {
        let parsed = reqwest::Url::parse(url)
            .map_err(|e| UnevenError::KnowledgeError(format!("Invalid URL: {e}")))?;
        
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(UnevenError::KnowledgeError(format!(
                "[UE-06000002] Unsupported URL scheme \"{}\" — only http:// and https:// can be fetched. \
                Database URLs ({}//) belong in the \"db\" config section, not \"urls\".",
                parsed.scheme(),
                parsed.scheme()
            )));
        }

        let mut html = String::new();
        let mut content_type = String::new();
        let mut success = false;

        for retry in 0..=2 {
            match self.client.get(url)
                .header("User-Agent", &self.user_agent)
                .send()
                .await 
            {
                Ok(resp) => {
                    if !resp.status().is_success() {
                        if retry == 2 {
                            return Err(UnevenError::KnowledgeError(format!(
                                "[UE-06000003] HTTP {}: {}", resp.status().as_u16(), resp.status().canonical_reason().unwrap_or("Unknown")
                            )));
                        }
                    } else {
                        content_type = resp.headers().get("content-type")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        html = resp.text().await
                            .map_err(|e| UnevenError::KnowledgeError(format!("Failed to read response text: {e}")))?;
                        success = true;
                        break;
                    }
                }
                Err(e) => {
                    if retry == 2 {
                        return Err(UnevenError::KnowledgeError(format!(
                            "[UE-06000001] Web scrape failed for {url}: {e}"
                        )));
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }

        if !success {
            return Err(UnevenError::KnowledgeError(format!("Failed to fetch URL {url} after retries")));
        }

        let title = extract_title(&html);
        let content = extract_content(&html, &content_type);

        let mut metadata = HashMap::new();
        metadata.insert("source".to_string(), "web".to_string());
        metadata.insert("url".to_string(), url.to_string());
        metadata.insert("content_type".to_string(), content_type);
        metadata.insert("fetched_at".to_string(), chrono::Utc::now().to_rfc3339());
        metadata.insert("doc_type".to_string(), "web".to_string());

        Ok(WebDocument {
            id: url_to_id(url),
            url: url.to_string(),
            content,
            title,
            metadata,
        })
    }

    pub async fn fetch_multiple(&self, urls: &[String]) -> Vec<WebDocument> {
        let mut docs = Vec::new();
        let concurrency = 10;
        for chunk in urls.chunks(concurrency) {
            let mut futures = Vec::new();
            for url in chunk {
                futures.push(self.fetch_url(url));
            }
            let results = futures::future::join_all(futures).await;
            for (url, result) in chunk.iter().zip(results) {
                match result {
                    Ok(doc) => docs.push(doc),
                    Err(e) => tracing::warn!("Web: Error fetching {}: {}", url, e),
                }
            }
        }
        docs
    }
}

pub fn fnv1a32(str: &str) -> u32 {
    let mut h: u32 = 0x811c9dc5;
    for &code_unit in &str.encode_utf16().collect::<Vec<u16>>() {
        h ^= code_unit as u32;
        h = h.wrapping_mul(0x01000193);
    }
    h
}

pub fn url_to_id(url_str: &str) -> String {
    if let Ok(url_obj) = reqwest::Url::parse(url_str) {
        let hostname = url_obj.host_str().unwrap_or("").replace('.', "_");
        let path = url_obj.path();
        let re_non_alphanumeric = Regex::new(r"[^a-zA-Z0-9]").unwrap();
        let safe_path = re_non_alphanumeric.replace_all(path, "_");
        let hash = fnv1a32(url_str);
        let id = format!("web_{}_{}_{}", hostname, safe_path, hash);
        if id.len() > 100 {
            id[..100].to_string()
        } else {
            id
        }
    } else {
        let re_non_alphanumeric = Regex::new(r"[^a-zA-Z0-9]").unwrap();
        let safe_url = re_non_alphanumeric.replace_all(url_str, "_");
        let id = format!("web_{}", safe_url);
        if id.len() > 100 {
            id[..100].to_string()
        } else {
            id
        }
    }
}

fn extract_title(html: &str) -> String {
    static RE_TITLE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<title[^>]*>([^<]+)</title>"#).unwrap());
    static RE_H1: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<h1[^>]*>([^<]+)</h1>"#).unwrap());

    if let Some(caps) = RE_TITLE.captures(html) {
        if let Some(m) = caps.get(1) {
            let t = m.as_str().trim();
            if t.len() > 200 {
                return t[..200].to_string();
            } else {
                return t.to_string();
            }
        }
    }

    if let Some(caps) = RE_H1.captures(html) {
        if let Some(m) = caps.get(1) {
            let t = m.as_str().trim();
            if t.len() > 200 {
                return t[..200].to_string();
            } else {
                return t.to_string();
            }
        }
    }

    "Untitled".to_string()
}

fn extract_content(html: &str, content_type: &str) -> String {
    if content_type.contains("application/json") {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(html) {
            if let Ok(formatted) = serde_json::to_string_pretty(&json) {
                return formatted;
            }
        }
        return html.to_string();
    }

    static RE_SCRIPT: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<script[^>]*>[\s\S]*?</script>"#).unwrap());
    static RE_STYLE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<style[^>]*>[\s\S]*?</style>"#).unwrap());
    static RE_NAV: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<nav[^>]*>[\s\S]*?</nav>"#).unwrap());
    static RE_FOOTER: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<footer[^>]*>[\s\S]*?</footer>"#).unwrap());
    static RE_MAIN: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<main[^>]*>([\s\S]*?)</main>"#).unwrap());
    static RE_ARTICLE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<article[^>]*>([\s\S]*?)</article>"#).unwrap());
    static RE_H: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<h([1-6])[^>]*>([\s\S]*?)</h[1-6]>"#).unwrap());
    static RE_P: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<p[^>]*>([\s\S]*?)</p>"#).unwrap());
    static RE_BR: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<br\s*/?>"#).unwrap());
    static RE_A: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<a[^>]*href=["']([^"']*?)["'][^>]*>([\s\S]*?)</a>"#).unwrap());
    static RE_LI: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)<li[^>]*>([\s\S]*?)</li>"#).unwrap());
    static RE_TAGS: Lazy<Regex> = Lazy::new(|| Regex::new(r#"<[^>]+>"#).unwrap());
    static RE_MULTINLINE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"\n\n\n+"#).unwrap());

    let mut text = RE_SCRIPT.replace_all(html, "").into_owned();
    text = RE_STYLE.replace_all(&text, "").into_owned();
    text = RE_NAV.replace_all(&text, "").into_owned();
    text = RE_FOOTER.replace_all(&text, "").into_owned();

    if let Some(caps) = RE_MAIN.captures(&text) {
        text = caps.get(1).map(|m| m.as_str()).unwrap_or("").to_string();
    } else if let Some(caps) = RE_ARTICLE.captures(&text) {
        text = caps.get(1).map(|m| m.as_str()).unwrap_or("").to_string();
    }

    text = RE_H.replace_all(&text, "\n## $2\n").into_owned();
    text = RE_P.replace_all(&text, "\n$1\n").into_owned();
    text = RE_BR.replace_all(&text, "\n").into_owned();
    text = RE_A.replace_all(&text, "$2 ($1)").into_owned();
    text = RE_LI.replace_all(&text, "- $1\n").into_owned();
    text = RE_TAGS.replace_all(&text, "").into_owned();

    // Replace HTML entities
    text = text
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");

    text = RE_MULTINLINE.replace_all(&text, "\n\n").into_owned();
    text = text.trim().to_string();

    if text.len() > 50000 {
        text[..50000].to_string()
    } else {
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fnv1a32() {
        assert_eq!(fnv1a32("hello"), 1335831723);
        assert_eq!(fnv1a32("https://google.com/path"), 2236989232);
    }

    #[test]
    fn test_url_to_id() {
        let id = url_to_id("https://google.com/search?q=test");
        assert!(id.starts_with("web_google_com__search_"));
    }

    #[test]
    fn test_extract_title() {
        let html = "<html><head><title>My Awesome Page</title></head><body></body></html>";
        assert_eq!(extract_title(html), "My Awesome Page");

        let html_no_title = "<html><body><h1>Page H1</h1></body></html>";
        assert_eq!(extract_title(html_no_title), "Page H1");
    }

    #[test]
    fn test_extract_content() {
        let html = r#"
            <html>
                <head><style>body { color: red; }</style></head>
                <body>
                    <nav>Link 1 | Link 2</nav>
                    <main>
                        <h1>Welcome</h1>
                        <p>This is a <b>paragraph</b> with <a href="/test">link</a>.</p>
                        <ul>
                            <li>Item 1</li>
                        </ul>
                    </main>
                    <footer>Copyright 2026</footer>
                </body>
            </html>
        "#;
        let content = extract_content(html, "text/html");
        assert!(content.contains("## Welcome"));
        assert!(content.contains("This is a paragraph with link (/test)."));
        assert!(content.contains("- Item 1"));
        assert!(!content.contains("Link 1 | Link 2"));
        assert!(!content.contains("Copyright 2026"));
    }
}
