/**
 * Represents a single task within an analyst job (usually per-table).
 */
export interface AnalystTask {
  id: string
  tableName: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
  resultPath?: string
  error?: string
  attempts: number
}

/**
 * Represents a complete analyst job encompassing multiple tasks.
 */
export interface AnalystJob {
  id: string
  startTime: number
  goal: string
  dbUrl: string
  tasks: AnalystTask[]
}
