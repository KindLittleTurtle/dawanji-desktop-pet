const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { readCharacter, readProfile } = require('./catalog');
const { roleContext, updater } = require('./ai-runtime');
const { revision: builtin } = require('./role-version.json');
const repo = 'KindLittleTurtle/dawanji-desktop-pet';
const tag = 'characters-v1';
const api = 'https://api.github.com/repos/' + repo + '/releases/tags/' + tag;
const base = 'https://github.com/' + repo + '/releases/download/' + tag + '/';
const assetsPage = 'https://github.com/' + repo + '/releases/expanded_assets/' + tag;
const manifestLimit = 1048576;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = /^[0-9a-f]{64}$/;
const identifier = /^[a-z][a-z0-9_-]{0,39}$/;
const positive = x => Number.isSafeInteger(x) && x > 0 && x < 1e9;
const text = x => typeof x === 'string' && x.trim() && x.length <= 2048;
function check(ok, reason = '角色包格式不正确') { if (!ok) throw Error(reason); }
function validate(data) {
  const { schema, revision, network, roles } = data;
  check(schema === 1 && positive(revision) && revision >= builtin, '角色包不兼容或低于内置版本');
  check(Array.isArray(roles) && roles.length >= 2 && roles.length <= 12);
  check(text(network.overview) && network.connections.every(text) && Object.values(network.groups)
    .every(group => Object.values(group).every(text)));
  const ids = new Set();
  for (const role of roles) {
    const { id, name, selfReference, lines, mediaVersion, desktop, android } = role;
    check(identifier.test(id) && !Object.hasOwn(Object.prototype, id) && !ids.has(id));
    ids.add(id);
    check(text(name) && name.length <= 32 && text(selfReference) && selfReference.length <= 32 && positive(mediaVersion));
    check(lines.length === 4 && lines.every(group => group.every(s => text(s) && s.length <= 90) && new Set(group).size > 1));
    check(role.essentials.length >= 2 && role.essentials.every(text) && text(role.proactiveBrief));
    check(role.topics.every(t => t.keys.length && t.keys.every(text) && t.notes.length && t.notes.every(text)));
    readProfile(role);
    check(hash.test(desktop.sha256) && positive(desktop.size) && desktop.size <= 96 * 1048576);
    check(hash.test(android.sha256) && positive(android.size) && android.size <= 16 * 1048576);
  }
  check(ids.has('tiaotiao') && ids.has('yunduo'));
  return data;
}

async function download(url, limit, fetchImpl, timeout = 10000) {
  const signal = AbortSignal.timeout(timeout);
  try {
    return await readBytes(url, limit, fetchImpl, signal);
  } catch (error) {
    if (signal.aborted || ['TimeoutError','AbortError'].includes(error.name) || error.cause?.code === 'UND_ERR_CONNECT_TIMEOUT')
      throw Error('连接超时，请稍后重试');
    if (error instanceof TypeError || error.message === 'fetch failed' || error.code?.startsWith('E'))
      throw Error('网络连接失败，请检查网络后重试');
    throw error;
  }
}

async function readBytes(url, limit, fetchImpl, signal) {
  let response;
  for (let n = 0; n < 4; n++) {
    response = await fetchImpl(url, { signal, redirect: 'manual', headers: { 'User-Agent': 'Dawanji-Characters' } });
    if (response.status === 200) break;
    await response.body?.cancel();
    if (url === api && (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0'))) {
      const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
      const when = reset > Date.now() && Number.isFinite(reset) ? '，可在本地时间 ' + new Date(reset).toLocaleTimeString('zh-CN') + ' 后重试' : '';
      throw Error('GitHub API 已限流' + when);
    }
    check([301,302,303,307,308].includes(response.status), '请求失败（HTTP ' + response.status + '）');
    const location = response.headers.get('location');
    check(location && n < 3, '角色下载地址不受支持');
    const next = new URL(location, url);
    check(['https://github.com','https://release-assets.githubusercontent.com','https://objects.githubusercontent.com'].includes(next.origin)
      && !next.username && !next.password, '角色下载地址不受支持');
    url = next.href;
  }
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw Error('角色文件超出大小限制');
  }
  const parts = [];
  let total = 0;
  for await (const part of response.body) {
    total += part.length;
    check(total <= limit, '角色文件超出大小限制');
    parts.push(part);
  }
  return Buffer.concat(parts);
}
function newest(assets) {
  const revisionOf = a => Number(a.name.slice(6, -5));
  const item = assets.filter(a => /^roles-[1-9]\d{0,8}\.json$/.test(a.name))
    .sort((a,b) => revisionOf(b) - revisionOf(a))[0];
  check(item, '没有可用的角色包');
  check(/^sha256:[0-9a-f]{64}$/.test(item.digest), '官方角色清单缺少有效校验值');
  return { name: item.name, revision: revisionOf(item), sha256: item.digest.slice(7), size: item.size };
}

