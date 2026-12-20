const { app, BrowserWindow, ipcMain, Menu, Tray, screen, nativeImage, safeStorage, shell,
  globalShortcut, powerMonitor, Notification } = require('electron');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { discoverCharacters, seedCharacterLibrary } = require('./catalog');
const { PetGroup, modelReply, demoReply, touchContext, touchFallback, dragContext, dragFallback } = require('./group');
const { normalizeBaseUrl, categorizeProcess, preferences, readAttachment, modelSettings } = require('./ai-runtime');
const { PetServices, checkedModel, probeModel } = require('./pet-services');
const { checkProgramUpdate, downloadProgramUpdate, updateRepo, migrateUpdateRepo } = require('./program-updater');
const { chooseWalk, room } = require('./walk');
const { parseWalkReply, walkLine, roleContext, requestResponse, outputTextFromPayload, ChatPause, chatBubbleText } = require('./ai-runtime');
const { migrateProfile } = require('./profile');

const smoke = !app.isPackaged && process.argv.includes('--smoke');
const storeBuild = process.platform === 'win32' && require('./package.json').distribution === 'ms-store';
const profile = smoke ? process.env.DAWANJI_SMOKE_PROFILE : null;
const dataOverride = profile || process.env.DAWANJI_USER_DATA;
const dataDirectory = path.resolve(dataOverride || (app.isPackaged
  ? path.join(app.getPath('appData'), storeBuild ? 'dawanji-store' : 'dawanji-desktop') : path.join(__dirname, 'userdata')));
fs.mkdirSync(dataDirectory, { recursive: true });
app.setPath('userData', dataDirectory);
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

const catalog = Object.create(null);
const charactersDirectory = path.join(dataDirectory, 'characters');
const roles = require('./role-updater').createUpdater(path.join(dataDirectory, 'character-updates'));
let rolePending, roleUpdating = false;
const pets = new Map();
const toolWindows = new Map();
const sharedUI = app.isPackaged ? path.join(__dirname, 'shared-ui') : path.join(__dirname, '../../pets/yunduo/src/renderer');
let control;
let tray;
let stopping = false;
let provider;
let serial = 0;
let saved;
let saveTimer;
let characterErrors = [];
let lastCategory = '使用电脑';
let systemTimer;
let availableUpdate;
let updateController;
let automaticUpdateTimer;

function readSettings() {
  try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')) || {}; }
  catch { return {}; }
}

function writeSettings() {
  const root = app.getPath('userData');
  fs.mkdirSync(root, { recursive: true });
  const target = path.join(root, 'settings.json');
  const temp = `${target}.tmp`;
  const entries = Array.from(pets, ([id, pet]) => [id, {
    visible: pet.visible, randomWalk: pet.randomWalk, scale: pet.scale, position: pet.window?.getPosition() || pet.position,
    autonomous: pet.autonomous, alwaysOnTop: pet.alwaysOnTop, model: pet.services.settings,
  }]);
  fs.writeFileSync(temp, JSON.stringify({ provider, legacyModels: saved.legacyModels, pets: Object.fromEntries(entries) }, null, 2));
  fs.renameSync(temp, target);
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { writeSettings(); } catch (error) { console.error(error.message); } }, 250);
}

function runtimeProvider() {
  let apiKey = '';
  try { if (provider.key && safeStorage.isEncryptionAvailable()) apiKey = safeStorage.decryptString(Buffer.from(provider.key, 'base64')); }
  catch {}
  return { baseUrl: provider.baseUrl, model: provider.model, enabled: provider.enabled !== false, limits: modelSettings(provider), apiKey };
}

function startupFile() {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config'), 'autostart', 'dawanji-desktop.desktop');
}

function loginEnabled() {
  if (storeBuild || !app.isPackaged) return false;
  if (process.platform === 'linux') return fs.existsSync(startupFile());
  return ['win32', 'darwin'].includes(process.platform) && app.getLoginItemSettings().openAtLogin;
}

function setLogin(enabled) {
  if (process.platform !== 'linux') {
    app.setLoginItemSettings({ openAtLogin: enabled });
    return;
  }
  const file = startupFile();
  if (!enabled) {
    fs.rmSync(file, { force: true });
    return;
  }
  const executable = process.env.APPIMAGE || process.execPath;
  if (/[\r\n]/.test(executable)) throw new Error('无法为当前程序路径配置登录启动');
  const quoted = executable.replace(/([\\"`$])/g, '\\$1').replaceAll('%', '%%');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, ['[Desktop Entry]', 'Type=Application', 'Name=大湾鸡桌宠', `Exec="${quoted}"`, 'Terminal=false', ''].join('\n'));
}

function publicProvider() {
  return { baseUrl: provider.baseUrl, model: provider.model, enabled: provider.enabled !== false, ...modelSettings(provider),
    hasKey: Boolean(runtimeProvider().apiKey),
    updateRepo: provider.updateRepo || '', mirror: provider.mirror || 'auto',
    storeBuild, loginSupported: !storeBuild && app.isPackaged && ['win32', 'darwin', 'linux'].includes(process.platform),
    login: loginEnabled(),
  };
}

const group = new PetGroup(catalog, {
  displayName: pet => pets.get(pet.id)?.services.settings.petNickname || pet.name,
  reply: (pet, context, cancelSignal) => {
    const config = pets.get(pet.id)?.services.runtime() || runtimeProvider();
    if (!config.apiKey || !config.model || config.enabled === false) return demoReply(pet, context);
    const onPreview = (part) => {
      if (!cancelSignal?.aborted && control && !control.isDestroyed()) {
        control.webContents.send('dawanji:group-preview', { ...part, name: context.speaker, petId: pet.id });
      }
    };
    return modelReply(pet, { ...context, userName: config.userName }, { ...config, cancelSignal, onPreview });
  },
  onChanged: () => publish(),
});

function snapshot() {
  const { messages, busy, discussion } = group.snapshot();
  return { messages, busy, discussion, version: app.getVersion(), roleRevision: roles.revision(), provider: publicProvider(), characterErrors, pets: Array.from(pets, ([id, pet]) => ({
    id, name: pet.services.view().characterName, avatar: pet.info.avatar, visible: pet.visible,
    autonomous: pet.autonomous, randomWalk: pet.randomWalk, scale: pet.scale,
    alwaysOnTop: pet.alwaysOnTop,
    actions: Object.entries(pet.info.actions).filter(([action]) => action !== 'idle').map(([action, data]) => ({ id: action, label: data.label })),
  })) };
}

function publish() {
  if (control && !control.isDestroyed() && !control.webContents.isLoading()) control.webContents.send('dawanji:state', snapshot());
}

function constrain(pet, position) {
  const [width, height] = [pet.info.width, pet.info.height].map((value) => Math.round(value * pet.scale));
  const [x, y] = position;
  const work = screen.getDisplayMatching({ x, y, width, height }).workArea;
  return { x: Math.round(Math.max(work.x, Math.min(x, work.x + work.width - width))),
    y: Math.round(Math.max(work.y, Math.min(y, work.y + work.height - height))), width, height };
}

function placePet(pet, position) {
  // Electron's setPosition() reuses the measured size, which can grow on each
  // round trip at fractional Windows DPI. Always use the configured dimensions.
  pet.window.setBounds(constrain(pet, position));
}

async function loadTrayIcon() {
  try {
    const image = nativeImage.createFromBuffer(fs.readFileSync(path.join(__dirname, 'tray.png')));
    if (!image.isEmpty()) return image;
  } catch (error) {
    console.warn('无法读取托盘图标', error.message);
  }
  return app.getFileIcon(process.execPath, { size: 'normal' });
}

function sizeTrayIcon(image) {
  const size = Math.round(16 * screen.getPrimaryDisplay().scaleFactor);
  return image.resize({ width: size, height: size, quality: 'best' });
}

function menu() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: '打开控制台', click: openControl },
    ...(availableUpdate?.updateAvailable ? [{ label: `新版本 ${availableUpdate.latestVersion}`, click: openControl }] : []),
    ...Array.from(pets, ([id, pet]) => ({ label: pet.services.settings.petNickname || pet.info.name, type: 'checkbox', checked: pet.visible,
      click: (item) => changePet(id, { visible: item.checked }) })),
    { type: 'separator' },
    { label: `大湾鸡桌宠 v${app.getVersion()}`, enabled: false },
    { label: '退出', click: () => app.quit() },
  ]));
}

