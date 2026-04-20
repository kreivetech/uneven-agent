import { TableSchema } from './types.js'
import { buildTableSchema } from './utils.js'

export async function introspectPostgres(connection: any): Promise<TableSchema[]> {
  const { rows } = await connection.raw(`
    SELECT
      t.table_name,
      c.column_name,
      c.data_type,
      c.is_nullable,
      s.n_live_tup AS row_count
    FROM information_schema.tables t
    JOIN information_schema.columns c
      ON t.table_name = c.table_name AND t.table_schema = c.table_schema
    LEFT JOIN pg_stat_user_tables s
      ON s.relname = t.table_name
    WHERE t.table_schema = 'public'
      AND t.table_type = 'BASE TABLE'
    ORDER BY t.table_name, c.ordinal_position
  `)

  return buildTableSchema(rows, 'table_name', 'column_name', 'data_type', 'is_nullable', 'row_count')
}

export async function introspectMySQL(connection: any): Promise<TableSchema[]> {
  const dbName = await connection.raw('SELECT DATABASE() AS db')
  const db = dbName[0][0].db

  const [rows] = await connection.raw(`
    SELECT
      c.TABLE_NAME AS table_name,
      c.COLUMN_NAME AS column_name,
      c.DATA_TYPE AS data_type,
      c.IS_NULLABLE AS is_nullable,
      t.TABLE_ROWS AS row_count
    FROM information_schema.COLUMNS c
    JOIN information_schema.TABLES t
      ON c.TABLE_NAME = t.TABLE_NAME AND c.TABLE_SCHEMA = t.TABLE_SCHEMA
    WHERE c.TABLE_SCHEMA = ?
    ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION
  `, [db])

  return buildTableSchema(rows, 'table_name', 'column_name', 'data_type', 'is_nullable', 'row_count')
}

export async function introspectSQLite(connection: any): Promise<TableSchema[]> {
  const tables: { name: string }[] = await connection
    .select('name')
    .from('sqlite_master')
    .where({ type: 'table' })
    .whereNot('name', 'like', 'sqlite_%')

  const result: TableSchema[] = []

  for (const { name } of tables) {
    const quotedName = `"${name.replace(/"/g, '""')}"`
    const cols = await connection.raw(`PRAGMA table_info(${quotedName})`)
    const countRes = await connection.raw(`SELECT COUNT(*) AS cnt FROM "${name}"`)
    const rowCount = countRes[0]?.cnt ?? 0

    result.push({
      name,
      rowCount,
      columns: (cols as any[]).map(c => ({
        name: c.name,
        type: c.type || 'TEXT',
        nullable: c.notnull === 0,
      })),
    })
  }

  return result
}

export async function introspectMongo(connection: any): Promise<TableSchema[]> {
  const db = connection.db()
  const collections: { name: string }[] = await db.listCollections().toArray()
  const result: TableSchema[] = []

  for (const col of collections) {
    const count = await db.collection(col.name).estimatedDocumentCount()
    const samples: Record<string, unknown>[] = await db
      .collection(col.name)
      .find({})
      .limit(20)
      .toArray()

    const fieldMap = new Map<string, string>()
    for (const doc of samples) {
      for (const [k, v] of Object.entries(doc)) {
        fieldMap.set(k, Array.isArray(v) ? 'array' : typeof v)
      }
    }

    const columns = fieldMap.size > 0
      ? Array.from(fieldMap.entries()).map(([name, type]) => ({ name, type, nullable: true }))
      : [{ name: '_id', type: 'ObjectId', nullable: false }]

    result.push({ name: col.name, columns, rowCount: count })
  }

  return result
}
