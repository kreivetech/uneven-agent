import { findProjectRoot, loadConfig } from './dist/infrastructure/utils/config-loader.js';
import * as path from 'path';
import * as fs from 'fs/promises';

async function test() {
  const root = path.resolve('test-project');
  console.log('Project Root:', root);
  
  const config = await loadConfig(undefined, root);
  console.log('Loaded Config Brain:', JSON.stringify(config.brain, null, 2));
  console.log('Loaded Config Knowledge:', JSON.stringify(config.knowledge, null, 2));
  console.log('Loaded Config Security:', JSON.stringify(config.security, null, 2));
}

test().catch(console.error);