function windowOptions() {
  return { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false };
}

let groupPage = false;
const chatPause = new ChatPause(() => group.busy || (groupPage && control?.isFocused()) ||
  [...pets.values()].some(pet => pet.services.busy) ||
  [...toolWindows].some(([win, role]) => role.kind === 'chat' && !win.isDestroyed() && win.isFocused()));

function cancelTouch(pet) {
  pet.touchRequest?.abort();
  pet.touchRequest = null;
}

function chatStarted(message = false) {
  if (message) chatPause.message();
  else chatPause.enter();
  for (const pet of pets.values()) {
    cancelTouch(pet);
    if (pet.walk && !pet.walk.manual) stopWalk(pet);
    if (pet.bubble && ['idle', 'roam'].includes(pet.speech?.source)) {
      closeBubble(pet);
      pet.speech = null;
    }
  }
}

function chatReply(id, action, text, source = 'group') {
  chatPause.message();
  const pet = pets.get(id);
  if (!pet?.visible || !pet.ready || stopping) return;
  if (action) playAction(id, action, source);
  const line = chatBubbleText(text);
  if (line) showBubble(pet, line, source);
}

function openControl(selectedId, page) {
  if (!control || control.isDestroyed()) {
    control = new BrowserWindow({ width: 480, height: 552, minWidth: 410, minHeight: 450,
      title: '大湾鸡桌宠', backgroundColor: '#181a1e', webPreferences: windowOptions(),
      ...(process.platform === 'win32' ? {
        titleBarStyle: 'hidden', titleBarOverlay: { color: '#181a1e', symbolColor: '#dce6ee', height: 40 },
      } : {}),
    });
    control.removeMenu();
    control.on('focus', () => { if (groupPage) chatStarted(); });
    if (page === 'group') control.webContents.once('did-finish-load', () => control.webContents.send('dawanji:show-group'));
    control.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    control.loadFile(path.join(__dirname, 'index.html'), { query: { ui: app.isPackaged ? 'shared' : 'source' } });
    control.on('close', (event) => {
      group.stopDiscussion();
      if (stopping) return;
      event.preventDefault();
      control.webContents.send('dawanji:show-console');
      const trayVisible = process.platform !== 'win32' ? Boolean(tray) : tray?.getBounds()?.width > 0;
      if (trayVisible) control.hide();
      else control.minimize();
    });
  } else {
    if (page === 'group') control.webContents.send('dawanji:show-group');
    else control.webContents.send('dawanji:show-console', typeof selectedId === 'string' ? selectedId : null);
    if (control.isMinimized()) control.restore();
  }
  control.show();
  control.focus();
}

