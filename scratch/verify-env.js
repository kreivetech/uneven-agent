
import 'dotenv/config'
console.log('--- TESTE DE AMBIENTE UNEVEN ---')
console.log(`GOOGLE_API_KEY: ${process.env.GOOGLE_API_KEY ? '✅ CARREGADA' : '❌ NÃO ENCONTRADA'}`)
console.log(`PATH: ${process.env.PATH ? '✅ OK' : '❌ VAZIO'}`)
