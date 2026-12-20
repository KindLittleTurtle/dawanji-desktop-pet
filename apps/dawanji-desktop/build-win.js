const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tools = { paths: [path.join(__dirname, '../../pets/tiaotiao')] };
const cli = require.resolve('electron-builder/cli.js', tools);
const nsis = require(require.resolve('app-builder-lib/out/targets/nsis/nsisUtil.js', tools));

// The wizard rereads InstallLocation on scope changes and after elevation.
// Normalize the suggested destination at each read, leaving the registry intact
// so electron-builder can still find and remove the previous installation.
const templates = fs.mkdtempSync(path.join(os.tmpdir(), 'dawanji-nsis-'));
process.on('exit', () => fs.rmSync(templates, { recursive: true, force: true, maxRetries: 3 }));
fs.cpSync(nsis.nsisTemplatesDir, templates, { recursive: true });
for (const file of ['multiUser.nsh', 'assistedInstaller.nsh']) {
  const target = path.join(templates, file);
  const source = fs.readFileSync(target, 'utf8');
  const readFolder = /ReadRegStr (\$per(?:User|Machine)InstallationFolder) HK(?:CU|LM) "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation/g;
  if (source.match(readFolder)?.length !== 2) throw new Error(`请核对 ${file} 中的安装路径读取逻辑`);
  let patched = source.replace(readFolder, (line, folder) => `${line}\n    !insertmacro DawanjiDestination ${folder}`);
  if (file === 'assistedInstaller.nsh') {
    // electron-builder's customUninstallPage hook runs after the uninstall section.
    const start = '!insertmacro MUI_UNPAGE_INSTFILES';
    if (source.split(start).length !== 2) throw new Error('请核对卸载页顺序');
    patched = patched.replace(start, '!insertmacro DawanjiUninstallPage\n  ' + start);
  }
  fs.writeFileSync(target, patched);
}
nsis.nsisTemplatesDir = templates;
const args = process.argv.slice(2);
if (!args.includes('--arm64') && !args.includes('--x64')) args.push('--x64');
process.argv = [process.execPath, cli, '--win', 'nsis', 'zip', '--publish', 'never', ...args];
require(cli);