// Trust only GitHub for the manifest hash. The HTML lists rounded sizes, so use
// the byte cap and the digest, never a size inferred from the displayed KB.
function pageManifest(html) {
  const assets = [];
  const prefix = new URL(base).pathname;
  for (const [, row] of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const href = row.match(/<a\b[^>]*\bhref=["']([^"']+)["']/i)?.[1];
    if (!href?.startsWith(prefix)) continue;
    const digests = new Set(row.match(/\bsha256:[0-9a-f]{64}\b/g));
    assets.push({ name: href.slice(prefix.length), digest: digests.size === 1 ? [...digests][0] : null });
  }
  return newest(assets);
}

async function manifestInfo(fetchImpl) {
  try {
    const release = JSON.parse(await download(api, 4 * manifestLimit, fetchImpl));
    check(!release.draft && release.tag_name === tag && Array.isArray(release.assets), '官方角色发布记录无效');
    const item = newest(release.assets);
    check(positive(item.size) && item.size <= manifestLimit, '角色清单大小无效');
    return item;
  } catch (apiError) {
    try {
      return pageManifest((await download(assetsPage, 4 * manifestLimit, fetchImpl)).toString('utf8'));
    } catch (pageError) {
      const reason = apiError instanceof SyntaxError ? 'GitHub 返回的发布记录无效' : apiError.message;
      throw Error('检查角色更新失败：' + reason + '。官方发布页也未能读取：' + pageError.message);
    }
  }
}

async function verifiedFile(name, expected, mirror, fetchImpl, label) {
  const mode = mirror === 'auto' || Object.hasOwn(updater.DOWNLOAD_MIRRORS, mirror) ? mirror : 'direct';
  const urls = updater.buildDownloadUrls(base + name, mode);
  const failures = [];
  for (const url of urls) {
    try {
      const timeout = expected.size > manifestLimit ? 120000 : url === base + name ? 25000 : 8000;
      const bytes = await download(url, expected.size ?? manifestLimit, fetchImpl, timeout);
      check((expected.size == null || bytes.length === expected.size) && sha(bytes) === expected.sha256, '校验失败');
      return bytes;
    } catch (error) {
      failures.push(new URL(url).hostname + ' ' + error.message);
    }
  }
  throw Error(label + '下载失败：' + failures.join('；'));
}

async function latest(fetchImpl, mirror) {
  const item = await manifestInfo(fetchImpl);
  const bytes = await verifiedFile(item.name, item, mirror, fetchImpl, '角色清单');
  const data = validate(JSON.parse(bytes));
  check(data.revision === item.revision);
  return data;
}