function sendToTools(id, channel, payload, kind) {
  for (const [win, role] of toolWindows) {
    if (role.id === id && (!kind || role.kind === kind) && !win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function openTool(id, kind) {
  const pet = pets.get(id);
  const windows = {
    chat: ['聊天与办公', 560, 720], settings: ['角色设置', 466, 568],
    schedule: ['日程', 450, 650], scale: ['显示大小', 328, 148], gallery: ['动作画廊', 520, 590],
  };
  if (!pet || !Object.hasOwn(windows, kind)) throw new Error('找不到该角色工具');
  let win = [...toolWindows].find(([, role]) => role.id === id && role.kind === kind)?.[0];
  if (!win || win.isDestroyed()) {
    const [label, width, height] = windows[kind];
    win = new BrowserWindow({ title: `${pet.services.view().characterName} · ${label}`, width, height,
      // Size the scale tool by its web content, not by the OS title bar and frame.
      ...(kind === 'scale' ? { useContentSize: true, resizable: false, maximizable: false } : {}),
      backgroundColor: '#191c21', webPreferences: windowOptions() });
    toolWindows.set(win, { id, kind, label });
    if (kind === 'chat') win.on('focus', () => chatStarted());
    win.removeMenu();
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('page-title-updated', (event) => event.preventDefault());
    win.on('close', (event) => { if (!stopping) { event.preventDefault(); win.hide(); } });
    win.on('closed', () => toolWindows.delete(win));
    const isSharedTool = kind !== 'gallery' && kind !== 'settings';
    if (kind === 'scale') {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) win.webContents.send('tool:scale', pet.scale);
      });
    }
    win.loadFile(path.join(isSharedTool ? sharedUI : __dirname, `${kind}.html`), {
      query: isSharedTool ? { role: id, edition: 'desktop' } : { role: id },
    });
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (kind === 'settings') sendToTools(id, 'tool:settings', { ...pet.services.view(), autoInteract: pet.autonomous }, 'settings');
  if (kind === 'chat') sendToTools(id, 'tool:history', pet.services.history(), 'chat');
  return win;
}

function toolPet(event, expected) {
  const win = BrowserWindow.fromWebContents(event.sender);
  const role = toolWindows.get(win);
  const permitted = Array.isArray(expected) ? expected.includes(role?.kind) : role?.kind === expected;
  const pet = permitted ? pets.get(role.id) : null;
  if (!pet) throw new Error('该操作不可在此窗口使用');
  return pet;
}

function continueSpeech(pet) {
  if (!pet?.speech) return;
  const { text, source } = pet.speech;
  pet.speech = null;
  closeBubble(pet);
  if (source === 'group') return openControl(null, 'group');
  if (source !== 'chat') pet.services.addTopic(text);
  openTool(pet.info.id, 'chat');
}

function closeBubble(pet) {
  clearTimeout(pet.bubbleTimer);
  if (pet.bubble && !pet.bubble.isDestroyed()) pet.bubble.destroy();
  pet.bubble = null;
}

function placeBubble(pet) {
  const popup = pet.bubble;
  if (!popup || popup.isDestroyed()) return;
  const bounds = pet.window.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(304, area.width);
  // Three body lines, heading and borders take ~101 DIP. Leave room on both
  // sides for the tail, shadow and fractional display rounding.
  const height = 136;
  const center = bounds.x + bounds.width / 2;
  const x = Math.round(Math.max(area.x, Math.min(center - width / 2, area.x + area.width - width)));
  const below = bounds.y - height + 7 < area.y;
  const y = below ? Math.min(area.y + area.height - height, bounds.y + bounds.height - 7) : bounds.y - height + 7;
  const anchor = Math.round(Math.max(24, Math.min(width - 44, center - x - 10)));
  popup.setBounds({ x, y, width, height });
  popup.webContents.send('speech:position', { below, anchor });
}

function showBubble(pet, speech, source) {
  pet.speech = { text: String(speech).slice(0, 180), source };
  if (!pet.bubble || pet.bubble.isDestroyed()) {
    const popup = new BrowserWindow({ parent: pet.window, show: false, frame: false, transparent: true,
      backgroundColor: '#00000000', focusable: false, resizable: false, skipTaskbar: true,
      alwaysOnTop: pet.alwaysOnTop, hasShadow: false, webPreferences: windowOptions() });
    pet.bubble = popup;
    popup.once('ready-to-show', () => { if (pet.bubble === popup) displayBubble(pet); });
    popup.loadFile(path.join(__dirname, 'speech.html'), { query: { role: pet.info.id } });
  } else if (!pet.bubble.webContents.isLoading()) displayBubble(pet);
}

function displayBubble(pet) {
  if (!pet.visible || !pet.speech) return;
  placeBubble(pet);
  pet.bubble.webContents.send('speech:show', { name: pet.services.view().characterName, text: pet.speech.text, group: pet.speech.source === 'group' });
  pet.bubble.showInactive();
  clearTimeout(pet.bubbleTimer);
  pet.bubbleTimer = setTimeout(() => closeBubble(pet), 6500);
}

function openPet(pet) {
  if (!pet.window || pet.window.isDestroyed()) {
    pet.window = new BrowserWindow({ ...constrain(pet, pet.position), title: pet.info.name,
      transparent: true, backgroundColor: '#00000000', frame: false, resizable: false, alwaysOnTop: pet.alwaysOnTop, skipTaskbar: true,
      hasShadow: false, show: false, webPreferences: windowOptions() });
    placePet(pet, pet.position);
    pet.window.removeMenu();
    pet.window.setVisibleOnAllWorkspaces(true);
    pet.window.on('close', (event) => { if (!stopping) { event.preventDefault(); changePet(pet.info.id, { visible: false }); } });
    pet.window.on('moved', scheduleSave);
    pet.window.on('move', () => placeBubble(pet));
    pet.window.on('resize', () => placeBubble(pet));
    pet.window.once('ready-to-show', () => {
      pet.ready = true;
      if (pet.visible) pet.window.showInactive();
    });
    pet.window.loadFile(path.join(__dirname, 'pet.html'));
  } else if (pet.ready) pet.window.showInactive();
}

function refreshCharacters() {
  if (group.busy || Array.from(pets.values()).some((pet) => pet.services.busy)) throw new Error('请等对话回复后再刷新角色');
  seedCharacterLibrary(charactersDirectory);
  const discovered = roles.load(discoverCharacters(charactersDirectory));
  characterErrors = discovered.errors;
  const previousSettings = { ...saved.pets };
  for (const [id, pet] of pets) {
    if (JSON.stringify(pet.info) === JSON.stringify(discovered.catalog[id])) continue;
    previousSettings[id] = { visible: pet.visible, randomWalk: pet.randomWalk, scale: pet.scale, autonomous: pet.autonomous, alwaysOnTop: pet.alwaysOnTop,
      model: pet.services.settings,
      position: pet.window?.getPosition() || pet.position };
    pet.visible = false;
    clearTimeout(pet.timer);
    clearTimeout(pet.walkTimer);
    stopWalk(pet);
    closeBubble(pet);
    pet.window?.destroy();
    for (const [win, role] of toolWindows) if (role.id === id) win.destroy();
    pets.delete(id);
    delete catalog[id];
  }
  const work = screen.getPrimaryDisplay().workArea;
  for (const [index, info] of Object.values(discovered.catalog).entries()) {
    if (pets.has(info.id)) continue;
    catalog[info.id] = info;
    const setting = previousSettings[info.id] || {};
    const pet = { info, randomWalk: setting.randomWalk ?? (setting.model?.customized ? setting.model.roam === true : true),
      directions: [], visible: setting.visible !== false, autonomous: setting.autonomous !== false, ready: false,
      alwaysOnTop: setting.alwaysOnTop !== false, scale: scaleOf(setting.scale) || 1,
      position: Array.isArray(setting.position) && setting.position.length === 2 && setting.position.every(Number.isFinite)
        ? setting.position : [work.x + work.width - (index % 4 + 1) * 210, work.y + work.height - (Math.floor(index / 4) + 1) * 230] };
    pets.set(info.id, pet);
    pet.services = new PetServices(info, dataDirectory, setting.model, {
      globalProvider: runtimeProvider,
      recentActions: () => group.recentActions(info.id),
      preferencesChanged: () => sendToTools(info.id, 'tool:preferences', null, 'settings'),
      chatChanged: (value) => sendToTools(info.id, 'tool:history', value, 'chat'),
      chatPreview: (value) => sendToTools(info.id, 'tool:preview', value, 'chat'),
      playChatAction: (action, text) => chatReply(info.id, action, text, 'chat'),
      category: () => lastCategory,
      officeRoot: process.env.DAWANJI_OFFICE_ROOT || app.getPath('desktop'),
    });
    if (pet.visible) openPet(pet);
    scheduleWalk(pet);
    scheduleProactive(pet);
  }
  menu();
  publish();
  return snapshot();
}

function scaleOf(value) {
  return Number.isFinite(value) && value >= 0.5 && value <= 2.5 ? Math.round(value * 20) / 20 : null;
}

function changePet(id, input) {
  const pet = pets.get(id);
  if (!pet) throw new Error('桌宠不存在');
  const scale = scaleOf(input.scale);
  if (scale) {
    stopWalk(pet);
    pet.scale = scale;
    if (pet.window) placePet(pet, pet.window.getPosition());
    sendToTools(id, 'tool:scale', scale, 'scale');
  }
  if (typeof input.alwaysOnTop === 'boolean') {
    pet.alwaysOnTop = input.alwaysOnTop;
    pet.window?.setAlwaysOnTop(pet.alwaysOnTop);
    pet.bubble?.setAlwaysOnTop(pet.alwaysOnTop);
  }
  if (typeof input.autonomous === 'boolean') {
    pet.autonomous = input.autonomous;
    sendToTools(id, 'tool:settings', { autoInteract: pet.autonomous }, 'settings');
    scheduleProactive(pet);
  }
  if (typeof input.randomWalk === 'boolean') {
    pet.randomWalk = input.randomWalk;
    if (!pet.randomWalk) {
      pet.services.settings.roam = false;
      sendToTools(id, 'tool:settings', { roam: false }, 'settings');
    }
    stopWalk(pet);
    scheduleWalk(pet);
  }
  if (typeof input.visible === 'boolean') {
    pet.visible = input.visible;
    if (pet.visible) openPet(pet);
    else {
      cancelTouch(pet);
      stopWalk(pet);
      pet.drag = null;
      pet.pending = null;
      closeBubble(pet);
      pet.window?.hide();
    }
    scheduleProactive(pet);
    scheduleWalk(pet);
  }
  if (input.resetPosition === true) {
    stopWalk(pet);
    const work = screen.getPrimaryDisplay().workArea;
    const index = [...pets.keys()].indexOf(id);
    pet.position = [work.x + work.width - (index % 4 + 1) * 210, work.y + work.height - (Math.floor(index / 4) + 1) * 230];
    if (pet.window) placePet(pet, pet.position);
  }
  menu();
  scheduleSave();
  publish();
  return snapshot();
}

const { PAT_MS } = require('./pose');
function playAction(id, action, source = 'manual', speech = '', { movement, pats = 0 } = {}) {
  const pet = pets.get(id);
  if (!pet || !Object.hasOwn(pet.info.actions, action) || !pet.visible || !pet.ready) return false;
  if (pet.touchRequest) cancelTouch(pet);
  if (!movement) stopWalk(pet);
  const token = ++serial;
  pet.pending = ['proactive', 'idle'].includes(source) ? { token, action } : null;
  if (speech) showBubble(pet, speech, source);
  if (movement) movement.token = token;
  const touch = action === 'pat' && pats ? { cycles: pats, cycleMs: PAT_MS } : undefined;
  pet.window.webContents.send('dawanji:action', { token, action, flip: movement?.plan.dx < 0, touch });
  return true;
}

async function proactive(pet, demoOnly = false, manual = false) {
  const automatic = !manual && !demoOnly;
  const generation = chatPause.generation;
  if (automatic && (pet.touchRequest || chatPause.blocked())) return false;
  const lastTouch = pet.lastTouch;
  const lastDrag = pet.lastDrag;
  if (!pet.visible || !pet.ready || pet.thinking || pet.walk || pet.drag || !pet.info.auto.length) return false;
  pet.thinking = true;
  try {
    const weight = id => pet.info.actions[id].autoWeight || 1;
    let pick = Math.random() * pet.info.auto.reduce((total, id) => total + weight(id), 0);
    let action = pet.info.auto.find(id => (pick -= weight(id)) < 0) || pet.info.auto[0];
    let text = '';
    const config = pet.services.runtime();
    const timedSpeech = manual || Date.now() - (pet.lastAiAt || 0) >= pet.services.settings.proactiveMinutes * 60_000;
    const wantsSpeech = demoOnly || manual || (timedSpeech && pet.services.settings.proactive);
    if (wantsSpeech && !demoOnly) pet.lastAiAt = Date.now();
    if (wantsSpeech && config.enabled && config.apiKey && config.model && !demoOnly) {
      try {
        const context = pet.services.context(config, 'idle');
        delete context.preferences;
        const result = await modelReply(pet.info, context, config, 'proactive');
        action = result.action && result.action !== 'idle' ? result.action : action;
        text = result.text;
      } catch (error) { console.error(error.message); }
    }
    if (pet.drag || !pet.visible || pet.lastTouch !== lastTouch || pet.lastDrag !== lastDrag || (automatic && (!pet.autonomous || chatPause.blocked(generation)))) return false;
    if (!text && wantsSpeech) text = pet.info.demo.text;
    const played = pets.get(pet.info.id) === pet && playAction(pet.info.id, action, automatic ? 'idle' : 'proactive', text);
    return played;
  } finally { pet.thinking = false; }
}

function stopWalk(pet) {
  if (!pet.walk) return;
  clearTimeout(pet.walk.timer);
  if (pet.pending?.token === pet.walk.token) pet.pending = null;
  pet.walk = null;
}

function scheduleWalk(pet) {
  clearTimeout(pet.walkTimer);
  if (stopping || !pet.visible || !pet.randomWalk || pets.get(pet.info.id) !== pet) return;
  if (!['run', 'tiptoe', 'sidestep', 'walk'].some(action => pet.info.actions[action])) return;
  pet.walkTimer = setTimeout(() => {
    startWalk(pet, false).catch(error => console.error(error.message));
    scheduleWalk(pet);
  }, (4 + Math.random() * 5) * 60000);
}

async function startWalk(pet, manual) {
  if (!pet?.visible || !pet.ready || pet.drag || pet.walk || pet.thinking || stopping) return false;
  if (!manual && (!pet.randomWalk || pet.touchRequest || chatPause.blocked())) return false;
  const walk = { manual, generation: chatPause.generation };
  pet.walk = walk;
  let suggestion;
  const config = pet.services.runtime();
  if (!manual && pet.services.settings.roam && config.enabled && config.apiKey && config.model) {
    walk.awaitingModel = true;
    const bounds = pet.window.getBounds();
    try {
      const { payload } = await requestResponse({ ...config, maxOutputTokens: Math.min(config.limits.maxOutputTokens, 512), timeoutMs: 12000,
        instructions: [`你是${pet.info.name}。选择一次散步，走完后用自己的口吻说一句短话，不提方向、坐标或操作指令。`,
          roleContext(pet.info.profile, '', 560, [], true),
          '只输出 JSON {"move":"left|right|up|down|stay","distance":100,"action":"可用动作ID","say":"18字以内的台词"}，距离40到200。'].join('\n'),
        input: JSON.stringify({ event: 'roam', userName: config.userName, space: room(bounds, screen.getDisplayMatching(bounds).workArea), recent: pet.directions,
          actions: ['run', 'tiptoe', 'sidestep', 'walk'].filter(id => pet.info.actions[id]) }) });
      suggestion = parseWalkReply(outputTextFromPayload(payload));
    } catch { /* Local walking still works when the model is offline. */ }
  }
  if (pet.walk !== walk) return false;
  walk.awaitingModel = false;
  if (!manual && chatPause.blocked(walk.generation)) { stopWalk(pet); return false; }
  const bounds = pet.window.getBounds();
  walk.plan = chooseWalk({ bounds, area: screen.getDisplayMatching(bounds).workArea,
    actions: pet.info.actions, recent: pet.directions, suggestion });
  walk.say = suggestion?.say;
  if (!walk.plan || !playAction(pet.info.id, walk.plan.action, 'proactive', '', { movement: walk })) {
    stopWalk(pet);
    return false;
  }
  // Wait for the first visible frame before moving the native window.
  walk.timer = setTimeout(() => stopWalk(pet), 4000);
  return true;
}

function animateWalk(pet) {
  const walk = pet.walk;
  clearTimeout(walk.timer);
  const { dx, dy, direction } = walk.plan;
  const [x, y] = pet.window.getPosition();
  pet.directions = [...pet.directions, direction].slice(-2);
  let step = 0;
  const advance = () => {
    if (pet.walk !== walk || pet.window.isDestroyed()) return;
    step++;
    placePet(pet, [x + dx * step / 16, y + dy * step / 16]);
    if (step < 16) walk.timer = setTimeout(advance, 55);
    else {
      const [endX, endY] = pet.window.getPosition();
      stopWalk(pet);
      scheduleSave();
      if (pet.visible && !pet.drag && (endX !== x || endY !== y) && (walk.manual || !chatPause.blocked(walk.generation))
          && !['chat', 'group', 'schedule'].includes(pet.bubble && pet.speech?.source)) {
        pet.lastWalkLine = walkLine(pet.info.id, walk.say, pet.lastWalkLine, pet.info.lines);
        pet.lastAiAt = Date.now();
        showBubble(pet, pet.lastWalkLine, 'roam');
      }
    }
  };
  advance();
}

function checkReminders() {
  for (const pet of pets.values()) {
    for (const item of pet.services.schedule.due()) {
      pet.services.schedule.markTriggered(item.id, item.occurrence);
      playAction(pet.info.id, pet.services.validAction(item.action), 'schedule', `提醒：${item.title}`);
      if (Notification.isSupported()) {
        const toast = new Notification({ title: `${pet.services.view().characterName} · 日程`, body: item.title });
        toast.on('click', () => openTool(pet.info.id, 'schedule'));
        toast.show();
      }
    }
    sendToTools(pet.info.id, 'tool:schedules', null, 'schedule');
  }
}

function pollCategory() {
  if (!Array.from(pets.values()).some(pet => pet.services.settings.shareContext)) return;
  const update = (error, output) => {
    if (!error) lastCategory = categorizeProcess(output.trim());
  };
  const options = { windowsHide: true, timeout: 3500 };
  if (process.platform === 'darwin') {
    execFile('/usr/bin/osascript', ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'], options, update);
  } else if (process.platform === 'linux') {
    execFile('xdotool', ['getactivewindow', 'getwindowpid'], options, (error, output) => {
      if (!error && /^\d+$/.test(output.trim())) execFile('ps', ['-p', output.trim(), '-o', 'comm='], options, update);
    });
  } else if (process.platform === 'win32') {
    const script = app.isPackaged ? path.join(process.resourcesPath, 'windows-context.ps1')
      : path.join(__dirname, '../../pets/yunduo/src/windows-context.ps1');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], options, (error, output) => {
      if (!error) {
        try { update(null, JSON.parse(output).processName || ''); } catch {}
      }
    });
  }
}

