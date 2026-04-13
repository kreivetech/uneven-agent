
import { ExternalProviders } from './src/infrastructure/adapters/external-providers.js'
import { Logger } from './src/infrastructure/io/logger/index.js'

// Mock logger
const logger = new Logger('test', 'development')

async function testGemini() {
  const provider = new ExternalProviders(logger)
  
  // A chave passada pelo usuário
  const API_KEY = 'AIzaSyCgWl1Em_waN3bGzJ11vo-qjuLQ2X1PzYc'
  process.env.GOOGLE_API_KEY = API_KEY

  const models = ['gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-2.0-flash']
  
  console.log('--- TESTANDO MODELOS GEMINI ---')
  for (const model of models) {
    console.log(`\nTesting ${model}...`)
    try {
      const response = await provider.infer(
        'Explique brevemente o que é RAG (Retrieval Augmented Generation) em uma frase.',
        'gemini',
        model,
        100
      )
      console.log(`[PASS] ${model}: ${response.content}`)
    } catch (err) {
      console.error(`[FAIL] ${model}: ${err.message}`)
    }
  }
}

testGemini()
