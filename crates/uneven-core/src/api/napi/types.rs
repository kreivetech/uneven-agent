use napi_derive::napi;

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