function scheduleProactive(pet) {
  clearTimeout(pet.timer);
  if (stopping || !pet.visible || !pet.autonomous || !pet.info.auto.length || smoke) return;
  pet.timer = setTimeout(async () => {
    if (pet.autonomous && !pet.services.busy && !group.busy) await proactive(pet);
    scheduleProactive(pet);
  }, (50 + Math.random() * 70) * 1000);
}

function petFrom(event) {
  return Array.from(pets.values()).find((pet) => pet.window?.webContents === event.sender);
}

function controlOnly(event) {
  if (event.sender !== control?.webContents) throw new Error('请从控制台执行此操作');
}

ipcMain.handle('dawanji:init', (event) => {
  const pet = petFrom(event);
  if (pet) return { pet: pet.info };
  controlOnly(event);
  return snapshot();
});
ipcMain.handle('dawanji:pet', (event, id, settings) => { controlOnly(event); return changePet(id, settings || {}); });
ipcMain.handle('dawanji:open-tool', (event, id, kind) => { controlOnly(event); openTool(id, kind); });
ipcMain.handle('dawanji:play', (event, id, action) => { controlOnly(event); return playAction(id, action); });
ipcMain.handle('dawanji:walk', (event, id) => {
  controlOnly(event);
  return startWalk(pets.get(id), true);
});
ipcMain.handle('dawanji:demo-action', (event, id) => {
  controlOnly(event);
  const pet = pets.get(id);
  if (!pet) throw new Error('桌宠不存在');
  return proactive(pet, true);
});
ipcMain.on('dawanji:group-page', (event, active) => {
  controlOnly(event);
  groupPage = active === true;
  if (groupPage) chatStarted();
});
ipcMain.handle('dawanji:send', (event, text, ids) => {
  controlOnly(event);
  chatStarted(true);
  return group.send(text, ids, chatReply);
});
ipcMain.handle('dawanji:discuss', (event, text, ids, rounds) => {
  controlOnly(event);
  if (![1, 2, 3].includes(rounds)) throw new Error('请指定对聊轮数');
  chatStarted(true);
  return group.send(text, ids, chatReply, rounds);
});
ipcMain.handle('dawanji:stop-discussion', (event) => { controlOnly(event); return group.stopDiscussion(); });
ipcMain.handle('dawanji:clear', (event) => { controlOnly(event); return group.clear(); });
ipcMain.handle('dawanji:character-folder', async (event) => {
  controlOnly(event);
  const error = await shell.openPath(charactersDirectory);
  if (error) throw new Error(error);
});
ipcMain.handle('dawanji:role-update', async (event, action) => {
  controlOnly(event);
  if (roleUpdating) throw Error('正在处理角色更新');
  roleUpdating = true;
  try {
    const mirror = storeBuild ? 'direct' : provider.mirror || 'auto';
    if (action === 'check') {
      rolePending = null;
      const data = await roles.latest(mirror);
      if (data.revision <= roles.revision()) return '已是最新角色包 R' + data.revision;
      rolePending = data;
      return { label: '角色包 R' + data.revision + ' · ' + data.roles.map(r => r.name).join('、') +
        (roles.bytes(data) ? ' · 素材约 ' + Math.ceil(roles.bytes(data) / 1048576) + ' MB' : ' · 仅需更新设定和台词') };
    }
    const data = action === 'restore' ? null : rolePending;
    if (action !== 'restore' && (action !== 'install' || !data)) throw Error('请先检查角色更新');
    if (data) await roles.prepare(data, mirror);
    if (group.busy || [...pets.values()].some(pet => pet.services.busy)) throw Error('请等对话结束后再应用角色包');
    if (toolWindows.size) throw Error('请先关闭单聊、角色设置等工具窗口，避免丢失未保存内容');
    roles.activate(data, discoverCharacters(charactersDirectory), refreshCharacters);
    rolePending = null;
    scheduleSave();
    return data ? '已应用角色包 R' + data.revision : '已恢复本地角色';
  } finally { roleUpdating = false; }
});
ipcMain.handle('dawanji:reload-characters', (event) => {
  controlOnly(event);
  if (group.busy) throw new Error('请等本轮回复后再刷新角色');
  const state = refreshCharacters();
  scheduleSave();
  return state;
});
ipcMain.handle('dawanji:probe', (event, raw, search) => {
  controlOnly(event);
  const saved = runtimeProvider();
  const apiKey = raw.apiKey || (raw.clearKey ? '' : saved.apiKey);
  if (!raw.apiKey && apiKey && new URL(raw.baseUrl).origin !== new URL(saved.baseUrl).origin) {
    throw new Error('切换接口服务商后，请重新输入密钥');
  }
  return probeModel({ baseUrl: raw.baseUrl, model: raw.model, apiKey, limits: checkedModel(raw) }, search);
});
ipcMain.handle('dawanji:provider', (event, raw = {}) => {
  controlOnly(event);
  const baseUrl = String(raw.baseUrl || '').trim();
  const model = String(raw.model || '').trim();
  if (baseUrl) normalizeBaseUrl(baseUrl);
  let key = raw.clearKey ? '' : provider.key;
  if (raw.apiKey) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用');
    key = safeStorage.encryptString(String(raw.apiKey).trim()).toString('base64');
  }
  if (key && (!baseUrl || !model)) throw new Error('请同时填写接口地址和模型');
  if (key && !raw.apiKey && provider.baseUrl && new URL(baseUrl).origin !== new URL(provider.baseUrl).origin) {
    throw new Error('切换接口服务商后，请重新输入密钥');
  }
  provider = { ...provider, ...checkedModel({ ...provider, ...raw }), baseUrl, model, key,
    enabled: raw.enabled !== false };
  group.stopDiscussion();
  writeSettings();
  for (const [id, pet] of pets) sendToTools(id, 'tool:settings', chatView(pet), 'chat');
  publish();
  return publicProvider();
});

