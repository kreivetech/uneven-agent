export default {
  brain: {
    provider: 'gemini',
    model: 'gemini-2.0-flash',
    temperature: 0.1
  },
  knowledge: {
    dirs: ['./app'],
    db: {
      url: 'sqlite://./test.db',
      tables: ['employees']
    }
  },
  security: {
    mask: ['ssn', 'salary'],
    block: ['password', 'secret_key']
  },
  watch: {
    terminal: 'python3 -m py_compile app/buggy.py ; echo "SAVED"',
    autoFix: true,
    confirmBeforeFix: true,
    dirs: ['./app']
  }
}
