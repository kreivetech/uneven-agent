const fs = require('fs');
const path = require('path');

const dirsToScan = ['src', 'crates', 'examples', '.'];
const excludeDirs = ['node_modules', 'dist', 'target', '.git', '.uneven', 'models'];

function walk(dir) {
    let results = [];
    const list = fs.readdirSync(dir);
    for (const file of list) {
        if (excludeDirs.includes(file)) continue;
        const filePath = path.resolve(dir, file);
        const stat = fs.statSync(filePath);
        if (stat && stat.isDirectory()) {
            results = results.concat(walk(filePath));
        } else {
            if (filePath.endsWith('.ts') || filePath.endsWith('.rs') || filePath.endsWith('.md') || filePath.endsWith('.sh') || filePath.endsWith('.json')) {
                // Ignore self and package lock
                if (!filePath.endsWith('replace.js') && !filePath.endsWith('package-lock.json')) {
                    results.push(filePath);
                }
            }
        }
    }
    return results;
}

let files = [];
for (const d of dirsToScan) {
    if (d === '.') {
        const list = fs.readdirSync(d);
        for (const file of list) {
            if (fs.statSync(file).isFile() && file.endsWith('.md')) {
                files.push(path.resolve(d, file));
            }
        }
    } else if (fs.existsSync(d)) {
        files = files.concat(walk(d));
    }
}

let replacementsMade = 0;

for (const file of files) {
    // Skip this very script or package.json for now to avoid breaking project name unexpectedly unless we control it
    if (file.endsWith('replace.js')) continue;

    let content = fs.readFileSync(file, 'utf8');
    let original = content;

    // Special cases
    content = content.replace(/T I M O R O/g, 'U N E V E N   A I');
    content = content.replace(/TIMORO_WRITE_LOCK_PROTOCOL/g, 'UNEVEN_WRITE_LOCK_PROTOCOL');
    content = content.replace(/TIMORO_FOR_LLM_AGENTS/g, 'UNEVEN_FOR_LLM_AGENTS');
    content = content.replace(/TIMORO_SECURITY_CONTEXT/g, 'UNEVEN_SECURITY_CONTEXT');
    content = content.replace(/TIMORO_SESSION_PROTOCOL/g, 'UNEVEN_SESSION_PROTOCOL');
    content = content.replace(/TIMORO_DEBUG/g, 'UNEVEN_DEBUG');
    
    // Config files
    content = content.replace(/timoro\.config\.ts/g, 'uneven.config.ts');
    content = content.replace(/\.timoro/g, '.uneven');

    // General Words (case sensitive)
    content = content.replace(/TIMORO/g, 'UNEVEN');
    content = content.replace(/Timoro/g, 'Uneven');
    content = content.replace(/timoro/g, 'uneven');

    if (content !== original) {
        fs.writeFileSync(file, content, 'utf8');
        console.log(`Updated: ${file}`);
        replacementsMade++;
    }
}

console.log(`Done! ${replacementsMade} files updated.`);
