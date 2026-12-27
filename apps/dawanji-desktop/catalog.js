const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { roleContext } = require('./ai-runtime');

const bundled = path.join(__dirname, 'characters');
const packagedContent = process.resourcesPath && path.join(process.resourcesPath, 'pet-content');
const workspace = packagedContent && fs.existsSync(packagedContent) ? packagedContent : path.resolve(__dirname, '../..');
const ID = /^[a-z][a-z0-9_-]{0,39}$/;
const IMAGE = /\.(?:webp|png|jpg|jpeg|gif)$/i;

function json(filename) {
  const stat = fs.statSync(filename);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('清单应是 2 MB 以内的 JSON 文件');
  return JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
}

function inDirectory(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.includes('\\') || relative.includes(':')) {
    throw new Error('素材和设定必须使用角色目录内的相对路径');
  }
  const resolved = fs.realpathSync(path.resolve(root, relative));
  const inside = path.relative(fs.realpathSync(root), resolved);
  if (inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) throw new Error('角色文件不能指向目录外');
  return resolved;
}

function characterFile(root, relative, isBundled) {
  return isBundled && typeof relative === 'string' && relative.startsWith('@workspace/')
    ? inDirectory(workspace, relative.slice('@workspace/'.length)) : inDirectory(root, relative);
}

function jumpProfile() {
  const root = path.join(workspace, 'pets/tiaotiao/assets');
  const { essentials, topics } = json(path.join(root, 'character.json'));
  const { proactiveBrief } = json(path.join(root, 'character-brief.json'));
  return { essentials, topics, proactiveBrief };
}

function readProfile(data) {
  const strings = values => Array.isArray(values) && values.every(value => typeof value === 'string');
  if (!strings(data.essentials) || !Array.isArray(data.topics) ||
      !data.topics.every(section => strings(section?.keys) && strings(section.notes)) ||
      typeof data.proactiveBrief !== 'string' || !strings(data.extra || [])) {
    throw new Error('请检查 persona.json 的核心设定、话题、气泡与补充条目');
  }
  const { essentials, topics, proactiveBrief } = data;
  return { essentials, topics, proactiveBrief, persona: (data.extra || []).join('\n') };
}

function legacyJumpLines() {
  const { sections } = json(path.join(workspace, 'pets/tiaotiao/assets/character-reference.json'));
  return sections.flatMap(({ level, title, lines }) => ['#'.repeat(level) + ' ' + title, ...lines]);
}

