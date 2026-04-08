/**
 * Database loader for Timoro - Phase 2
 *
 * Supports: PostgreSQL, MySQL, MongoDB
 */

import type { DbConfig } from '../../types/index.js'
import { Logger } from './logger/index.js'

export interface DatabaseDocument {
  id: string
  path: string
  content: string
  metadata: Record<string, string>
}

export class DatabaseLoader {
  private dbConfig: DbConfig
  private logger: Logger
  private connection: any = null
  private dbType: 'postgresql' | 'mysql' | 'mongodb' | null = null

  constructor(dbConfig: DbConfig, logger: Logger) {
    this.dbConfig = dbConfig
    this.logger = logger
  }

  /**
   * Initialize database connection
   */
  async initialize(): Promise<void> {
    const url = this.dbConfig.url || process.env.DATABASE_URL

    if (!url) {
      throw new Error('Database URL not provided in config or DATABASE_URL env var')
    }

    this.logger.info(`Database: Connecting to ${this.sanitizeUrl(url)}`)

    try {
      if (url.includes('mongodb')) {
        this.dbType = 'mongodb'
        const { MongoClient } = await import('mongodb')
        this.connection = new MongoClient(url)
        await this.connection.connect()
        this.logger.debug('MongoDB connected')
      } else if (url.includes('postgres')) {
        this.dbType = 'postgresql'
        const knex = await import('knex')
        this.connection = knex.default({
          client: 'pg',
          connection: url,
        })
        await this.connection.raw('SELECT 1')
        this.logger.debug('PostgreSQL connected')
      } else if (url.includes('mysql')) {
        this.dbType = 'mysql'
        const knex = await import('knex')
        this.connection = knex.default({
          client: 'mysql2',
          connection: url,
        })
        await this.connection.raw('SELECT 1')
        this.logger.debug('MySQL connected')
      } else {
        throw new Error(`Unsupported database URL: ${this.sanitizeUrl(url)}`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Database connection failed: ${message}`)
    }
  }

  /**
   * Load documents from database
   */
  async loadDocuments(tables?: string[]): Promise<DatabaseDocument[]> {
    if (!this.connection) {
      throw new Error('Database not initialized')
    }

    this.logger.info(`Database: Loading from ${this.dbType} (tables: ${tables?.join(', ') || 'all'})`)

    const documents: DatabaseDocument[] = []

    try {
      if (this.dbType === 'mongodb' && tables) {
        const db = this.connection.db()

        for (const collection of tables) {
          this.logger.debug(`Querying MongoDB collection: ${collection}`)

          try {
            const docs = await db.collection(collection).find({}).toArray()

            for (let i = 0; i < docs.length; i++) {
              const doc = docs[i]
              const docId = doc._id?.toString() || `${collection}-${i}`

              documents.push({
                id: docId,
                path: `mongodb://${collection}/${docId}`,
                content: JSON.stringify(doc, null, 2),
                metadata: {
                  collection,
                  source: 'mongodb',
                  index: String(i),
                  doc_type: 'database',
                },
              })
            }

            this.logger.debug(`MongoDB: Loaded ${docs.length} documents from ${collection}`)
          } catch (error) {
            this.logger.warning(`MongoDB: Failed to load ${collection}: ${error}`)
          }
        }
      } else if ((this.dbType === 'postgresql' || this.dbType === 'mysql') && tables) {
        for (const table of tables) {
          this.logger.debug(`Querying ${this.dbType} table: ${table}`)

          try {
            const rows = await this.connection(table).select()

            for (let i = 0; i < rows.length; i++) {
              const row = rows[i]

              documents.push({
                id: `${table}-${i}`,
                path: `${this.dbType}://${table}/${i}`,
                content: JSON.stringify(row, null, 2),
                metadata: {
                  table,
                  source: this.dbType,
                  row_index: String(i),
                  doc_type: 'database',
                },
              })
            }

            this.logger.debug(`${this.dbType}: Loaded ${rows.length} rows from ${table}`)
          } catch (error) {
            this.logger.warning(`${this.dbType}: Failed to load ${table}: ${error}`)
          }
        }
      } else if (!tables) {
        this.logger.warning('Database: No tables configured in db.tables')
      }

      this.logger.info(`Database: Loaded ${documents.length} documents`)
      return documents
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Database load failed: ${message}`)
    }
  }

  /**
   * Close connection
   */
  async close(): Promise<void> {
    try {
      if (this.dbType === 'mongodb' && this.connection) {
        await this.connection.close()
      } else if ((this.dbType === 'postgresql' || this.dbType === 'mysql') && this.connection) {
        await this.connection.destroy()
      }
    } catch (error) {
      this.logger.warning(`Database: Error closing connection: ${error}`)
    }
  }

  private sanitizeUrl(url: string): string {
    try {
      const urlObj = new URL(url)
      urlObj.password = '***'
      return urlObj.toString()
    } catch {
      return 'database://...'
    }
  }
}
