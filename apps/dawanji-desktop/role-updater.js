const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { readCharacter, readProfile } = require('./catalog');
const { roleContext } = require('./ai-runtime');
const { revision: builtin } = require('./role-version.json');
const repo = 'KindLittleTurtle/dawanji-desktop-pet';
const tag = 'characters-v1';
const api = 'https://api.github.com/repos/' + repo + '/releases/tags/' + tag;
const base = 'https://github.com/' + repo + '/releases/download/' + tag + '/';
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

async function download(url, limit, fetchImpl) {
  const controller = AbortSignal.timeout(limit > 1048576 ? 120000 : 25000);
  let response;
  for (let n = 0; n < 4; n++) {
    response = await fetchImpl(url, { signal: controller, redirect: 'manual', headers: { 'User-Agent': 'Dawanji-Characters' } });
    if (response.status === 200) break;
    check([301,302,303,307,308].includes(response.status), 'GitHub 暂时无法提供角色包，请稍后重试');
    const next = new URL(response.headers.get('location'), url);
    check(['https://github.com','https://release-assets.githubusercontent.com','https://objects.githubusercontent.com'].includes(next.origin)
      && !next.username && !next.password, '角色下载地址不受支持');
    url = next.href;
  }
  check(response.status === 200 && Number(response.headers.get('content-length')) <= limit);
  const parts = [];
  let total = 0;
  for await (const part of response.body) {
    total += part.length;
    check(total <= limit, '角色文件超出大小限制');
    parts.push(part);
  }
  return Buffer.concat(parts);
}
async function latest(fetchImpl = fetch) {
  const release = JSON.parse(await download(api, 4 * 1048576, fetchImpl));
  check(!release.draft && release.tag_name === tag);
  const assets = release.assets.filter(a => /^roles-[1-9]\d{0,8}\.json$/.test(a.name));
  const revisionOf = a => Number(a.name.slice(6, -5));
  const item = assets.sort((a,b) => revisionOf(b) - revisionOf(a))[0];
  check(item && positive(item.size) && item.size <= 1048576, '没有可用的角色包');
  const bytes = await download(base + item.name, item.size, fetchImpl);
  check(bytes.length === item.size && 'sha256:' + sha(bytes) === item.digest, '角色清单校验失败');
  const data = validate(JSON.parse(bytes));
  check(data.revision === revisionOf(item));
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
  function load(local) {
    try { return apply(local, read()); }
    catch { return { catalog: local.catalog, errors: [...local.errors, {id:'角色包',message:'缓存不可用，已使用本地角色。请恢复内置后重试。'}] }; }
  }
  function revision() { try { return read()?.revision || 0; } catch { return 0; } }
  function save(data) {
    if (!data) return fs.rmSync(marker, { force: true });
    fs.mkdirSync(root, {recursive:true});
    const temp = marker + randomUUID();
    fs.writeFileSync(temp, JSON.stringify(data), {flag:'wx'});
    try { fs.renameSync(temp, marker); } finally { fs.rmSync(temp, {force:true}); }
  }
  async function prepare(data) {
    validate(data);
    check(data.revision > revision(), '当前角色包已是最新版');
    for (const role of data.roles.filter(needs)) {
      const {sha256, size} = role.desktop;
      const dest = mediaPath(role);
      if (fs.existsSync(dest)) {
        try { readCharacter(dest, role.id, false); continue; }
        catch { fs.renameSync(dest, dest + '.broken-' + randomUUID()); }
      }
      const bytes = await download(base + 'desktop-' + sha256 + '.json', size, fetchImpl);
      check(bytes.length === size && sha(bytes) === sha256, '角色素材校验失败');
      fs.mkdirSync(path.dirname(dest), {recursive:true});
      const stage = fs.mkdtempSync(path.join(path.dirname(dest), '.stage-'));
      try { extract(stage, bytes, role); fs.renameSync(stage, dest); }
      finally { fs.rmSync(stage, { recursive:true, force:true }); }
    }
  }
  function activate(data, local, refresh) {
    if (data) apply(local, validate(data));
    let before;
    try { before = read(); } catch { before = null; }
    if (data) check(data.revision > (before?.revision || 0), '当前角色包已是最新版');
    save(data);
    try { refresh(); } catch (error) { save(before); throw error; }
  }
  return { revision, load, prepare, activate, latest: () => latest(fetchImpl),
    bytes: data => data.roles.filter(role => needs(role) && !fs.existsSync(mediaPath(role))).reduce((n,r)=>n+r.desktop.size,0) };
}
module.exports = { createUpdater, validate, sha };
