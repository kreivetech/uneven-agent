#![allow(clippy::not_unsafe_ptr_arg_deref)]

/**
 * Uneven Core - Clean Architecture Entry Point
 * 
 * Layers:
 * - api: External interfaces (NAPI-RS bindings)
 * - application: Use cases and orchestration logic
 * - domain: Core entities, configuration, and errors
 * - infrastructure: Concrete implementations (LLM, retrieval, FS, etc.)
 */

pub mod domain;
pub mod application;
pub mod infrastructure;
pub mod api;

// Re-export common types for convenience within the crate
pub use domain::config::*;
pub use domain::error::UnevenError;
pub use application::UnevenEngine;