// Only fixed manifest names and flat image files are materialized. No scripts, links or arbitrary paths.
function extract(folder, bytes, role) {
  const { art, actions, config } = JSON.parse(bytes);
  check(config.name === role.name && config.version === 1 && !config.personaFile && !config.animations);
  fs.mkdirSync(path.join(folder, 'assets'));
  for (const [file, encoded] of Object.entries(art)) {
    check(/^[a-zA-Z0-9_-]+\.(webp|png)$/.test(file));
    const image = Buffer.from(encoded, 'base64');
    check(image.length > 24 && (file.endsWith('.webp') ? image.toString('ascii',8,12) === 'WEBP'
      : image.toString('hex',0,8) === '89504e470d0a1a0a'));
    fs.writeFileSync(path.join(folder, 'assets', file), image, { flag: 'wx' });
  }
  const write = (file, data) => fs.writeFileSync(path.join(folder, file), JSON.stringify(data), { flag: 'wx' });
  write('character.json', { ...config, persona: '角色设定由清单提供' });
  write('actions.json', actions);
  const pet = readCharacter(folder, role.id, false);
  check(pet.actions.pat && pet.actions.run && pet.actions.wave);
}
function createUpdater(root, fetchImpl = fetch) {
  const marker = path.join(root, 'active.json');
  function read() {
    if (!fs.existsSync(marker)) return null;
    const data = JSON.parse(fs.readFileSync(marker, 'utf8'));
    return data.revision < builtin ? null : validate(data);
  }
  const mediaPath = role => path.join(root, role.desktop.sha256, role.id);
  const installed = id => path.join(__dirname, 'characters', id, 'character.json');
  const needs = role => !fs.existsSync(installed(role.id)) ||
    JSON.parse(fs.readFileSync(installed(role.id))).mediaVersion < role.mediaVersion;
  function apply(local, data) {
    if (!data) return local;
    const catalog = Object.assign(Object.create(null), local.catalog);
    const errors = [...local.errors];
    for (const role of data.roles) {
      const { id, lines } = role;
      const pet = catalog[id];
      // Never resurrect a removed builtin or replace a user's unrelated character.
      if (fs.existsSync(installed(id)) ? !pet : pet || errors.some(e => e.id === id)) continue;
      const defaults = pet ? JSON.parse(fs.readFileSync(installed(id))) : {};
      const next = needs(role) ? readCharacter(mediaPath(role), id, false) : pet;
      const profile = { roleId: id, ...readProfile(role), network: data.network };
      if (pet) {
        profile.persona = pet.profile.persona;
        if (pet.customProfile) {
          Object.assign(profile, pet.profile);
          errors.push({ id, message: '已保留你修改的角色设定，仍使用本地版本。' });
        }
        if (pet.profile.customBrief) Object.assign(profile, { customBrief: true, brief: pet.brief });
      }
      catalog[id] = { ...next, profile, lines, name: pet && pet.name !== defaults.name ? pet.name : role.name,
        selfReference: pet && pet.selfReference !== defaults.selfReference ? pet.selfReference : role.selfReference,
        persona: roleContext(profile, '', 6600, [], false) };
    }
    return { catalog, errors };
  }
  let unavailable = false;
  function load(local) {
    try {
      const result = apply(local, read());
      unavailable = false;
      return result;
    } catch {
      unavailable = true;
      return { catalog: local.catalog, errors: [...local.errors, {id:'角色包',message:'缓存不可用，已使用本地角色。请重新检查角色更新。'}] };
    }
  }
  function revision() { try { return unavailable ? 0 : read()?.revision || 0; } catch { return 0; } }
  function save(data) {
    if (!data) return fs.rmSync(marker, { force: true });
    fs.mkdirSync(root, {recursive:true});
    const temp = marker + randomUUID();
    fs.writeFileSync(temp, JSON.stringify(data), {flag:'wx'});
    try { fs.renameSync(temp, marker); } finally { fs.rmSync(temp, {force:true}); }
  }
  async function prepare(data, mirror) {
    validate(data);
    check(data.revision > revision(), '当前角色包已是最新版');
    for (const role of data.roles.filter(needs)) {
      const {sha256} = role.desktop;
      const dest = mediaPath(role);
      if (fs.existsSync(dest)) {
        try { readCharacter(dest, role.id, false); continue; }
        catch { fs.renameSync(dest, dest + '.broken-' + randomUUID()); }
      }
      const bytes = await verifiedFile('desktop-' + sha256 + '.json', role.desktop, mirror, fetchImpl, '角色素材');
      fs.mkdirSync(path.dirname(dest), {recursive:true});
      const stage = fs.mkdtempSync(path.join(path.dirname(dest), '.stage-'));
      try { extract(stage, bytes, role); fs.renameSync(stage, dest); }
      finally { fs.rmSync(stage, { recursive:true, force:true }); }
    }
  }
  function activate(data, local, refresh) {
    check(data);
    apply(local, validate(data));
    let before;
    try { before = read(); } catch { before = null; }
    check(unavailable || data.revision > (before?.revision || 0), '当前角色包已是最新版');
    const wasUnavailable = unavailable;
    save(data);
    unavailable = false;
    try { refresh(); } catch (error) { unavailable = wasUnavailable; save(before); throw error; }
  }
  return { revision, load, prepare, activate, latest: mirror => latest(fetchImpl, mirror),
    bytes: data => data.roles.filter(role => needs(role) && !fs.existsSync(mediaPath(role))).reduce((n,r)=>n+r.desktop.size,0) };
}
module.exports = { createUpdater, validate, sha };
