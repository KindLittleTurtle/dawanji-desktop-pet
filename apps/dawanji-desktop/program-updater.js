const fs = require('node:fs');
const path = require('node:path');
const { updater } = require('./ai-runtime');
const PROJECT_REPO = 'KindLittleTurtle/dawanji-desktop-pet';

function migrateUpdateRepo(repo) {
  return repo == null || String(repo).toLowerCase() === updater.DEFAULT_REPO.toLowerCase() ? PROJECT_REPO : repo;
}

function updateRepo(value) {
  const repo = String(value || '').trim();
  if (repo && !/^[a-z0-9][\w-]*\/[a-z0-9][\w.-]*$/i.test(repo)) throw new Error('更新仓库使用 owner/repo 格式');
  return repo;
}

function releaseAsset(result, platform, arch) {
  if (!result.asset) return null;
  const name = String(result.asset.name || '');
  const prefix = `DawanjiDesktop-${result.latestVersion}-`;
  const expected = {
    win32: [`${prefix}win-${arch}.exe`],
    darwin: [`${prefix}mac-${arch}.dmg`],
    linux: [`${prefix}linux-${arch}.AppImage`, `${prefix}linux-${arch}.deb`,
      ...(arch === 'x64' ? [`${prefix}linux-x86_64.AppImage`, `${prefix}linux-amd64.deb`] : [])],
  }[platform] || [];
  if (!expected.some((filename) => filename.toLowerCase() === name.toLowerCase())) return null;
  return result.asset;
}

async function checkProgramUpdate({ repo, currentVersion, platform = process.platform, arch = process.arch, fetchImpl = fetch }) {
  if (!updateRepo(repo)) throw new Error('请填写大湾鸡桌宠的发布仓库');
  const tagPrefix = repo.toLowerCase() === updater.DEFAULT_REPO.toLowerCase() ? 'dawanji-' : '';
  const release = await updater.checkForUpdates({ repo, currentVersion, platform, arch, installer: true, tagPrefix, fetchImpl });
  return { ...release, asset: releaseAsset(release, platform, arch), repo };
}

async function downloadProgramUpdate({ result, root, mirror, signal, onProgress, fetchImpl = fetch }) {
  if (!result?.updateAvailable || !result.asset) throw new Error('没有可安装的大湾鸡桌宠更新包');
  const asset = result.asset;
  const expectedSha256 = await updater.resolveExpectedSha256({ asset, release: result.release, fetchImpl });
  fs.mkdirSync(root, { recursive: true });
  const directory = fs.mkdtempSync(path.join(root, 'verified-'));
  const destination = path.join(directory, path.basename(asset.name));
  let lastError;
  for (const url of updater.buildDownloadUrls(asset.browser_download_url, mirror)) {
    try {
      await updater.downloadAsset({ asset, url, destination, expectedSha256, signal, onProgress, fetchImpl });
      return destination;
    } catch (error) {
      lastError = error;
      if (signal?.aborted) break;
    }
  }
  fs.rmSync(directory, { recursive: true, force: true });
  throw lastError || new Error('没有可用下载源');
}

module.exports = { checkProgramUpdate, downloadProgramUpdate, releaseAsset, updateRepo, migrateUpdateRepo };
