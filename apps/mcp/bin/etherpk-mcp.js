#!/usr/bin/env node
// `git` is an entry of its own: the process that listens for a browser loads nothing of the account.
await import(process.argv[2] === 'git' ? '../dist/git-bridge.js' : '../dist/main.js')
