#!/usr/bin/env node
import { readFileSync, unlinkSync } from 'node:fs';
import { RUNTIME_FILE } from './env.mjs';

let runtime;
try { runtime = JSON.parse(readFileSync(RUNTIME_FILE, 'utf8')); } catch {
  console.log('FreeRouter remote is not running.');
  process.exit(0);
}

for (const pid of [runtime.supervisor, runtime.app, runtime.tunnel]) {
  if (!pid) continue;
  try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
}
try { unlinkSync(RUNTIME_FILE); } catch { /* already gone */ }
console.log('FreeRouter remote stopped.');
