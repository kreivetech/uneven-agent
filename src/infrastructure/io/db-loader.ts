import type { DbConfig } from '../../../types/index.js'
import { Logger } from './logger/index.js'

export interface DatabaseDocument {
  id: string
  path: string
  content: string
  metadata: Record<string, string>
}

/** Maximum rows/documents indexed per table or collection */
const LOAD_LIMIT = 10_000

export class DatabaseLoader {
  private dbConfig: DbConfig
  private logger: Logger
  private projectRoot: string
  private connection: any = null
  private dbType: 'postgresql' | 'mysql' | 'mongodb' | 'sqlite' | null = null

  constructor(dbConfig: DbConfig, logger: Logger, projectRoot: string = process.cwd()) {
    this.dbConfig = dbConfig
    this.logger = logger
    this.projectRoot = projectRoot
  }

  async initialize(): Promise<void> {
    const url = this.dbConfig.url || process.env.DATABASE_URL

    if (!url) {
      throw new Error('[UE-03000001] Database URL not provided in config or DATABASE_URL env var')
    }

    this.logger.info(`Database: Connecting to ${this.sanitizeUrl(url)}`)

    // Detect DB type from the URL scheme instead of substring-matching the
    // entire URL string — prevents false matches from hostnames or passwords
    // that happen to contain "postgres", "mysql", etc.
    const protocol = (() => {
      try { return new URL(url).protocol.replace(/:$/, '') } catch { return '' }
    })()

    try {
      if (protocol === 'mongodb' || protocol === 'mongodb+srv') {
        this.dbType = 'mongodb'
        const { MongoClient } = await import('mongodb')
        this.connection = new MongoClient(url)
        await this.connection.connect()
        this.logger.debug('MongoDB connected')
      } else if (protocol === 'sqlite' || protocol === 'sqlite3') {
        this.dbType = 'sqlite'
        const knex = await import('knex')
        const path = await import('path')
        // Extract path from sqlite://path/to/db or sqlite://./path
        let dbPath = url.replace(/^sqlite3?:\/\//, '')
        if (!path.isAbsolute(dbPath)) {
          dbPath = path.resolve(this.projectRoot, dbPath)
        }
        this.connection = knex.default({
          client: 'better-sqlite3',
          connection: { filename: dbPath },
          useNullAsDefault: true,
        })
        await this.connection.raw('SELECT 1')
        this.logger.debug('SQLite connected')
      } else if (protocol === 'postgresql' || protocol === 'postgres') {
        this.dbType = 'postgresql'
        const knex = await import('knex')
        this.connection = knex.default({
          client: 'pg',
          connection: url,
        })
        await this.connection.raw('SELECT 1')
        this.logger.debug('PostgreSQL connected')
      } else if (protocol === 'mysql' || protocol === 'mysql2') {
        this.dbType = 'mysql'
        const knex = await import('knex')
        this.connection = knex.default({
          client: 'mysql2',
          connection: url,
        })
        await this.connection.raw('SELECT 1')
        this.logger.debug('MySQL connected')
      } else {
        throw new Error(`[UE-03000003] Unsupported database URL: ${this.sanitizeUrl(url)}`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // Mask any potential leaked connection string in the driver error message
      const maskedMessage = message.replace(/[a-zA-Z0-9+_.-]+:\/\/[^@]+@[^/]+/, '***://***@***')
      throw new Error(`[UE-03000002] Database connection failed: ${maskedMessage}`)
    }
  }

  async loadDocuments(tables?: string[]): Promise<DatabaseDocument[]> {
    if (!this.connection) {
      throw new Error('[UE-03000004] Database not initialized')
    }

    this.logger.info(`Database: Loading from ${this.dbType} (tables: ${tables?.join(', ') || 'all'})`)

    const documents: DatabaseDocument[] = []

    try {
      if (this.dbType === 'mongodb' && tables && tables.length > 0) {
        const db = this.connection.db()

        for (const collection of tables) {
          this.logger.debug(`Querying MongoDB collection: ${collection}`)

          try {
            const docs = await db.collection(collection).find({}).limit(LOAD_LIMIT).toArray()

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
            this.logger.warn(`MongoDB: Failed to load ${collection}: ${error}`)
          }
        }
      } else if ((this.dbType === 'postgresql' || this.dbType === 'mysql' || this.dbType === 'sqlite') && tables && tables.length > 0) {
        for (const table of tables) {
          this.logger.debug(`Querying ${this.dbType} table: ${table}`)

          try {
            const rows = await this.connection(table).select().limit(LOAD_LIMIT)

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
            this.logger.warn(`${this.dbType}: Failed to load ${table}: ${error}`)
          }
        }
      } else if (!tables || tables.length === 0) {
        // Auto-discover table names and emit a clear warning instead of silently returning []
        let discovered: string[] = []
        try {
          if (this.dbType === 'mongodb') {
            const db = this.connection.db()
            const cols: { name: string }[] = await db.listCollections().toArray()
            discovered = cols.map((c: any) => c.name)
          } else {
            // Knex: list tables via INFORMATION_SCHEMA or sqlite_master
            if (this.dbType === 'sqlite') {
              const rows = await this.connection.raw("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' LIMIT 50")
              discovered = rows.map((r: any) => r.name)
            } else if (this.dbType === 'postgresql') {
              const { rows } = await this.connection.raw(
                `SELECT table_name FROM information_schema.tables
                 WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
                 ORDER BY table_name LIMIT 50`
              )
              discovered = rows.map((r: any) => r.table_name)
            } else if (this.dbType === 'mysql') {
              const dbName = await this.connection.raw('SELECT DATABASE() AS db')
              const db = dbName[0][0].db
              const [rows] = await this.connection.raw(
                `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? LIMIT 50`,
                [db]
              )
              discovered = rows.map((r: any) => r.TABLE_NAME)
            }
          }
        } catch { /* ignore discovery errors */ }

        const hint = discovered.length > 0
          ? `Available tables: ${discovered.join(', ')}`
          : 'Could not auto-discover tables.'

        this.logger.warn(
          `Database: No tables configured in db.tables — zero documents indexed. ` +
          `Add table names to your config to index database content. ${hint}`
        )
      }

      this.logger.info(`Database: Loaded ${documents.length} documents`)
      return documents
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`[UE-03000010] Database load failed: ${message}`)
    }
  }

  async close(): Promise<void> {
    try {
      if (this.dbType === 'mongodb' && this.connection) {
        await this.connection.close()
      } else if ((this.dbType === 'postgresql' || this.dbType === 'mysql' || this.dbType === 'sqlite') && this.connection) {
        await this.connection.destroy()
      }
    } catch (error) {
      this.logger.warn(`Database: Error closing connection: ${error}`)
    } finally {
      // Null the reference so subsequent loadDocuments() calls fail fast with
      // "Database not initialized" instead of operating on a dead connection.
      this.connection = null
    }
  }

  private sanitizeUrl(url: string): string {
    if (url.startsWith('sqlite')) return url // sqlite doesn't usually have sensitive creds in URL
    try {
      const urlObj = new URL(url)
      if (urlObj.username) urlObj.username = '***'
      if (urlObj.password) urlObj.password = '***'
      return urlObj.toString()
    } catch {
      return 'database://...'
    }
  }
}
