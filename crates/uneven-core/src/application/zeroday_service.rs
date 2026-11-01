use crate::domain::config::UnevenConfig;
use crate::infrastructure::pentester::reviewer::LLMSecurityReviewer;
use crate::infrastructure::pentester::zeroday::run_zeroday_scan as run_native_zeroday_scan;
use crate::infrastructure::pentester::{SecurityFinding, Severity};
use crate::infrastructure::reporting::generate_html_report;
use crate::UnevenError;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::Instant;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct ZerodaySummaryCounts {
    pub critical: usize,
    pub high: usize,
    pub medium: usize,
    pub low: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZerodayResult {
    pub findings: Vec<SecurityFinding>,
    pub summary: ZerodaySummaryCounts,
    pub duration_ms: u128,
    pub scanned_dirs: Vec<String>,
    pub markdown_report_path: Option<String>,
    pub html_report_path: Option<String>,
}

impl ZerodayResult {
    /// Formats the zero-day scan result into clean, friendly Markdown for conversational chat in CLI or IDE.
    pub fn to_chat_summary(&self) -> String {
        let mut out = String::new();
        out.push_str("### ☣️ Snatchy Zero-Day & Taint Analysis\n\n");
        out.push_str(&format!(
            "- **Total Findings**: {}\n- **Duration**: {}ms\n- **Scanned Targets**: `{}`\n\n",
            self.findings.len(),
            self.duration_ms,
            self.scanned_dirs.join(", ")
        ));

        if self.findings.is_empty() {
            out.push_str("✅ **No custom zero-day vulnerability flows, unsafe sinks, or taint anomalies detected.**\nYour codebase is secure against analyzed zero-day patterns.\n");
            return out;
        }

        out.push_str(&format!(
            "**Findings Breakdown:**\n- 🔴 Critical: {}\n- 🟠 High: {}\n- 🟡 Medium: {}\n- 🔵 Low: {}\n\n",
            self.summary.critical, self.summary.high, self.summary.medium, self.summary.low
        ));

        for f in self.findings.iter().take(10) {
            let loc = if let Some(ref file) = f.file {
                if let Some(line) = f.line {
                    format!("{}:{}", file, line)
                } else {
                    file.clone()
                }
            } else {
                "N/A".to_string()
            };

            out.push_str(&format!(
                "- `[{:?}]` `{}` in `{}`: {}\n  *Fix*: {}\n",
                f.severity, f.finding_type, loc, f.description, f.recommendation
            ));
            if let Some(ref note) = f.llm_note {
                out.push_str(&format!("  *AI Audit*: {}\n", note));
            }
        }

        if self.findings.len() > 10 {
            out.push_str(&format!(
                "\n*... and {} more zero-day findings.*\n",
                self.findings.len() - 10
            ));
        }

        if let Some(ref md) = self.markdown_report_path {
            out.push_str(&format!("\n📊 **Markdown Report**: `{}`", md));
        }
        if let Some(ref html) = self.html_report_path {
            out.push_str(&format!("\n🌐 **HTML Report**: `{}`", html));
        }

        out
    }
}

pub struct ZerodayService;

impl ZerodayService {
    /// Executes a complete, decoupled Zero-Day scan:
    /// 1. Resolves directories to scan (CLI override -> config.zeroday.dirs -> "./").
    /// 2. Resolves low CPU mode from config.
    /// 3. Performs Rayon parallel AST pattern matching and taint flow analysis.
    /// 4. Filters false positives using `LLMSecurityReviewer`.
    /// 5. Generates Markdown and HTML reports if requested.
    pub async fn run_zeroday_scan<F>(
        project_root: &Path,
        dir_override: Option<Vec<String>>,
        config: &UnevenConfig,
        generate_reports: bool,
        mut progress_callback: Option<F>,
    ) -> Result<ZerodayResult, UnevenError>
    where
        F: FnMut(&str) + Send + Sync,
    {
        let start_time = Instant::now();

        // 1. Resolve target directories
        let dirs: Vec<String> = if let Some(d) = dir_override {
            d
        } else if let Some(ref zd) = config.zeroday {
            if let Some(ref d) = zd.dirs {
                d.clone()
            } else {
                vec!["./".to_string()]
            }
        } else {
            vec!["./".to_string()]
        };

        // 2. Resolve low cpu mode
        let low_cpu_mode = if let Some(ref zd) = config.zeroday {
            zd.low_cpu_mode.unwrap_or(false)
        } else {
            false
        };

        if let Some(ref mut cb) = progress_callback {
            cb("Running Zero-Day parallel static analysis and taint flow tracing...");
        }

        let dir_refs: Vec<&str> = dirs.iter().map(|s| s.as_str()).collect();
        let findings = run_native_zeroday_scan(project_root, &dir_refs, low_cpu_mode).await?;

        let mut all_findings = findings;

        // 3. Review findings with AI to eliminate false positives
        if !all_findings.is_empty() {
            if let Some(ref mut cb) = progress_callback {
                cb("Reviewing Zero-Day findings with AI to eliminate false positives...");
            }
            let zeroday_brain = config.get_brain_for_command("zeroday");
            let reviewer = LLMSecurityReviewer::new(&zeroday_brain);
            let _ = reviewer.review_findings(&mut all_findings).await;
        }

        let critical = all_findings.iter().filter(|f| f.severity == Severity::Critical).count();
        let high = all_findings.iter().filter(|f| f.severity == Severity::High).count();
        let medium = all_findings.iter().filter(|f| f.severity == Severity::Medium).count();
        let low = all_findings.iter().filter(|f| f.severity == Severity::Low).count();

        let summary = ZerodaySummaryCounts {
            critical,
            high,
            medium,
            low,
        };

        // 4. Generate reports if requested
        let mut markdown_report_path = None;
        let mut html_report_path = None;

        if generate_reports {
            let reports_dir = project_root.join(".uneven").join("reports").join("security");
            let _ = fs::create_dir_all(&reports_dir);

            let target_desc = dirs.join(", ");
            let md_report = build_markdown_report(&all_findings, &project_root.to_string_lossy(), &target_desc);
            let md_path = reports_dir.join("zeroday-report.md");
            if fs::write(&md_path, md_report).is_ok() {
                markdown_report_path = Some(md_path.to_string_lossy().to_string());
            }

            let html_report = build_html_report(&all_findings, &project_root.to_string_lossy(), &target_desc);
            let html_path = reports_dir.join("zeroday-report.html");
            if fs::write(&html_path, html_report).is_ok() {
                html_report_path = Some(html_path.to_string_lossy().to_string());
            }
        }

        let duration_ms = start_time.elapsed().as_millis();

        if let Some(ref mut cb) = progress_callback {
            cb("Zero-Day security analysis completed.");
        }

        Ok(ZerodayResult {
            findings: all_findings,
            summary,
            duration_ms,
            scanned_dirs: dirs,
            markdown_report_path,
            html_report_path,
        })
    }
}

fn build_markdown_report(findings: &[SecurityFinding], project_root: &str, target: &str) -> String {
    let project_name = Path::new(project_root)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("project");
    let date = chrono::Utc::now().to_rfc3339();
    let mut md = format!(
        "# Zero-Day Vulnerability Scan Report: {}\n\n- **Scanned Directories**: {}\n- **Generated At**: {}\n\n---\n\n",
        project_name, target, date
    );

    if findings.is_empty() {
        md.push_str("## ✓ No vulnerabilities or threats found.\n");
    } else {
        md.push_str("## Findings Summary\n\n");
        let critical = findings.iter().filter(|f| f.severity == Severity::Critical).count();
        let high = findings.iter().filter(|f| f.severity == Severity::High).count();
        let medium = findings.iter().filter(|f| f.severity == Severity::Medium).count();
        let low = findings.iter().filter(|f| f.severity == Severity::Low).count();
        md.push_str(&format!(
            "- **Critical**: {}\n- **High**: {}\n- **Medium**: {}\n- **Low**: {}\n\n---\n\n## Details\n\n",
            critical, high, medium, low
        ));

        for f in findings {
            let loc = if let Some(ref file) = f.file {
                if let Some(line) = f.line {
                    format!("{}:{}", file, line)
                } else {
                    file.clone()
                }
            } else {
                "N/A".to_string()
            };

            let mut detail = format!(
                "### [{:?}] {} in `{}`\n- **Description**: {}\n- **Recommendation**: {}\n",
                f.severity,
                f.finding_type,
                loc,
                f.description,
                f.recommendation
            );
            if let Some(ref note) = f.llm_note {
                detail.push_str(&format!("- **AI Audit Note**: {}\n", note));
            }
            detail.push('\n');
            md.push_str(&detail);
        }
    }
    md
}

fn build_html_report(findings: &[SecurityFinding], project_root: &str, target: &str) -> String {
    let project_name = Path::new(project_root)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("project");
    let title = format!("Zero-Day Security Audit - {}", project_name);

    let mut content = format!(
        r#"<header>
    <div>
      <h1>Zero-Day Vulnerability Scan Report: {}</h1>
      <p>Scanned Directories: {}</p>
    </div>
    <div class="meta">
      <span class="badge">Generated by Uneven</span>
    </div>
  </header>
  <div class="container">
    <div class="card">
      <h2>Executive Summary</h2>
      <div class="stats">"#,
        project_name, target
    );

    let critical = findings.iter().filter(|f| f.severity == Severity::Critical).count();
    let high = findings.iter().filter(|f| f.severity == Severity::High).count();
    let medium = findings.iter().filter(|f| f.severity == Severity::Medium).count();
    let low = findings.iter().filter(|f| f.severity == Severity::Low).count();
    content.push_str(&format!(
        r#"<div class="stat"><div class="value">{}</div><div class="label">Critical</div></div>
        <div class="stat"><div class="value">{}</div><div class="label">High</div></div>
        <div class="stat"><div class="value">{}</div><div class="label">Medium</div></div>
        <div class="stat"><div class="value">{}</div><div class="label">Low</div></div>"#,
        critical, high, medium, low
    ));

    content.push_str(
        r#"      </div>
    </div>
    <div class="card">
      <h2>Security Findings Registry</h2>
      <div class="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Severity</th>
              <th>Type</th>
              <th>Location</th>
              <th>Description</th>
              <th>Recommendation</th>
            </tr>
          </thead>
          <tbody>"#
    );

    for f in findings {
        let file_loc = if let Some(ref file) = f.file {
            if let Some(line) = f.line {
                format!("{}:{}", file, line)
            } else {
                file.clone()
            }
        } else {
            "N/A".to_string()
        };

        let desc = if let Some(ref note) = f.llm_note {
            format!("{}<br/><small style=\"color: #6a737d;\"><strong>AI Note:</strong> {}</small>", f.description, note)
        } else {
            f.description.clone()
        };

        content.push_str(&format!(
            r#"<tr>
              <td><strong>{:?}</strong></td>
              <td>{}</td>
              <td><code>{}</code></td>
              <td>{}</td>
              <td>{}</td>
            </tr>"#,
            f.severity, f.finding_type, file_loc, desc, f.recommendation
        ));
    }

    content.push_str(
        r#"          </tbody>
        </table>
      </div>
    </div>
  </div>"#
    );

    generate_html_report(&title, &content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_zeroday_chat_summary() {
        let result = ZerodayResult {
            findings: vec![
                SecurityFinding {
                    severity: Severity::High,
                    finding_type: "taint:command_injection".to_string(),
                    file: Some("src/exec.rs".to_string()),
                    line: Some(42),
                    description: "Unsanitized input propagates to shell execution".to_string(),
                    recommendation: "Use structured argument vector without shell wrapper".to_string(),
                    ..Default::default()
                },
            ],
            summary: ZerodaySummaryCounts {
                critical: 0,
                high: 1,
                medium: 0,
                low: 0,
            },
            duration_ms: 120,
            scanned_dirs: vec!["./src".to_string()],
            markdown_report_path: Some(".uneven/reports/security/zeroday-report.md".to_string()),
            html_report_path: None,
        };

        let summary = result.to_chat_summary();
        assert!(summary.contains("Snatchy Zero-Day & Taint Analysis"));
        assert!(summary.contains("taint:command_injection"));
        assert!(summary.contains("src/exec.rs:42"));
        assert!(summary.contains("High: 1"));
    }
}
