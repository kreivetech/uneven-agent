import { llmInfer, isNativeAvailable } from '../../../infrastructure/index.js'
import { TableSchema, DbType, GeneratedQuery } from './types.js'
import { GENERATE_TABLE_LIMIT } from './constants.js'

export { isNativeAvailable }

/**
 * Ask the LLM to propose 5 analysis ideas grounded in the current schema.
 */
export async function suggestAnalyses(schema: TableSchema[]): Promise<string[]> {
  if (!isNativeAvailable() || schema.length === 0) return []

  const schemaText = schema
    .slice(0, 20) 
    .map(t => `  ${t.name}(${t.columns.map(c => c.name).join(', ')})`)
    .join('\n')

  const prompt = `You are a data analyst. Based on the following database schema, suggest exactly 5 concise analysis questions a business user would find valuable. Each on its own line, starting with "•".

Schema:
${schemaText}

Suggestions:`

  try {
    const response = await llmInfer(prompt, 200)
    return response.content
      .split('\n')
      .map(l => l.replace(/^[•\-\d.]+\s*/, '').trim())
      .filter(l => l.length > 10)
      .slice(0, 5)
  } catch {
    return []
  }
}

/**
 * Ask the local LLM to generate a SELECT query.
 */
export async function generateSQL(
  userRequest: string,
  schema: TableSchema[],
  dbType: DbType | null,
  promptRules: string
): Promise<GeneratedQuery> {
  if (!isNativeAvailable() || schema.length === 0) {
    return {
      sql: '',
      explanation: 'LLM not available or schema not loaded',
      cannotGenerate: true,
    }
  }

  const schemaText = schema
    .slice(0, GENERATE_TABLE_LIMIT)
    .map(t => {
      const cols = t.columns.map(c => `    ${c.name} ${c.type}${c.nullable ? '' : ' NOT NULL'}`).join(',\n')
      return `  Table: ${t.name}${t.rowCount != null ? ` (~${t.rowCount} rows)` : ''}\n${cols}`
    })
    .join('\n\n')

  const prompt = `You are an expert SQL analyst. Generate a SELECT query for the following request.

Database type: ${dbType}

Schema (sensitive columns have already been removed — do not reference any column not listed here):
${schemaText}

User request: "${userRequest}"

${promptRules}

Additional rules:
- ONLY generate SELECT statements. Never INSERT, UPDATE, DELETE, DROP, ALTER, TRUNCATE or any DDL/DML.
- Use ONLY the tables and columns listed in the schema above. Do not reference tables or columns that do not exist.
- If the request is ambiguous, make reasonable assumptions and note them.
- If you cannot generate a valid query for this schema, respond with exactly: CANNOT_GENERATE
- If the request violates any SECURITY RULE, respond with exactly: SECURITY_BLOCKED
- Return the SQL first, then one sentence of explanation after "EXPLANATION:"

SQL:`

  try {
    const response = await llmInfer(prompt, 300)
    const text = response.content.trim()

    if (text.includes('CANNOT_GENERATE')) {
      return { sql: '', explanation: 'LLM could not generate a query for this request and schema', cannotGenerate: true }
    }

    if (text.includes('SECURITY_BLOCKED')) {
      return { sql: '', explanation: 'Request blocked by security policy — it would require access to sensitive data', cannotGenerate: true }
    }

    const [sqlPart, ...rest] = text.split(/EXPLANATION:/i)
    const sql = sqlPart.replace(/```sql\n?|```/gi, '').trim()
    const explanation = rest.join('').trim() || 'Query generated from schema context'

    return { sql, explanation, cannotGenerate: false }
  } catch (err) {
    return { sql: '', explanation: String(err), cannotGenerate: true }
  }
}
