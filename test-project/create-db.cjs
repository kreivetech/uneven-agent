const sqlite = require('better-sqlite3');
const db = sqlite('test.db');

db.exec(`
  CREATE TABLE employees (
    id INTEGER PRIMARY KEY,
    name TEXT,
    ssn TEXT,
    salary INTEGER,
    password TEXT
  );
`);

const insert = db.prepare('INSERT INTO employees (name, ssn, salary, password) VALUES (?, ?, ?, ?)');
insert.run('Alice', '123-45-678', 5000, 'secret123');
insert.run('Bob', '987-65-432', 6000, 'password456');

db.close();
console.log('Database test.db created successfully.');