ipcMain.handle('dawanji:system', (event, raw = {}) => {
  controlOnly(event);
  if (storeBuild) return publicProvider();
  const repo = updateRepo(raw.updateRepo);
  if (provider.updateRepo !== repo) provider.lastUpdateAt = 0;
  provider.updateRepo = repo;
  provider.mirror = ['auto', 'direct', 'ghfast', 'ghproxy', 'ghproxyNet'].includes(raw.mirror) ? raw.mirror : 'auto';
  if (publicProvider().loginSupported && typeof raw.login === 'boolean' && raw.login !== loginEnabled()) setLogin(raw.login);
  availableUpdate = null;
  writeSettings();
  scheduleUpdateCheck();
  return publicProvider();
});

async function refreshUpdateInfo() {
  if (storeBuild) throw new Error('请在 Microsoft Store 中检查更新');
  const repo = provider.updateRepo;
  const result = await checkProgramUpdate({ repo, currentVersion: app.getVersion() });
  if (provider.updateRepo !== repo) throw new Error('更新仓库已改变，请重新检查');
  availableUpdate = result;
  provider.lastUpdateAt = Date.now();
  writeSettings();
  menu();
  return result;
}

function scheduleUpdateCheck() {
  clearTimeout(automaticUpdateTimer);
  if (storeBuild || !app.isPackaged || !provider.updateRepo) return;
  const interval = 24 * 60 * 60 * 1000;
  const elapsed = Date.now() - Number(provider.lastUpdateAt || 0);
  automaticUpdateTimer = setTimeout(async () => {
    try { await refreshUpdateInfo(); }
    catch {
      provider.lastUpdateAt = Date.now();
    } finally { if (!stopping) scheduleUpdateCheck(); }
  }, Math.max(8000, interval - elapsed));
}

