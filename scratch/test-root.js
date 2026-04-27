import { findProjectRoot } from './dist/infrastructure/utils/config-loader.js';
import * as path from 'path';

async function test() {
  const startDir = process.argv[2] || process.cwd();
  console.log('Start Dir:', startDir);
  const root = await findProjectRoot(startDir);
  console.log('Detected Root:', root);
}

test().catch(console.error);