function readCharacter(root, id, isBundled) {
  if (!ID.test(id)) throw new Error('角色目录名应使用小写字母、数字、连字符或下划线');
  const resolve = (relative) => characterFile(root, relative, isBundled);
  const config = json(resolve('character.json'));
  const name = String(config.name || '').trim().slice(0, 32);
  if (!name || config.version !== 1) throw new Error('character.json 需要角色名称和 version: 1');
  let persona = String(config.persona || '').trim();
  let structured;
  if (typeof config.personaFile === 'string') {
    const file = resolve(config.personaFile);
    const stat = fs.statSync(file);
    if (!/\.(?:md|txt|json)$/i.test(file) || !stat.isFile() || stat.size > 256 * 1024) throw new Error('设定文件应是 256 KB 以内的文本');
    persona = fs.readFileSync(file, 'utf8').trim();
    if ((!isBundled || !['tiaotiao','yunduo'].includes(id)) && /\.json$/i.test(file)) {
      const data = json(file);
      if (id === 'tiaotiao' || (data?.topics && data?.essentials)) structured = readProfile(data);
    }
  }

  if (!persona) throw new Error('请填写角色设定 persona，或提供 personaFile');
  const brief = String(config.brief || '').trim();
  const definition = path.join(bundled, id, 'character.json');
  const defaults = fs.existsSync(definition) ? json(definition) : {};
  const base = { roleId: id, ...(id === 'tiaotiao' ? jumpProfile() : {}) };
  const oldBrief = id === 'tiaotiao' && brief === '跳跳公主活泼外放，爱蹦跳、爱舞台，愿意给好朋鸡留位置。主动气泡短一点，适合欢呼、挥手或俏皮地转个身。';
  const profile = { ...base, brief, customBrief: !oldBrief && brief !== defaults.brief, persona, ...structured };
  const baseline = defaults.personaFile && roleContext(base, '', 6600, [], false);
  if (structured) {
    persona = roleContext(profile, '', 6600, [], false);
  } else if (baseline) {
    // Both the original Markdown/JSON packs and the new editable notes can have local additions.
    const canonical = new Set(baseline.split('\n'));
    if (!isBundled && persona !== baseline) {
      const legacyFile = characterFile(path.dirname(definition), defaults.personaFile, true);
      const legacy = fs.readFileSync(legacyFile, 'utf8');
      for (const line of legacy.split(/\r?\n/)) canonical.add(line.trim());
      if (id === 'tiaotiao') for (const line of legacyJumpLines()) {
        canonical.add(line.trim());
        // Older Markdown exports used this spelling. Do not import it as a user's note.
        if (line.includes('哦卖噶使')) canonical.add(line.trim().replaceAll('哦卖噶使', '哦买噶使'));
      }
      for (const line of defaults.previousPersonaLines || []) canonical.add(line);
    }
    if (isBundled) persona = baseline;
    profile.persona = persona.split(/\r?\n/).filter(line => !canonical.has(line.trim())).join('\n');
  }
  const timing = config.animationTiming || defaults.animationTiming || {};
  const weights = config.autoWeights || defaults.autoWeights || {};
  const animations = config.animations || { manifest: 'actions.json' };
  const manifest = json(resolve(animations.manifest || 'actions.json'));
  const cell = manifest.cell;
  if (!cell || ![cell.w, cell.h].every((n) => Number.isInteger(n) && n > 0 && n <= 1024)) throw new Error('动作清单需要有效的 cell.w 和 cell.h');
  const rows = animations.layout === 'atlas' ? manifest.rows
    : animations.layout === 'strips' ? Object.entries(manifest.actions || {}).map(([id, clip]) => ({ ...clip, id })) : manifest.actions;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 128) throw new Error('动作清单应包含 1–128 条动作');

  const resolvedImages = new Map();
  const imageUrl = (filename) => {
    if (!IMAGE.test(filename || '')) throw new Error('动作和头像应使用 WebP、PNG、JPEG 或 GIF 图片');
    if (!resolvedImages.has(filename)) {
      const local = resolve(filename);
      const stat = fs.statSync(local);
      if (!stat.isFile() || stat.size > 96 * 1024 * 1024) throw new Error('图片应是 96 MB 以内的普通文件');
      resolvedImages.set(filename, pathToFileURL(local).href);
    }
    return resolvedImages.get(filename);
  };
  const actions = Object.create(null);
  for (const clip of rows) {
    if (!clip || !ID.test(clip.id || '') || Object.hasOwn(actions, clip.id)) throw new Error('动作 ID 无效或重复');
    const row = animations.layout === 'strips' ? 0 : Number(clip.row ?? 0);
    const frames = Number(clip.frames);
    const duration = Number(clip.duration ?? clip.durationMs ?? clip.cycleMs);
    if (!Number.isInteger(row) || row < 0 || (row + 1) * cell.h > 16384 || !Number.isInteger(frames) || frames < 1
      || frames * cell.w > 16384 || !Number.isFinite(duration) || duration < 100 || duration > 60000) {
      throw new Error(`动作 ${clip.id} 的所在行、帧数或时长无效`);
    }
    const filename = animations.layout === 'atlas' ? animations.file
      : animations.layout === 'strips' ? `${animations.directory}/${clip.id}.webp` : clip.asset;
    const strip = imageUrl(filename);
    // Only adjust frames from the original strips, including copies seeded by older versions.
    let fitSidePose = false;
    if (id === 'tiaotiao' && ['run', 'tiptoe', 'sidestep'].includes(clip.id)
        && cell.w === 384 && cell.h === 416 && row === 0 && frames === 24) {
      const source = path.join(workspace, 'pets/tiaotiao/ui/assets/sprites', clip.id + '.webp');
      const file = fileURLToPath(strip);
      fitSidePose = isBundled || (fs.existsSync(source) && fs.statSync(file).size === fs.statSync(source).size
        && fs.readFileSync(file).equals(fs.readFileSync(source)));
    }
    actions[clip.id] = {
      label: String(clip.label || animations.labels?.[clip.id] || clip.id).slice(0, 40),
      strip, row, frames, duration, fitSidePose,
      durations: Array.isArray(clip.durations) && clip.durations.length === frames
        && clip.durations.every((value) => Number.isFinite(value) && value >= 1 && value <= 10000) ? clip.durations : null,
      pingpong: clip.pingpong === true,
      mirror: clip.mirror === true,
      loop: clip.loop ?? timing[clip.id] !== undefined,
      transientMs: Math.max(0, Math.min(60000, Number(clip.transientMs ?? timing[clip.id]) || 0)),
      autoWeight: Math.max(0, Math.min(100, Number(clip.autoWeight ?? weights[clip.id]) || 0)),
    };
  }
  if (!actions.idle) throw new Error('动作清单至少要提供 idle 待机动作');
  const choices = Object.keys(actions).filter((action) => action !== 'idle');
  const previousPool = JSON.stringify(config.auto) === JSON.stringify(defaults.previousAuto);
  const pool = previousPool && defaults.auto ? defaults.auto : config.auto;
  const auto = (Array.isArray(pool) ? pool : choices.slice(0, 5))
    .filter((action) => action !== 'idle' && Object.hasOwn(actions, action));
  const scale = Math.min(192 / cell.w, 208 / cell.h);
  return {
    id, name, width: Math.max(1, Math.round(cell.w * scale)), height: Math.max(1, Math.round(cell.h * scale)), cell,
    selfReference: String(config.selfReference || defaults.selfReference || name).slice(0, 32),
    persona, brief, profile, mediaVersion: defaults.mediaVersion || config.mediaVersion || 1,
    customProfile: !!structured && (!defaults.personaFile || JSON.stringify([structured.essentials, structured.topics, structured.proactiveBrief]) !== JSON.stringify([base.essentials, base.topics, base.proactiveBrief])),
    avatar: config.avatar ? imageUrl(config.avatar) : '',
    auto, actions,
    demo: { text: String(config.demo?.text || `${name}在这里。`).slice(0, 100), action: choices.includes(config.demo?.action) ? config.demo.action : choices[0] || null },
  };
}

