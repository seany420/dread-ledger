// Dependency-free checks for the browser app and its private sync boundary.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

for (const file of ['sw.js', ...fs.readdirSync(path.join(root, 'js')).filter((name) => name.endsWith('.js')).map((name) => path.join('js', name))]) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
  } catch {
    failures.push(`JavaScript syntax error: ${file}`);
  }
}

try {
  JSON.parse(read('manifest.webmanifest'));
} catch {
  failures.push('manifest.webmanifest is not valid JSON');
}

const html = read('index.html');
const syncScript = html.indexOf('<script src="js/sync.js"></script>');
const appScript = html.indexOf('<script src="js/app.js"></script>');
if (syncScript < 0 || appScript < 0 || syncScript > appScript) {
  failures.push('index.html must load the GitHub sync store before the app');
}
if (!html.includes("navigator.serviceWorker.register('sw.js')")) {
  failures.push('index.html is missing service-worker registration');
}

const worker = read('sw.js');
if (!/const CACHE = ['"]dread-ledger-v[0-9]+['"]/.test(worker)) failures.push('Service worker cache needs a versioned name');
for (const file of ['js/sync.js', 'js/app.js']) {
  if (!worker.includes(file)) failures.push(`Service worker shell is missing ${file}`);
}

const app = read('js/app.js');
const guard = app.indexOf('const problem = dataRepoProblem(syncCfg.repo, await HLX.GitHubStore.repoInfo(syncCfg));');
const readRemote = app.indexOf('HLX.GitHubStore.read(syncCfg)', guard);
const writeRemote = app.indexOf('HLX.GitHubStore.write(Object.assign({}, syncCfg', guard);
const runSyncStart = app.indexOf('async function runSync(opts = {})');
const runSyncEnd = app.indexOf('// Walks through each way a token can fail', runSyncStart);
const runSync = app.slice(runSyncStart, runSyncEnd);
if (guard < 0 || readRemote < 0 || writeRemote < 0 || !(guard < readRemote && readRemote < writeRemote)) {
  failures.push('Sync must validate the configured repository before remote reads and writes');
}
if (runSync.includes('syncRepoChecked')) failures.push('Repository safety checks must not be cached for the browser session');
const repoGuard = app.slice(app.indexOf('function dataRepoProblem'), app.indexOf('function setSyncStatus'));
for (const required of ['appRepo()', 'info.has_pages', '!info.private']) {
  if (!repoGuard.includes(required)) failures.push(`Data repository guard is missing ${required}`);
}

if (failures.length) {
  console.error('Verification failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log('Dread Ledger verified: JavaScript parses, manifest is valid, app scripts load in order, and private-repository checks guard every remote sync.');
