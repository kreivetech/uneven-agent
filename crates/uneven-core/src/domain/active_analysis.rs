use serde::{Deserialize, Serialize};
use crate::domain::common::{Severity, Logger, SecurityContext};

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PortDef {
    pub port: u16,
    pub service: String,
    pub dangerous: bool,
    pub severity: Severity,
    pub cvss: f32,
    pub message: String,
    pub recommendation: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RequiredHeader {
    pub header: String,
    pub key: String,
    pub severity: Severity,
    pub cvss: f32,
    pub static_keyword: Option<String>,
    pub message_template: Option<String>,
    pub recommendation: String,
}

impl RequiredHeader {
    pub fn build_message(&self, host: &str) -> String {
        if let Some(ref template) = self.message_template {
            template.replace("{host}", host).replace("{header}", &self.header)
        } else {
            format!("Missing security header '{}' on host '{}'", self.header, host)
        }
    }
}

pub trait ActiveCtx: Send + Sync {
    fn logger(&self) -> &dyn Logger;
    fn context(&self) -> &SecurityContext;
    fn audit_log(&self) -> &[String];
    fn audit(&mut self, msg: &str);
    fn flush_audit_log(&mut self) -> futures::future::BoxFuture<'_, Result<(), crate::domain::error::UnevenError>>;
}
