use napi_derive::napi;
use std::collections::HashMap;
use crate::infrastructure::agent::router::ContextRouter;
use crate::infrastructure::PROJECT_ROOT;

#[napi]
pub struct NativeRouter {
    inner: ContextRouter,
}

#[napi]
impl NativeRouter {
    #[napi(constructor)]
    pub fn new() -> napi::Result<Self> {
        let root = PROJECT_ROOT.get()
            .ok_or_else(|| napi::Error::new(napi::Status::GenericFailure, "PROJECT_ROOT not initialized"))?;
        
        Ok(Self {
            inner: ContextRouter::new(root.clone()),
        })
    }

    #[napi]
    pub async fn refresh_graph(&mut self, dirs: Vec<String>) -> napi::Result<()> {
        self.inner.refresh_graph(dirs).await
            .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
    }

    #[napi]
    pub fn route(&self, query: String, limit: u32) -> Vec<String> {
        self.inner.route(&query, limit as usize)
    }
}
