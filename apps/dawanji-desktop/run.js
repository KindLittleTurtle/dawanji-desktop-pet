const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const electron = require('electron');
const args = [__dirname, ...process.argv.slice(2)];
const smoke = args.includes('--smoke');
// This source launcher uses the same Windows development mode as TiaoTiao.
if (process.platform === 'win32' && !args.includes('--no-sandbox')) args.push('--no-sandbox');
const profile = smoke ? fs.mkdtempSync(path.join(__dirname, '.smoke-')) : null;
const env = profile ? { ...process.env, DAWANJI_SMOKE_PROFILE: profile } : process.env;
const child = spawn(electron, args, { stdio: 'inherit', env });
child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code) => {
  if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exitCode = code ?? 1;
});
