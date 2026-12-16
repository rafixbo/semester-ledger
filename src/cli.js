#!/usr/bin/env node
// SemesterLedger command line interface.
// Usage:
//   semester-ledger serve [--port 4321] [--db path] [--demo]
//   semester-ledger demo  [--port 4321] [--db path]
//   semester-ledger version
//   semester-ledger doctor [--db path]
import { existsSync, accessSync, constants, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createApp, VERSION } from './server/app.js';
import { openDb, seedDemo, DEMO_EMAIL, DEMO_PASSWORD } from './server/db.js';

const DEFAULT_PORT = 4321;
const DEFAULT_DB = resolve(process.cwd(), 'data', 'semesterledger.db');

function parseArgs(argv) {
  const options = { port: DEFAULT_PORT, db: DEFAULT_DB, demo: false, host: '0.0.0.0' };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' || arg === '-p') options.port = Number(argv[++i]);
    else if (arg.startsWith('--port=')) options.port = Number(arg.slice(7));
    else if (arg === '--db') options.db = resolve(argv[++i]);
    else if (arg.startsWith('--db=')) options.db = resolve(arg.slice(5));
    else if (arg === '--host') options.host = argv[++i];
    else if (arg.startsWith('--host=')) options.host = arg.slice(7);
    else if (arg === '--demo') options.demo = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else positional.push(arg);
  }
  return { command: positional[0] || 'serve', options };
}

function printHelp() {
  console.log(`SemesterLedger ${VERSION} - self-hosted student finance

Commands:
  serve [--port ${DEFAULT_PORT}] [--db path] [--demo]   Start the server
  demo  [--port ${DEFAULT_PORT}] [--db path]            Seed demo data and start
  version                                              Print version
  doctor [--db path]                                   Check runtime and database

Demo login (only after --demo / demo): ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}

function serve(options) {
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) {
    console.error(`Invalid port: ${options.port}`);
    process.exit(1);
  }
  const app = createApp({ dbPath: options.db });
  if (options.demo) {
    const demo = seedDemo(app.db);
    console.log(`Demo data ready for ${demo.email} (password: ${DEMO_PASSWORD})`);
  }
  app.listen(options.port, options.host, () => {
    const address = app.address();
    console.log(`SemesterLedger ${VERSION} listening on http://${options.host}:${address.port}`);
    console.log(`Database: ${options.db}`);
  });
  const shutdown = (signal) => {
    console.log(`\n${signal} received, shutting down...`);
    app.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  return app;
}

function doctor(options) {
  let ok = true;
  const [major] = process.versions.node.split('.').map(Number);
  const nodeOk = major >= 22;
  console.log(`Node.js: ${process.version} ${nodeOk ? '(ok, >= 22)' : '(TOO OLD, need >= 22)'}`);
  if (!nodeOk) ok = false;

  try {
    mkdirSync(dirname(options.db), { recursive: true });
    accessSync(dirname(options.db), constants.W_OK);
    console.log(`Database directory writable: ${dirname(options.db)} (ok)`);
  } catch (err) {
    console.log(`Database directory writable: NO (${err.message})`);
    ok = false;
  }

  try {
    const existed = existsSync(options.db);
    const db = openDb(options.db);
    const tables = ['users', 'wallets', 'categories', 'transactions', 'budgets',
      'goals', 'subscriptions', 'groups', 'rules', 'audit_log', 'notifications'];
    console.log(`Database: ${options.db} (${existed ? 'existing' : 'created'})`);
    for (const table of tables) {
      const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
      console.log(`  ${table}: ${n}`);
    }
    db.close();
  } catch (err) {
    console.log(`Database open: FAILED (${err.message})`);
    ok = false;
  }

  console.log(ok ? 'Doctor: all checks passed.' : 'Doctor: problems found (see above).');
  process.exit(ok ? 0 : 1);
}

const { command, options } = parseArgs(process.argv.slice(2));
if (options.help || command === 'help') {
  printHelp();
} else if (command === 'version' || command === '--version' || command === '-v') {
  console.log(VERSION);
} else if (command === 'doctor') {
  doctor(options);
} else if (command === 'demo') {
  serve({ ...options, demo: true });
} else if (command === 'serve') {
  serve(options);
} else {
  console.error(`Unknown command: ${command}\n`);
  printHelp();
  process.exit(1);
}
