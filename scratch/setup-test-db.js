import sqlite3 from 'sqlite3'
import { join } from 'path'

const dbPath = join(process.cwd(), 'test-project', 'test.db')
const db = new sqlite3.Database(dbPath)

db.serialize(() => {
  db.run("DROP TABLE IF EXISTS financial_data")
  db.run("CREATE TABLE financial_data (id INTEGER PRIMARY KEY, category TEXT, amount REAL, date TEXT)")
  
  const stmt = db.prepare("INSERT INTO financial_data (category, amount, date) VALUES (?, ?, ?)")
  stmt.run("Revenue", 5000.0, "2024-05-01")
  stmt.run("Expenses", 2000.0, "2024-05-02")
  stmt.run("Investment", 1500.0, "2024-05-03")
  stmt.finalize()

  console.log("✓ Test database prepared with financial_data table.")
})

db.close()
