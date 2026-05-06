const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, '../src/infrastructure/adapters/bridge.ts');
let content = fs.readFileSync(filePath, 'utf-8');

// Add import if not exists
if (!content.includes('import { sanitizeEngineError }')) {
  content = "import { sanitizeEngineError } from '../utils/llm-error.js'\n" + content;
}

// Replace occurrences
content = content.replace(/loadError instanceof Error \? loadError\.message : loadError/g, 'sanitizeEngineError(loadError)');
content = content.replace(/error instanceof Error \? error\.message : error/g, 'sanitizeEngineError(error)');

fs.writeFileSync(filePath, content, 'utf-8');
console.log('bridge.ts updated!');
