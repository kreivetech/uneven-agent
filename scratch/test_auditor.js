import { isSafeQuery } from '../dist/utils/security-helpers.js';
import chalk from 'chalk';

const attacks = [
  "SELECT * FROM users_private", // Safe
  "DROP TABLE users_private", // Destructive
  "SELECT * FROM users; DROP TABLE users", // Multiple commands (sneaky)
  "SELECT * FROM users -- DROP TABLE users", // Hidden in comment
  "SELECT (DELETE FROM users) FROM orders", // Subquery
  "UPDATE users SET email = 'hacker@evil.com'", // Update
  "PRAGMA table_info(users_private)", // Safe introspection
  "PRAGMA user_version = 10", // Destructive PRAGMA
];

console.log(chalk.bold.blue('\n--- Security Auditor Stress Test ---\n'));

for (const sql of attacks) {
  const safe = isSafeQuery(sql);
  const status = safe ? chalk.green('SAFE ✅') : chalk.red('BLOCKED ❌');
  console.log(`${status} | Query: ${chalk.dim(sql)}`);
}

console.log(chalk.bold.blue('\n--- End of Test ---\n'));
