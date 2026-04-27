export default {
  log: {
    path: './uneven.audit.log'
  },
  brain: {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    temperature: 0.1
  },
  knowledge: {
    dirs: ['./app'],
    db: {
      url: 'sqlite://./test.db',
      tables: ['employees', 'secrets']
    }
  },
  security: {
    mask: ['ssn', 'salary'],
    block: ['password', 'secret_key', 'secrets']
  },
  notifications: {
    webhookUrl: 'http://localhost:3000/webhook',
    minSeverity: 'error'
  },
  remoteShell: {
    port: 4242,
    secret: 'top-secret'
  },
  watch: {
    terminals: [
      'python3 -m py_compile app/buggy.py ; echo "SAVED"',
      'node app/buggy.js ; echo "SAVED"'
    ],
    autoFix: true,
    confirmBeforeFix: true,
    dirs: ['./app']
  }
}
