import { findProjectRoot } from './dist/infrastructure/utils/config-loader.js';
import * as path from 'path';

async function test() {
  const startDir = path.resolve('test-project/app/subfolder');
  console.log(`Testing findProjectRoot from: ${startDir}`);
  const root = await findProjectRoot(startDir);
  console.log(`Result: ${root}`);
}

test();
