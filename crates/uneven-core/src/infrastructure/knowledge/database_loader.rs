use crate::UnevenError;
use sqlx::{sqlite::SqlitePool, postgres::PgPool, mysql::MySqlPool};
use redis::AsyncCommands;

pub enum DbConnection {
    Sqlite(SqlitePool),
    Postgres(PgPool),
    Mysql(MySqlPool),
    Mongo(mongodb::Client),
    Redis(redis::aio::MultiplexedConnection),
}

pub struct DatabaseAnalyst {
    pub connection: Option<DbConnection>,
}

impl DatabaseAnalyst {
    pub fn new() -> Self {
        Self { connection: None }
    }

    pub async fn connect(&mut self, url: &str) -> Result<(), UnevenError> {
        if url.starts_with("sqlite") {
            let pool = SqlitePool::connect(url).await
                .map_err(|e| UnevenError::KnowledgeError(format!("SQLite connect failed: {}", e)))?;
            self.connection = Some(DbConnection::Sqlite(pool));
        } else if url.starts_with("postgres") || url.starts_with("pg") {
            let pool = PgPool::connect(url).await
                .map_err(|e| UnevenError::KnowledgeError(format!("Postgres connect failed: {}", e)))?;
            self.connection = Some(DbConnection::Postgres(pool));
        } else if url.starts_with("mysql") {
            let pool = MySqlPool::connect(url).await
                .map_err(|e| UnevenError::KnowledgeError(format!("MySQL connect failed: {}", e)))?;
            self.connection = Some(DbConnection::Mysql(pool));
        } else if url.starts_with("mongodb") {
            let client = mongodb::Client::with_uri_str(url).await
                .map_err(|e| UnevenError::KnowledgeError(format!("MongoDB connect failed: {}", e)))?;
            self.connection = Some(DbConnection::Mongo(client));
        } else if url.starts_with("redis") {
            let client = redis::Client::open(url)
                .map_err(|e| UnevenError::KnowledgeError(format!("Redis connect failed: {}", e)))?;
            let conn = client.get_multiplexed_tokio_connection().await
                .map_err(|e| UnevenError::KnowledgeError(format!("Redis connection failed: {}", e)))?;
            self.connection = Some(DbConnection::Redis(conn));
        } else {
            return Err(UnevenError::KnowledgeError("Unsupported database scheme".to_string()));
        }
        Ok(())
    }

    pub async fn list_tables(&self) -> Result<Vec<String>, UnevenError> {
        let conn = self.connection.as_ref()
            .ok_or_else(|| UnevenError::KnowledgeError("Not connected to database".to_string()))?;

        match conn {
            DbConnection::Sqlite(pool) => {
                let rows: Vec<(String,)> = sqlx::query_as("SELECT name FROM sqlite_master WHERE type='table'")
                    .fetch_all(pool).await
                    .map_err(|e| UnevenError::KnowledgeError(format!("SQLite list tables failed: {}", e)))?;
                Ok(rows.into_iter().map(|(n,)| n).collect())
            }
            DbConnection::Postgres(pool) => {
                let rows: Vec<(String,)> = sqlx::query_as("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")
                    .fetch_all(pool).await
                    .map_err(|e| UnevenError::KnowledgeError(format!("Postgres list tables failed: {}", e)))?;
                Ok(rows.into_iter().map(|(n,)| n).collect())
            }
            DbConnection::Mysql(pool) => {
                let rows: Vec<(String,)> = sqlx::query_as("SHOW TABLES")
                    .fetch_all(pool).await
                    .map_err(|e| UnevenError::KnowledgeError(format!("MySQL list tables failed: {}", e)))?;
                Ok(rows.into_iter().map(|(n,)| n).collect())
            }
            DbConnection::Mongo(client) => {
                let db = client.default_database()
                    .ok_or_else(|| UnevenError::KnowledgeError("No default database in MongoDB URL".to_string()))?;
                let collections = db.list_collection_names().await
                    .map_err(|e| UnevenError::KnowledgeError(format!("MongoDB list collections failed: {}", e)))?;
                Ok(collections)
            }
            DbConnection::Redis(conn) => {
                let mut conn = conn.clone();
                let keys: Vec<String> = conn.keys("*").await
                    .map_err(|e| UnevenError::KnowledgeError(format!("Redis list keys failed: {}", e)))?;
                Ok(keys)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_sqlite_connection_and_list() {
        let mut analyst = DatabaseAnalyst::new();
        // Use an in-memory SQLite database for testing
        analyst.connect("sqlite::memory:").await.unwrap();
        
        // Create a dummy table
        if let Some(DbConnection::Sqlite(pool)) = &analyst.connection {
            sqlx::query("CREATE TABLE test_table (id INTEGER PRIMARY KEY)").execute(pool).await.unwrap();
        }

        let tables = analyst.list_tables().await.unwrap();
        assert!(tables.contains(&"test_table".to_string()));
    }
}
