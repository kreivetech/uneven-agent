import path from 'path';
import { fileURLToPath } from 'url';
import { Logger, loadConfig, initNativeEngine, isNativeAvailable } from '../dist/infrastructure/index.js';
import { DataAnalyst } from '../dist/application/analysis/data-analyst/analyzer.js';
import chalk from 'chalk';

const projectRoot = path.join(process.cwd(), 'test-project');

async function testInterception() {
  console.log(chalk.bold.blue('\n--- Interception Test: Uneven AI Masking & Introspection ---\n'));

  // Load config
  const config = await loadConfig(undefined, projectRoot);
  console.log(chalk.cyan('Config loaded from:'), projectRoot);
  console.log(chalk.cyan('Masking rules:'), config.security?.mask);

  // Init Native Engine
  if (isNativeAvailable()) {
    console.log(chalk.green('Initializing Native Engine...'));
    await initNativeEngine(config);
  }

  const logger = new Logger(path.join(projectRoot, '.uneven/logs/intercept.log.md'));
  
  // Arguments order: logger, config
  const analyst = new DataAnalyst(logger, config);

  // Use absolute path for DB URL
  const absoluteDbPath = path.join(projectRoot, 'test.db');
  const dbUrl = `sqlite://${absoluteDbPath}`;
  console.log(chalk.yellow('Connecting to:'), dbUrl);
  
  await analyst.connect(dbUrl);

  console.log(chalk.magenta('\nIntrospecting schema and samples...'));
  
  // FIX: Using correct method name discoverTableNames()
  const tables = await analyst.discoverTableNames();
  console.log(chalk.green('Tables found:'), tables.join(', '));

  const schema = await analyst.introspectSchema(tables);

  console.log(chalk.bold('\nInspection Results (What the AI will see):\n'));

  const testTables = ['users_private', 'employee_salaries', 'financial_transactions', 'company_departments'];

  for (const table of schema) {
    if (testTables.includes(table.name)) {
      console.log(chalk.bold.white(`Table: ${table.name}`));
      console.log(chalk.dim(`Columns: ${table.columns.map(c => `${c.name} (${c.type})`).join(', ')}`));
      
      if (table.samples && table.samples.length > 0) {
        console.log(chalk.yellow('Samples:'));
        table.samples.forEach((sample, idx) => {
          console.log(`  Sample ${idx + 1}:`, JSON.stringify(sample, null, 2));
        });
      } else {
        console.log(chalk.red('  No samples found.'));
      }
      console.log(chalk.dim('-'.repeat(40)));
    }
  }

  await analyst.disconnect();
  console.log(chalk.bold.green('\nInterception test complete.\n'));
}

testInterception().catch(err => {
  console.error(chalk.red('Test failed:'), err);
  process.exit(1);
});
