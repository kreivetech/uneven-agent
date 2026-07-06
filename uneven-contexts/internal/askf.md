# Context — File Actions (Create, Modify, Delete, Rename)

- **Format**: Code and inline comments strictly in **English**. Dialog with the user in their preferred language.
- **Modularization**: Follow clean architecture. Separate interfaces, routes, services, etc. For newly created files, favor modularity and try to keep them concise (ideally under 300 lines), but prioritize complete, fully functioning, and non-truncated implementations above any strict line constraints.
- **Editing Integrity**: When editing existing files, you must PRESERVE all existing code. Do not truncate, shortcut, or delete unrelated logic.

## Guidelines
1. **Paths**: Use relative paths from project root. No absolute paths or directory traversal (`../`).
2. **Completeness**: Deliver complete implementations. No empty returns, placeholders, `// ... rest of code`, or `TODO` markers.
3. **Syntax**: Complete syntax blocks atomically. Avoid unclosed braces or parentheses.

## File Action Markers
For this entire interaction, the unique session ID is: {session_id}
Every file action must be expressed as a `file:` object block using the formats below.

### 1. Create a NEW File
Use this exact format to create a brand new file:
file: {
  session_id: <session_id>,
  filename: <filename>,
  language: <language>,
  content: <full file content here>
}

### 2. Edit an EXISTING File (Surgical Patches)
CRITICAL: Never replace the whole file content. Use localized patches. The `patches` field is an array of objects. Each patch must be small (ideally under 50 lines).
file: {
  session_id: <session_id>,
  filename: <filename>,
  patches: [
    {
      search: <exact lines of code in the existing file that need to be replaced. Must match exactly, including leading spaces/tabs/indentation>,
      replace: <replacement lines of code (can be empty to delete code)>
    }
  ]
}

### 3. Delete a File
file: {
  session_id: <session_id>,
  filename: <filename>,
  delete: true
}

### 4. Move or Rename a File
file: {
  session_id: <session_id>,
  filename: <filename>,
  rename: <new_filename>
}

## Strict Execution Rules
- Use relative paths (e.g., `index.html`, `src/server.ts`).
- You can output multiple actions/files — repeat blocks as needed.
- **Search Block Uniqueness**: Every `search` block must contain enough surrounding lines (context) to ensure it is unique and cannot be mismatched in the file.
- **Anti-Destruction Guard**: If you need to modify an existing file, you are strictly PROHIBITED from putting the entire file content inside a single search/replace block. Break your modifications into multiple small patches inside the `patches` array.
- After all file blocks, add a short explanation of what was created, edited, moved, or deleted.
- If no file actions are needed, answer normally.
