use napi_derive::napi;
use crate::infrastructure::agent::router::ContextRouter;
use crate::domain::PROJECT_ROOT;
use super::error_utils::to_napi_error;

#[napi]
pub struct NativeRouter {
    inner: ContextRouter,
}

#[napi]
impl NativeRouter {
    #[napi(constructor)]
    pub fn new() -> napi::Result<Self> {
        let root = PROJECT_ROOT.get()
            .ok_or_else(|| to_napi_error("PROJECT_ROOT not initialized", "[UE-01000002]"))?;
        
        Ok(Self {
            inner: ContextRouter::new(root.clone()),
        })
    }

    /// # Safety
    ///
    /// This method is unsafe because it modifies the internal state of the router
    /// asynchronously from the N-API environment.
    #[napi]
    pub async unsafe fn refresh_graph(&mut self, dirs: Vec<String>) -> napi::Result<()> {
        self.inner.refresh_graph(dirs).await
            .map_err(|e| to_napi_error(e, "[UE-06000002]"))
    }

    #[napi]
    pub fn route(&self, query: String, limit: u32) -> Vec<String> {
        self.inner.route(&query, limit as usize)
    }
}
