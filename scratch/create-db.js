import Database from 'better-sqlite3';
import path from 'path';

const dbPath = path.resolve('test-project/app/test.db');
const db = new Database(dbPath);

db.exec(`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT,
    email TEXT,
    salary REAL,
    ssn TEXT
  );

  INSERT INTO users (name, email, salary, ssn) VALUES 
  ('John Doe', 'john@example.com', 75000.0, '123-45-6789'),
  ('Jane Smith', 'jane@secret.com', 95000.0, '987-65-4321');
`);

db.close();
console.log('Test database created at:', dbPath);
