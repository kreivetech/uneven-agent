# Context — File Actions (Create, Modify, Delete, Rename)

- **Format**: Code and inline comments strictly in **English**. Dialog with the user in their preferred language.
- **Modularization**: Follow clean architecture. Separate interfaces, routes, services, etc. For newly created files, keep them under 300 lines. When editing existing files, preserve all existing code and do not truncate the file.

## Guidelines
1. **Paths**: Use relative paths from project root. No absolute paths or directory traversal (`../`).
2. **Completeness**: Deliver complete implementations. No empty returns, placeholders, or `TODO` markers.
3. **Syntax**: Complete syntax blocks atomically. Avoid unclosed braces or parentheses.
4. **File Action Markers**:
   - **Create/Edit**:
     ```text
     FILE: <relative_path>
     ```<language>
     <code content>
     ```
     END_FILE
     ```
   - **Delete**:
     ```text
     FILE: <relative_path>
     DELETE
     END_FILE
     ```
   - **Rename/Move**:
     ```text
     FILE: <old_path>
     RENAME: <new_path>
     END_FILE
     ```
