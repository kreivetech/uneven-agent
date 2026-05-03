use napi_derive::napi;
use crate::infrastructure::session::SESSION_CACHE;

#[napi]
pub fn cache_clear() {
    SESSION_CACHE.clear();
}

#[napi]
pub fn cache_set_file(path: String, content: String, ttl_secs: u32) {
    SESSION_CACHE.set_file(path, content, ttl_secs as i64);
}

#[napi]
pub fn cache_get_file(path: String) -> Option<String> {
    SESSION_CACHE.get_file(&path)
}
