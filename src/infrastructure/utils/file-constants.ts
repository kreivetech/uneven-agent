/**
 * Global File System Constants
 * 
 * Defines ignored directories, supported extensions, and sensitive file patterns
 * used across the engine for indexing, searching, and filtering.
 */

export const IGNORED_DIRS = new Set([
  'node_modules', 'dist', 'build', 'target', 'bin', 'obj',
  'venv', 'env', '__pycache__', '.git', '.svn', '.hg', '.uneven',
  'tests', 'test', 'spec', 'mocks', '__tests__',
])

export const SUPPORTED_EXTENSIONS = new Set([
  // Web & Frontend (Frameworks: React, Vue, Svelte, Astro, etc.)
  '.ts', '.tsx', '.js', '.jsx', '.vue', '.svelte', '.astro', '.html', '.css', '.scss', '.sass', '.less', '.pcss', '.styl',
  '.json', '.md', '.txt', '.yaml', '.yml', '.sql', '.xml', '.svg', '.graphql', '.gql',
  // Templating
  '.pug', '.jade', '.twig', '.hbs', '.ejs', '.liquid',
  // Backend & Systems (Rust, Go, C++, Java, C#, PHP, Ruby, etc.)
  '.rs', '.py', '.pyi', '.go', '.java', '.kt', '.kts', '.swift', '.m', '.h', '.cpp', '.c', '.cc', '.hh', '.hpp',
  '.cs', '.lua', '.php', '.rb', '.ex', '.exs', '.erl', '.hrl', '.fs', '.nim', '.zig', '.sol',
  // Functional Programming
  '.scala', '.sc', '.groovy', '.clj', '.cljs', '.cljc', '.edn', '.hs', '.lhs', '.ml', '.mli', '.pl', '.pro', '.lisp', '.scm', '.cl', '.el',
  // Data Science, AI & Analysis
  '.r', '.jl', '.ipynb', '.f', '.f90', '.f95',
  // Infrastructure, DevOps & Config
  '.toml', '.prisma', '.proto', '.dockerfile', '.dockerignore', '.tf', '.tfvars', '.hcl', '.ini', '.conf', '.editorconfig', '.env.example',
  '.sh', '.bash', '.zsh', '.cbl', '.cob', '.asm', '.s', '.v', '.vhdl',
  // Documents & Data
  '.xls', '.xlsx', '.csv', '.docx', '.pdf',
])

export const IGNORED_EXTENSIONS = new Set(['.env', '.pem', '.key', '.crt', '.pfx', '.db-shm', '.db-wal'])