ipcMain.handle('dawanji:check-update', async (event) => {
  controlOnly(event);
  const result = await refreshUpdateInfo();
  scheduleUpdateCheck();
  return { latestVersion: result.latestVersion, updateAvailable: result.updateAvailable, installable: Boolean(result.asset && app.isPackaged),
    notes: String(result.release.body || '').slice(0, 1600) };
});
ipcMain.handle('dawanji:open-release', (event) => {
  controlOnly(event);
  if (availableUpdate?.releaseUrl.startsWith('https://github.com/')) return shell.openExternal(availableUpdate.releaseUrl);
});
ipcMain.handle('dawanji:install-update', async (event) => {
  controlOnly(event);
  if (storeBuild) throw new Error('请通过 Microsoft Store 更新');
  if (!app.isPackaged || !availableUpdate || availableUpdate.repo !== provider.updateRepo) throw new Error('请在成品窗口先检查更新');
  if (updateController) throw new Error('更新下载进行中');
  updateController = new AbortController();
  const timeout = setTimeout(() => updateController.abort(), 180000);
  try {
    const destination = await downloadProgramUpdate({ result: availableUpdate, root: path.join(dataDirectory, 'updates'),
      mirror: provider.mirror, signal: updateController.signal,
      onProgress: ({ percent }) => { if (!control.isDestroyed()) control.webContents.send('dawanji:update-progress', percent); },
    });
    if (process.platform === 'linux' && /\.AppImage$/i.test(destination)) {
      fs.chmodSync(destination, 0o700);
      const child = spawn(destination, [], { detached: true, stdio: 'ignore' });
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      child.unref();
    } else {
      const error = await shell.openPath(destination);
      if (error) throw new Error(error);
    }
    if (process.platform === 'win32' || /\.AppImage$/i.test(destination)) app.quit();
    return '已核验并打开更新包';
  } finally { clearTimeout(timeout); updateController = null; }
});
ipcMain.handle('dawanji:cancel-update', (event) => { controlOnly(event); updateController?.abort(); });

