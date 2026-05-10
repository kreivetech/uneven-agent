const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.resolve(__dirname, '../test-project/test.db');
console.log('Checking database at:', dbPath);

try {
  const db = new Database(dbPath);
  
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  console.log('Tables:', tables);
  
  for (const table of tables) {
    const fks = db.prepare(`PRAGMA foreign_key_list(${table.name})`).all();
    console.log(`Foreign keys for ${table.name}:`, fks);
    
    const info = db.prepare(`PRAGMA table_info(${table.name})`).all();
    console.log(`Columns for ${table.name}:`, info.map(c => c.name));
  }
  
  db.close();
} catch (err) {
  console.error('Error checking database:', err);
}