function writeJson(filename, value) {
  fs.writeFileSync(filename, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
}

// Only replace known public defaults. User additions in extra are independent.
const previousJumpHashes = new Set([
  '129d8947fa8292495459e7dc635f90382a82aa3c9993c4bd342419a268822967',
  'a99fee55ba0f66065d9d9ca9094f8eeaf50610c4feaca629c4a7fd64e7f10fa0',
  'e97830418a0236753753c3720b7a8bf50d375fef0a7450926d8c5e812f014ca1',
  '4760b2ac0851d772296e5aa1a0a2bee775e1415abaabdec8283fa45d86a1ff53', // 1.1.6 / R2
  '4281c7c818295f3aba65cf1442d411adcd464d0b04af849c7b9f05b165ee5dbd', // 1.2.1–1.2.2 / R3
]);
function upgradeJumpDefaults(target, data) {
  const { essentials, topics, proactiveBrief } = data;
  const current = createHash('sha256').update(JSON.stringify([essentials, topics, proactiveBrief])).digest('hex');
  if (data.version !== 1 || !previousJumpHashes.has(current)) return;
  readProfile(data);
  const temp = target + '.' + process.pid + '.tmp';
  writeJson(temp, { ...data, ...jumpProfile() });
  try { fs.renameSync(temp, target); }
  finally { fs.rmSync(temp, { force: true }); }
}

function migrateJumpProfile(directory) {
  const root = path.join(directory, 'tiaotiao');
  const configPath = path.join(root, 'character.json');
  if (!fs.existsSync(configPath)) return;
  // Skip links and keep the original Markdown on legacy upgrades.
  if (fs.lstatSync(root).isSymbolicLink() || fs.lstatSync(configPath).isSymbolicLink()) return;
  const config = json(configPath);
  const target = path.join(root, 'persona.json');
  if (fs.existsSync(target)) {
    if (config.personaFile === 'persona.json' && fs.lstatSync(target).isFile()) {
      upgradeJumpDefaults(target, json(target));
    }
    return;
  }
  if (config.personaFile !== 'persona.md') return;
  const { profile } = readCharacter(root, 'tiaotiao', false);
  const temp = path.join(root, `.character-${process.pid}.tmp`);
  writeJson(target, { version: 1, ...jumpProfile(), extra: profile.persona.split(/\r?\n/).filter(Boolean) });
  try {
    writeJson(temp, { ...config, personaFile: 'persona.json' });
    fs.renameSync(temp, configPath);
  } catch (error) {
    fs.rmSync(target, { force: true });
    throw error;
  }
}

function seedCharacterLibrary(userDirectory) {
  fs.mkdirSync(userDirectory, { recursive: true });
  try { migrateJumpProfile(userDirectory); }
  catch (error) { console.warn('保留原有跳跳设定', error.message); }
  const marker = path.join(userDirectory, '.builtins.json');
  let existing;
  try { existing = json(marker).seeded; } catch {}
  const seeded = new Set(Array.isArray(existing) ? existing : []);
  let changed = false;
  for (const entry of fs.readdirSync(bundled, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ID.test(entry.name) || seeded.has(entry.name)) continue;
    const id = entry.name;
    const destination = path.join(userDirectory, id);
    if (!fs.existsSync(destination)) {
      const source = path.join(bundled, id);
      const config = json(path.join(source, 'character.json'));
      const pet = readCharacter(source, id, true);
      const staging = fs.mkdtempSync(path.join(userDirectory, '.seed-'));
      try {
        fs.mkdirSync(path.join(staging, 'assets'));
        const copied = new Map();
        const copyAsset = (url) => {
          if (!url) return undefined;
          if (copied.has(url)) return copied.get(url);
          const filename = fileURLToPath(url);
          const basename = path.basename(filename);
          const target = `assets/${basename}`;
          fs.copyFileSync(filename, path.join(staging, target), fs.constants.COPYFILE_EXCL);
          copied.set(url, target);
          return target;
        };
        const { animations, previousPersonaLines, ...profile } = config;
        if (id === 'tiaotiao') {
          profile.personaFile = 'persona.json';
          writeJson(path.join(staging, profile.personaFile), { version: 1, ...jumpProfile(), extra: [] });
        } else if (config.personaFile) {
          profile.personaFile = 'persona.md';
          fs.writeFileSync(path.join(staging, profile.personaFile), `${pet.persona}\n`, { flag: 'wx' });
        }
        profile.avatar = copyAsset(pet.avatar);
        const actions = Object.entries(pet.actions).map(([id, { strip, fitSidePose, ...clip }]) => ({ id, ...clip, asset: copyAsset(strip) }));
        writeJson(path.join(staging, 'character.json'), profile);
        writeJson(path.join(staging, 'actions.json'), { cell: pet.cell, actions });
        readCharacter(staging, id, false);
        if (!fs.existsSync(destination)) fs.renameSync(staging, destination);
      } finally {
        fs.rmSync(staging, { recursive: true, force: true });
      }
    }
    seeded.add(id);
    changed = true;
  }
  if (changed) {
    const temporary = `${marker}.${process.pid}.tmp`;
    try {
      writeJson(temporary, { seeded: [...seeded] });
      fs.renameSync(temporary, marker);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
}

function discoverCharacters(userDirectory) {
  const catalog = Object.create(null);
  const errors = [];
  const directory = userDirectory || bundled;
  if (fs.existsSync(directory)) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      try {
        if (Object.hasOwn(catalog, entry.name)) throw new Error('角色 ID 与已有角色重复');
        catalog[entry.name] = readCharacter(path.join(directory, entry.name), entry.name, directory === bundled);
      } catch (error) { errors.push({ id: entry.name, message: error.message }); }
    }
  }
  return { catalog, errors };
}

function loadCatalog() {
  const { catalog, errors } = discoverCharacters();
  if (errors.length) throw new Error(errors.map(({ id, message }) => `${id} ${message}`).join('\n'));
  return catalog;
}

module.exports = { readCharacter, readProfile, discoverCharacters, loadCatalog, seedCharacterLibrary };