function chatView(pet) {
  const config = pet.services.runtime();
  return { characterName: pet.services.view().characterName,
    supportsImages: Boolean(config.enabled && config.apiKey && config.limits.supportsImages) };
}

ipcMain.handle('tool:request', (event, command, payload) => {
  if (command === 'link' && event.sender === control?.webContents) return PetServices.openLink(payload);
  const handlers = new Map([
    ['settings', [['get', (pet) => pet.services.view()],
      ['save', (pet) => {
        const updated = pet.services.saveSettings(payload);
        if (!updated.roam && pet.walk?.awaitingModel) stopWalk(pet);
        if (payload.roam === true && !pet.randomWalk) changePet(pet.info.id, { randomWalk: true });
        writeSettings();
        for (const [win, role] of toolWindows) {
          if (role.id === pet.info.id && !win.isDestroyed()) win.setTitle(`${updated.characterName} · ${role.label}`);
        }
        sendToTools(pet.info.id, 'tool:settings', chatView(pet), 'chat');
        menu();
        scheduleProactive(pet);
        publish();
        return updated;
      }],
      ['preferences', (pet) => preferences.maintain(pet.services.preferences).items],
      ['organize', (pet) => { preferences.maintain(pet.services.preferences); return pet.services.writePreferences(); }],
      ['removePreference', (pet) => {
        pet.services.preferences.items = pet.services.preferences.items.filter((item) => item.id !== payload);
        return pet.services.writePreferences();
      }], ['clearPreferences', (pet) => { pet.services.preferences = preferences.emptyStore(); return pet.services.writePreferences(); }]]],
    ['chat', [['get', chatView], ['history', (pet) => pet.services.history()],
      ['send', (pet) => { chatStarted(true); return pet.services.chat(payload); }], ['clear', (pet) => pet.services.clearChat()],
      ['file', (pet) => readAttachment(payload, pet.services.runtime().limits.supportsImages)],
      ['output', (pet) => pet.services.openOutput(payload)], ['link', () => PetServices.openLink(payload)]]],
    ['schedule', [['list', (pet) => pet.services.schedule.list()], ['actions', actionChoices],
      ['create', (pet) => pet.services.schedule.create({ ...payload, action: pet.services.validAction(payload?.action) })],
      ['cancel', (pet) => pet.services.schedule.cancel(payload)]]],
    ['scale', [['set', (pet) => changePet(pet.info.id, { scale: payload })],
      ['close', () => BrowserWindow.fromWebContents(event.sender).hide()]]],
    ['gallery', [['manifest', (pet) => pet.info], ['play', (pet) => playAction(pet.info.id, payload)]]],
  ]);
  const role = toolWindows.get(BrowserWindow.fromWebContents(event.sender));
  if (role && command === 'character') return toolPet(event, role.kind).services.view().characterName;
  const handler = handlers.get(role?.kind)?.find(([name]) => name === command)?.[1];
  if (!handler) throw new Error('不支持的角色工具操作');
  const pet = toolPet(event, role.kind);
  if (command === 'get') return { ...handler(pet), autoInteract: pet.autonomous };
  return handler(pet);
});

function actionChoices(pet) {
  return Object.entries(pet.info.actions).map(([id, action]) => ({ id, label: action.label }));
}

ipcMain.on('dawanji:painted', (event, token) => {
  const pet = petFrom(event);
  if (!pet?.pending || pet.pending.token !== token || !pet.visible) return;
  group.recordAction(pet.info.id, pet.pending.action);
  if (pet.walk?.token === token) animateWalk(pet);
  pet.pending = null;
});
function moveDraggedPet(pet, position) {
  const { origin, offset } = pet.drag;
  placePet(pet, [position[0] + offset[0], position[1] + offset[1]]);
  const [actualX, actualY] = pet.window.getPosition();
  if (Math.abs(actualX - origin[0]) + Math.abs(actualY - origin[1]) > 4) pet.drag.moved = true;
}

async function reactToDrag(pet) {
  const available = () => !stopping && pet.visible && pet.ready && !pet.drag &&
    pets.get(pet.info.id) === pet && !group.busy && !pet.services.busy &&
    !['chat', 'group', 'schedule'].includes(pet.bubble && pet.speech?.source);
  if (!available()) return;
  const request = new AbortController();
  pet.touchRequest = request;
  const config = pet.services.runtime();
  pet.lastAiAt = Date.now();
  let response;
  const timer = setTimeout(() => request.abort(), 6500);
  try {
    if (config.enabled && config.apiKey && config.model) {
      response = await modelReply(pet.info, { ...dragContext(), userName: config.userName },
        { ...config, cancelSignal: request.signal }, 'drag');
    }
  } catch { /* Match the role's local reaction if the model is unavailable. */ }
  finally { clearTimeout(timer); }
  if (pet.touchRequest !== request) return;
  pet.touchRequest = null;
  if (!available()) return;
  const line = response?.text || dragFallback(pet.info.id, pet.lastDragLine, pet.info.lines);
  pet.lastDragLine = line;
  const action = response?.action || (!response?.text && pet.info.actions.wave ? 'wave' : null);
  if (action) playAction(pet.info.id, action, 'proactive');
  showBubble(pet, line, 'proactive');
}

