import { TableSchema } from '../../../interfaces/data-analyst.js'
import { 
  POSTGRES_INTROSPECTION_QUERY, 
  MYSQL_INTROSPECTION_QUERY, 
  SQLITE_TABLES_QUERY
} from '../../../utils/db-queries.js'

export async function introspectPostgres(connection: any): Promise<TableSchema[]> {
  const { rows } = await connection.raw(POSTGRES_INTROSPECTION_QUERY)

  return buildTableSchema(rows, 'table_name', 'column_name', 'data_type', 'is_nullable', 'row_count')
}

export async function introspectMySQL(connection: any): Promise<TableSchema[]> {
  const dbName = await connection.raw('SELECT DATABASE() AS db')
  const db = dbName[0][0].db

  const [rows] = await connection.raw(MYSQL_INTROSPECTION_QUERY, [db])

  return buildTableSchema(rows, 'table_name', 'column_name', 'data_type', 'is_nullable', 'row_count')
}

export async function introspectSQLite(connection: any): Promise<TableSchema[]> {
  const tables: { name: string }[] = await connection.raw(SQLITE_TABLES_QUERY)

  const result: TableSchema[] = []

  for (const { name } of tables) {
    const quotedName = `"${name.replace(/"/g, '""')}"`
    const cols = await connection.raw(`PRAGMA table_info(${quotedName})`)
    const countRes = await connection.raw(`SELECT COUNT(*) AS cnt FROM "${name}"`)
    const rowCount = countRes[0]?.cnt ?? 0
    
    let sample: any = null
    if (rowCount > 0) {
      const sampleRes = await connection.raw(`SELECT * FROM "${name}" LIMIT 2`)
      sample = sampleRes
    }

    result.push({
      name,
      rowCount,
      samples: sample,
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

/**
 * Helper to build TableSchema array from raw query rows
 */
function buildTableSchema(
  rows: any[],
  tableKey: string,
  colKey: string,
  typeKey: string,
  nullableKey: string,
  countKey: string
): TableSchema[] {
  const map = new Map<string, TableSchema>()

  for (const row of rows) {
    const table = row[tableKey]
    if (!map.has(table)) {
      map.set(table, {
        name: table,
        columns: [],
        rowCount: row[countKey] != null ? Number(row[countKey]) : undefined,
      })
    }
    map.get(table)!.columns.push({
      name: row[colKey],
      type: row[typeKey],
      nullable: row[nullableKey] === 'YES' || row[nullableKey] === 1 || row[nullableKey] === true,
    })
  }

  return [...map.values()]
}
