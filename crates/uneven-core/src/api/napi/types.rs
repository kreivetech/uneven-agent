use napi_derive::napi;

#[napi(object)]
pub struct NapiColumnInfo {
    pub name: String,
    pub r#type: String,
    pub nullable: bool,
}

#[napi(object)]
pub struct NapiTableSchema {
    pub name: String,
    pub columns: Vec<NapiColumnInfo>,
    pub row_count: Option<i64>,
    pub samples_json: Option<String>,
}

#[napi(object)]
pub struct NapiRetrievalResult {
    pub documents: Vec<String>,
    pub scores: Vec<f64>,
}

#[napi(object)]
pub struct EngineInfo {
    pub version: String,
    pub platform: String,
}

#[napi(object)]
pub struct NapiSecurityFinding {
    pub severity: String,
    pub finding_type: String,
    pub file: Option<String>,
    pub line: Option<u32>,
    pub description: String,
    pub recommendation: String,
    pub cvss: Option<f64>,
    pub match_content: Option<String>,
}