ipcMain.on('dawanji:drag', (event, phase, position) => {
  const pet = petFrom(event);
  if (!pet?.visible || !Array.isArray(position) || position.length !== 2 || !position.every(Number.isFinite)) return;
  if (phase === 'begin' && !pet.drag) {
    cancelTouch(pet);
    stopWalk(pet);
    pet.pending = null;
    const origin = pet.window.getPosition();
    pet.drag = { origin, offset: [origin[0] - position[0], origin[1] - position[1]], moved: false };
    pet.lastDrag = pet.drag;
  } else if (phase === 'move' && pet.drag) {
    moveDraggedPet(pet, position);
  } else if ((phase === 'end' || phase === 'cancel') && pet.drag) {
    if (phase === 'end') moveDraggedPet(pet, position);
    const { moved } = pet.drag;
    pet.drag = null;
    scheduleSave();
    if (phase === 'end' && moved) reactToDrag(pet).catch(error => console.error(error.message));
  }
});
ipcMain.on('dawanji:click', async (event, doubleClick) => {
  const pet = petFrom(event);
  if (!pet) return;
  const context = touchContext(doubleClick, pet.lastTouch);
  const pats = doubleClick ? 2 : 1;
  const action = pet.services.validAction('pat');
  if (!playAction(pet.info.id, action, 'manual', '', { pats })) return;
  if (group.busy || pet.services.busy || !pet.visible) return;
  const request = new AbortController();
  pet.touchRequest = request;
  const config = pet.services.runtime();
  pet.lastTouch = { gesture: context.gesture, at: Date.now() };
  pet.lastAiAt = Date.now();
  let response;
  const timer = setTimeout(() => request.abort(), 6500);
  try {
    if (config.enabled && config.apiKey && config.model) {
      response = await modelReply(pet.info, { ...context, userName: config.userName },
        { ...config, cancelSignal: request.signal }, 'touch');
    }
  } catch { /* Use the matching local reaction on a timeout or service error. */ }
  finally { clearTimeout(timer); }
  if (pet.touchRequest !== request) return;
  if (stopping || !pet.visible || pet.drag || pets.get(pet.info.id) !== pet) return cancelTouch(pet);
  const line = response?.text || touchFallback(pet.info.id, doubleClick, pet.lastTouchLine, pet.info.lines);
  pet.lastTouchLine = line;
  pet.lastTouch.text = line;
  showBubble(pet, line, 'proactive');
  // Let the bubble appear immediately. Keep automatic actions and AI expressions
  // from interrupting the second pat, including when the reply is offline.
  await new Promise(resolve => setTimeout(resolve, Math.max(0, pats * PAT_MS + 100 - (Date.now() - pet.lastTouch.at))));
  if (pet.touchRequest !== request) return;
  pet.touchRequest = null;
  if (response?.action && !stopping && !pet.drag && pets.get(pet.info.id) === pet) {
    playAction(pet.info.id, response.action, 'proactive');
  }
});
ipcMain.on('dawanji:open-controls', (event) => {
  const pet = petFrom(event);
  if (!pet) return;
  Menu.buildFromTemplate([
    { label: '打开控制台', click: () => openControl(pet.info.id) },
    { type: 'separator' },
    ...[['gallery', '动作画廊'], ['chat', '聊天与办公'], ['settings', '角色设置'], ['schedule', '日程'], ['scale', '显示大小']]
      .map(([kind, label]) => ({ label, click: () => openTool(pet.info.id, kind) })),
    { label: '动作', submenu: actionChoices(pet).map(({ id, label }) => ({ label, click: () => playAction(pet.info.id, id) })) },
    { label: '走一走', click: () => startWalk(pet, true) },
    { label: '随机移动', type: 'checkbox', checked: pet.randomWalk, click: item => changePet(pet.info.id, { randomWalk: item.checked }) },
    { label: '继续气泡话题', enabled: Boolean(pet.speech), click: () => continueSpeech(pet) },
    { label: '立即回应', click: () => proactive(pet, false, true) },
    { label: '始终置顶', type: 'checkbox', checked: pet.alwaysOnTop, click: (item) => changePet(pet.info.id, { alwaysOnTop: item.checked }) },
    { label: '回到右下角', click: () => changePet(pet.info.id, { resetPosition: true }) },
    { label: '隐藏', click: () => changePet(pet.info.id, { visible: false }) },
    { label: '退出程序', click: () => app.quit() },
  ]).popup({ window: pet.window });
});
ipcMain.on('dawanji:continue-speech', (event) => {
  const pet = Array.from(pets.values()).find((entry) => entry.bubble?.webContents === event.sender);
  continueSpeech(pet);
});

app.whenReady().then(async () => {
  if (!primary) return;
  if (!storeBuild && app.isPackaged && !dataOverride) migrateProfile(path.join(app.getPath('appData'), 'desktop-pet-manager'), dataDirectory);
  saved = readSettings();
  provider = saved.provider && typeof saved.provider === 'object' ? saved.provider : {};
  const repository = storeBuild ? '' : migrateUpdateRepo(provider.updateRepo);
  if (repository !== provider.updateRepo) provider.lastUpdateAt = 0;
  provider.updateRepo = repository;
  // Preserve old encrypted overrides for rollback without consulting them at runtime.
  for (const [id, entry] of Object.entries(saved.pets || {})) {
    const old = entry?.model;
    if (!old) continue;
    if (old.key || old.useShared === false || (old.customized && old.useShared === undefined)) {
      saved.legacyModels = { ...saved.legacyModels, [id]: old };
    }
    if (provider.proactive === true) old.proactive = true;
  }
  delete provider.proactive;
  refreshCharacters();
  const icon = await loadTrayIcon();
  const trayIcon = sizeTrayIcon(icon);
  tray = new Tray(trayIcon);
  tray.setToolTip('大湾鸡桌宠');
  tray.on('click', openControl);
  screen.on('display-metrics-changed', (_event, _display, metrics) => {
    if (metrics.includes('scaleFactor') && !tray.isDestroyed()) tray.setImage(sizeTrayIcon(icon));
  });
  menu();
  openControl();
  scheduleUpdateCheck();
  globalShortcut.register('CommandOrControl+Alt+G', openControl);
  systemTimer = setInterval(() => { checkReminders(); pollCategory(); }, 20000);
  powerMonitor.on('resume', checkReminders);
  checkReminders();
  if (smoke) {
    const { verify } = require('./smoke');
    await verify(control, pets, charactersDirectory, group, trayIcon, tray, startWalk, chatPause, proactive);
    app.quit();
  }
}).catch((error) => { console.error(error); app.exit(1); });

app.on('second-instance', () => { if (provider) openControl(); });
app.on('before-quit', () => {
  stopping = true;
  group.stopDiscussion();
  clearInterval(systemTimer);
  clearTimeout(automaticUpdateTimer);
  globalShortcut.unregisterAll();
  clearTimeout(saveTimer);
  for (const pet of pets.values()) {
    clearTimeout(pet.timer);
    clearTimeout(pet.walkTimer);
    stopWalk(pet);
    closeBubble(pet);
  }
  if (provider && !smoke) {
    try { writeSettings(); } catch (error) { console.error(error.message); }
  }
});
app.on('window-all-closed', () => {});
