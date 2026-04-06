/**
 * Postinstall script
 *
 * Downloads default LLM model after npm install
 * (This is a placeholder - actual model downloading to be implemented)
 */

const fs = require('fs')
const path = require('path')

async function postinstall() {
  console.log('Timoro postinstall: Setting up default LLM model...')

  try {
    // Create models directory
    const modelsDir = path.join(__dirname, '..', 'models')
    if (!fs.existsSync(modelsDir)) {
      fs.mkdirSync(modelsDir, { recursive: true })
    }

    // TODO: Download default LLM model (llama3.2 or similar)
    // For now, just create a placeholder
    const placeholderPath = path.join(modelsDir, '.gitkeep')
    fs.writeFileSync(placeholderPath, '')

    console.log('✓ Timoro setup complete')
    console.log('Run "timoro init" to start using Timoro\n')
  } catch (error) {
    console.error('Postinstall error:', error.message)
    // Don't fail the install
  }
}

postinstall().catch((error) => {
  console.error('Fatal postinstall error:', error)
  process.exit(1)
})
