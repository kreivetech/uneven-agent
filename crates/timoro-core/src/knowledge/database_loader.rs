//! Database loader module (stub)
//!
//! Phase 2: Database loading is handled in TypeScript layer.
//! This module is a placeholder for future Rust-side database integration.
//!
//! Rationale:
//! - Database queries are I/O-bound (not computation-intensive)
//! - We don't need Candle or Rust optimizations for DB access
//! - TypeScript knex/mongodb libraries are mature and handle all DB types
//! - Reduces complexity of Rust core

use crate::error::TimoroError;

/// Placeholder for future database document loading
///
/// Currently all database loading is handled in TypeScript via:
/// - PostgreSQL/MySQL/SQLite: knex query builder
/// - MongoDB: mongodb native driver
pub async fn load_database_documents() -> Result<(), TimoroError> {
    tracing::info!("Database loading handled in TypeScript layer");
    Ok(())
}
