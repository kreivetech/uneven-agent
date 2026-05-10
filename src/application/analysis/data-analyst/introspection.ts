import { TableSchema } from '../../../interfaces/data-analyst.js'
import { 
  POSTGRES_INTROSPECTION_QUERY, 
  MYSQL_INTROSPECTION_QUERY, 
  SQLITE_TABLES_QUERY
} from '../../../utils/db-queries.js'

export async function introspectPostgres(connection: any, tables?: string[]): Promise<TableSchema[]> {
  let query = POSTGRES_INTROSPECTION_QUERY
  if (tables?.length) {
    const list = tables.map(t => `'${t.replace(/'/g, "''")}'`).join(', ')
    query += ` AND table_name IN (${list})`
  }
  const { rows } = await connection.raw(query)
  const schema = buildTableSchema(rows, 'table_name', 'column_name', 'data_type', 'is_nullable', 'row_count')

  // Collect 1 row sample per table
  for (const table of schema) {
    if ((table.rowCount ?? 0) > 0) {
      try {
        const { rows: sample } = await connection.raw(`SELECT * FROM "${table.name}" LIMIT 1`)
        table.samples = sample
      } catch { /* ignore sample errors */ }
    }
  }

  return schema
}

export async function introspectMySQL(connection: any, tables?: string[]): Promise<TableSchema[]> {
  const dbName = await connection.raw('SELECT DATABASE() AS db')
  const db = dbName[0][0].db

  let query = MYSQL_INTROSPECTION_QUERY
  if (tables?.length) {
    const list = tables.map(t => `'${t.replace(/'/g, "''")}'`).join(', ')
    query += ` AND TABLE_NAME IN (${list})`
  }

  const [rows] = await connection.raw(query, [db])
  const schema = buildTableSchema(rows, 'table_name', 'column_name', 'data_type', 'is_nullable', 'row_count')

  // Collect 1 row sample per table
  for (const table of schema) {
    if ((table.rowCount ?? 0) > 0) {
      try {
        const [sample] = await connection.raw(`SELECT * FROM \`${table.name}\` LIMIT 1`)
        table.samples = sample
      } catch { /* ignore sample errors */ }
    }
  }

  return schema
}

export async function introspectSQLite(connection: any, tables?: string[]): Promise<TableSchema[]> {
  let rawTables: { name: string }[] = await connection.raw(SQLITE_TABLES_QUERY)
  
  if (tables?.length) {
    const allowed = new Set(tables.map(t => t.toLowerCase()))
    rawTables = rawTables.filter(t => allowed.has(t.name.toLowerCase()))
  }

  const result: TableSchema[] = []

  for (const { name } of (rawTables as any[]).filter(t => t.name !== 'sqlite_sequence')) {
    const quotedName = `"${name.replace(/"/g, '""')}"`
    const cols = await connection.raw(`PRAGMA table_info(${quotedName})`)
    const columns = (cols as any[]).map(c => ({
      name: c.name,
      type: c.type || 'TEXT',
      nullable: c.notnull === 0,
    }))

    const countRes = await connection.raw(`SELECT COUNT(*) AS cnt FROM "${name}"`)
    const rowCount = countRes[0]?.cnt ?? 0
    
    let sample: any = null
    if (rowCount > 0 && columns.length > 0) {
      const colNames = columns.map(c => `"${c.name.replace(/"/g, '""')}"`).join(', ')
      const sampleRes = await connection.raw(`SELECT ${colNames} FROM "${name}" LIMIT 1`)
      sample = sampleRes
    }

    const fkRes = await connection.raw(`PRAGMA foreign_key_list(${quotedName})`)
    const foreignKeys = (fkRes as any[]).map(fk => {
      // Find keys case-insensitively
      const findKey = (target: string) => {
        const key = Object.keys(fk).find(k => k.toLowerCase() === target.toLowerCase())
        return key ? fk[key] : undefined
      }
      return {
        column: findKey('from'),
        referencedTable: findKey('table'),
        referencedColumn: findKey('to'),
      }
    })

    result.push({
      name,
      rowCount,
      samples: sample,
      columns,
      foreignKeys,
    })
  }

  return result
}

export async function introspectMongo(connection: any, tables?: string[]): Promise<TableSchema[]> {
  const db = connection.db()
  let collections: { name: string }[] = await db.listCollections().toArray()

  if (tables?.length) {
    const allowed = new Set(tables.map(t => t.toLowerCase()))
    collections = collections.filter(c => allowed.has(c.name.toLowerCase()))
  }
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

    result.push({ 
      name: col.name, 
      columns, 
      rowCount: count,
      samples: samples.slice(0, 1) // Only send 1 sample to AI
    })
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
