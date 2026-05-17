import { jest } from '@jest/globals'

export const isNativeAvailable = jest.fn(() => false)
export const getNativeVersion = jest.fn(() => '0.1.0-test')
export const nativeApplyFix = jest.fn(async (filePath: string, original: string, fixed: string) => {
  const fs = await import('fs/promises')
  await fs.writeFile(filePath, fixed, 'utf-8')
})
export const getNativeBinding = jest.fn(() => null)
export const initNativeEngine = jest.fn(async () => {})
export const initLlmEngine = jest.fn(async () => {})
export const llmEmbed = jest.fn(async (_text: string) => new Array(1024).fill(0.1))
export const llmInfer = jest.fn(async (_prompt: string, _maxTokens: number) => ({
  content: JSON.stringify({
    explanation: 'Type mismatch',
    suggestedFix: 'Use correct type',
    afterCode: 'const x: number = 0',
    confidence: 0.95
  }),
  tokens_used: 50,
  model: 'llama3.2-mock',
}))
export const llmInferStream = jest.fn(async (
  _prompt: string,
  onToken: (token: string) => void,
  _maxTokens: number,
) => {
  const content = JSON.stringify({
    explanation: 'Type mismatch',
    suggestedFix: 'Use correct type',
    afterCode: 'const x: number = 0',
    confidence: 0.95
  })
  for (const token of content.split(' ')) onToken(token + ' ')
  return { content, tokens_used: 50, model: 'llama3.2-mock' }
})
export const llmBatchEmbed = jest.fn(async (_texts: string[]) =>
  _texts.map(() => new Array(1024).fill(0.1))
)
export const unloadLocalModel = jest.fn(async () => {})
export const retrievalSearch = jest.fn(async () => ({ documents: [], scores: [] }))
export const storeDocument = jest.fn(async () => {})
export const storeDocumentsBatch = jest.fn(async () => {})
export const flushVectorStore = jest.fn(async () => {})
export const externalInfer = jest.fn(async () => ({
  content: 'mock response',
  tokens_used: 10,
  model: 'mock',
  provider: 'mock',
}))
export const interruptLocalInference = jest.fn(() => {})
export const resetLocalInterrupt = jest.fn(() => {})
export const getDeviceInfo = jest.fn(() => 'CPU')
export const staticAnalysis = jest.fn(async () => [])
export const activeTesting = jest.fn(async () => [])
export const supplyChainAudit = jest.fn(async () => [])
export function getContext(command: string) {
  return ''
}
export const generateSBOM = jest.fn(async () => '/tmp/sbom.json')
export const loadFileContent = jest.fn(async () => 'mock content')
export const dbConnect = jest.fn(async () => 'Connected')
export const dbListTables = jest.fn(async () => [])
export const dbExecuteQuery = jest.fn(async () => '[]')
export const dbExportResults = jest.fn(async () => '/tmp/report.html')
export const gitGetHistory = jest.fn(async () => [])
export const gitGetStagedDiff = jest.fn(async () => ({ files: [], patch: '' }))
export const gitGetStatus = jest.fn(async () => [])

export const snapshotTake = jest.fn(async () => ({ id: '1', created_at: '', original_path: '', backup_path: '', reason: '', size: 0, checksum: '' }))
export const snapshotRestore = jest.fn(async () => ({ id: '1', created_at: '', original_path: '', backup_path: '', reason: '', size: 0, checksum: '' }))
export const snapshotList = jest.fn(async () => [])
export const snapshotDelete = jest.fn(async () => {})

export const scanProject = jest.fn(async () => ({ map: '{}', files: [] }))
export const chunkDocumentNative = jest.fn((content: string, docId: string) => [{
  id: `${docId}-chunk-0`,
  content,
  start_line: 1,
  end_line: 1,
  metadata: {}
}])

export const cacheClear = jest.fn(() => {})
export const cacheSetFile = jest.fn(() => {})
export const cacheGetFile = jest.fn(() => null)

export const dbIntrospect = jest.fn(async () => [])
export const sanitizeEngineError = jest.fn((e: any) => String(e))
export const createNativeRouter = jest.fn(() => ({
  refresh_graph: jest.fn(async () => {}),
  route: jest.fn(() => []),
}))
