import { TableSchema } from './types.js'

/** Block any non-SELECT SQL before it reaches the database */
export function isSafeQuery(sql: string): boolean {
  const normalized = sql.trim().replace(/\s+/g, ' ').toUpperCase()
  // Allow SELECT, WITH (CTEs), and PRAGMA (SQLite read-only introspection)
  if (!/^(SELECT|WITH\s|PRAGMA\s)/.test(normalized)) return false
  // Block dangerous keywords; PRAGMA is allowed only for safe introspection commands
  const dangerous = /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|EXEC|EXECUTE|PRAGMA\s+(?!TABLE_INFO|INDEX_LIST|FOREIGN_KEY_LIST))\b/
  return !dangerous.test(normalized)
}

/**
 * Extract simple equality conditions from a SQL WHERE clause and convert them
 * to a MongoDB filter document.
 */
export function parseMongoWhereClause(sql: string): Record<string, unknown> {
  const whereMatch = /WHERE\s+(.+?)(?:\s+(?:ORDER|LIMIT|GROUP|HAVING)\b|$)/is.exec(sql)
  if (!whereMatch) return {}

  const whereClause = whereMatch[1].trim()
  if (/\bOR\b/i.test(whereClause)) return {}

  const filter: Record<string, unknown> = {}
  const conditionRx = /(\w+)\s*=\s*(?:'([^']*)'|"([^"]*)"|(true|false|null|-?\d+(?:\.\d+)?))/gi
  let match: RegExpExecArray | null
  while ((match = conditionRx.exec(whereClause)) !== null) {
    const field = match[1]
    const strVal = match[2] ?? match[3]
    const literalVal = match[4]

    if (strVal !== undefined) {
      filter[field] = strVal
    } else if (literalVal !== undefined) {
      if (literalVal === 'true')  filter[field] = true
      else if (literalVal === 'false') filter[field] = false
      else if (literalVal === 'null')  filter[field] = null
      else filter[field] = parseFloat(literalVal)
    }
  }

  return filter
}

export function sanitizeUrl(url: string): string {
  try {
    const u = new URL(url)
    u.password = '***'
    return u.toString()
  } catch {
    return 'database://...'
  }
}

export function buildTableSchema(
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
