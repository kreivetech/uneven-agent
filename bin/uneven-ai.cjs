#!/usr/bin/env node

const path = require('path');
const fs = require('fs');
const spawn = require('child_process').spawn;

const platform = process.platform;
const arch = process.arch;
const platformKey = `${platform}-${arch}`;

let binaryName = 'uneven';
if (platform === 'win32') {
  binaryName = 'uneven.exe';
}

const binaryPath = path.join(__dirname, '..', 'bin', platformKey, binaryName);

if (!fs.existsSync(binaryPath)) {
  console.error(`Error: Uneven AI binary for platform ${platformKey} not found.`);
  console.error(`Expected location: ${binaryPath}`);
  console.error(`Please install the correct package for your platform.`);
  process.exit(1);
}

const args = process.argv.slice(2);
const child = spawn(binaryPath, args, { stdio: 'inherit' });

child.on('close', (code) => {
  process.exit(code === null ? 1 : code);
});

child.on('error', (err) => {
  console.error('Failed to start native binary:', err);
  process.exit(1);
});
