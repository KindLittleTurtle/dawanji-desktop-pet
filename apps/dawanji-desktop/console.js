const sourceUI = new URLSearchParams(location.search).get('ui') === 'source';
await import(sourceUI ? '../../pets/yunduo/src/renderer/markdown.js' : './shared-ui/markdown.js');

const consolePage = document.getElementById('consolePage');
const chatPage = document.getElementById('chatPage');
const openConsole = document.getElementById('openConsole');
const openGroup = document.getElementById('openGroup');
const groupMembers = document.getElementById('groupMembers');
const roster = document.getElementById('roster');
const roleDetails = document.getElementById('roleDetails');
const roleSwitches = document.getElementById('roleSwitches');
const roleCommands = document.getElementById('roleCommands');
const messages = document.getElementById('messages');
const composer = document.getElementById('composer');
const input = document.getElementById('message');
const send = document.getElementById('send');
const discuss = document.getElementById('discuss');
const rounds = document.getElementById('rounds');
const progress = document.getElementById('progress');
const clear = document.getElementById('clear');
const dialog = document.getElementById('settingsDialog');
const provider = document.getElementById('provider');
const system = document.getElementById('system');
const updateStatus = document.getElementById('updateStatus');
const cards = new Map();
let state;
let selected;
let detailsId;
let messageSignature;
const previews = new Map();
const maxMembers = 8;

function status(text) {
  document.getElementById(dialog.open ? 'settingsStatus' : 'status').textContent =
    text.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

async function act(action) {
  status('');
  try { return await action(); }
  catch (error) { status(error.message); return null; }
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function avatarOf(name, url) {
  const avatar = element('span', '', 'avatar');
  avatar.setAttribute('aria-hidden', 'true');
  if (url) {
    const image = element('img');
    image.src = url;
    image.alt = '';
    avatar.append(image);
  } else avatar.textContent = name.slice(0, 1);
  return avatar;
}

function showPage(page) {
  if (page !== chatPage && state?.discussion) act(window.pets.stopDiscussion);
  if (dialog.open) dialog.close();
  const chat = page === chatPage;
  window.pets.groupPage(chat);
  consolePage.hidden = chat;
  chatPage.hidden = !chat;
  openConsole.setAttribute('aria-pressed', String(!chat));
  openGroup.setAttribute('aria-pressed', String(chat));
  status('');
  if (chat) {
    if (state) paintChat();
    input.focus();
  }
}

openConsole.addEventListener('click', () => showPage(consolePage));
openGroup.addEventListener('click', () => showPage(chatPage));
window.pets.onShowGroup(() => showPage(chatPage));
window.pets.onShowConsole(id => {
  if (cards.has(id)) {
    selected = id;
    paintSelection();
  }
  showPage(consolePage);
  cards.get(selected)?.card.scrollIntoView({ block: 'nearest' });
});
for (const button of roleCommands.querySelectorAll('[data-tool]')) {
  button.addEventListener('click', () => act(() => window.pets.openTool(selected, button.dataset.tool)));
}

function createCard(pet) {
  const card = element('div', '', 'pet-card');
  card.dataset.petId = pet.id;
  const switchRole = element('button', '', 'role-select');
  switchRole.type = 'button';
  switchRole.title = pet.name;
  const copy = element('span', '', 'role-copy');
  const visible = element('span', '', 'role-visible');
  copy.append(element('strong', pet.name, 'role-name'), visible);
  switchRole.append(avatarOf(pet.name, pet.avatar), copy);
  switchRole.addEventListener('click', () => { selected = pet.id; paintSelection(); });
  const member = element('input', '', 'role-member');
  member.type = 'checkbox';
  member.checked = [...cards.values()].filter(entry => entry.member.checked).length < maxMembers;
  member.setAttribute('aria-label', `${pet.name}加入群聊`);
  member.addEventListener('change', paintChat);
  const choice = element('label');
  choice.title = pet.name;
  choice.append(member, element('span', pet.name));
  card.append(switchRole);
  return { card, visible, switchRole, member, choice, name: pet.name, avatar: pet.avatar };
}

function paintChat() {
  if (!state) return;
  const participants = Array.from(cards.values()).filter(({ member }) => member.checked);
  const active = state.discussion;
  const ready = participants.length >= 2 && participants.length <= maxMembers;
  send.disabled = (!active && state.busy) || !participants.length || participants.length > maxMembers;
  send.textContent = active ? '插话' : state.busy ? '回复中…' : '发送';
  input.placeholder = active ? '发送消息即可结束对聊，加入话题…' : '发消息，或给它们一个话题…';
  discuss.disabled = !active && (state.busy || !ready);
  discuss.textContent = active ? '停止对聊' : '让它们聊';
  discuss.classList.toggle('running', Boolean(active));
  rounds.hidden = Boolean(active);
  rounds.disabled = !ready || state.busy;
  for (const { member } of cards.values()) member.disabled = Boolean(active) || (!member.checked && participants.length >= maxMembers);
  progress.textContent = active ? `${active.index + 1}/${active.total} · ${active.name}`
    : cards.size > maxMembers ? `已选 ${participants.length}/${maxMembers} 位`
    : !ready ? '选 2–8 位角色' : state.provider.hasKey && state.provider.enabled ? '' : '离线演示';
  discuss.title = active ? '停止后保留本次对话' : `每轮每位角色说一次，共 ${participants.length * Number(rounds.value)} 次回复`;
  if (state.messages.length || previews.size) paintMessages();
  else {
    messageSignature = undefined;
    committed = [];
    paintEmptyChat(participants);
  }
}

function paintEmptyChat(participants) {
  const welcome = element('div', '', 'empty-chat');
  if (participants.length) {
    const lineup = element('div', '', 'empty-avatars');
    lineup.append(...participants.slice(0, 4).map(({ name, avatar }) => avatarOf(name, avatar)));
    welcome.append(lineup, element('p', participants.length > 1
      ? '输入话题，或直接点「让它们聊」。' : '选中的角色会回复你。'));
  } else welcome.append(element('p', '请在上方选择群聊成员。'));
  messages.replaceChildren(welcome);
}

function paintSelection() {
  for (const [id, card] of cards) {
    const active = selected === id;
    card.card.classList.toggle('active', active);
    card.switchRole.setAttribute('aria-pressed', String(active));
  }
  const pet = state.pets.find(({ id }) => id === selected);
  roleDetails.hidden = !pet;
  if (!pet) { detailsId = undefined; return; }
  const canWalk = pet.actions.some(({ id }) => ['run', 'tiptoe', 'sidestep', 'walk'].includes(id));
  document.getElementById('walkOnce').disabled = !pet.visible || !canWalk;
  if (detailsId !== pet.id) {
    detailsId = pet.id;
    roleSwitches.replaceChildren();
    for (const [key, label] of [['visible', '桌面显示'], ['alwaysOnTop', '始终置顶'], ['autonomous', '自发动作'], ['randomWalk', '随机移动']]) {
      const field = element('input');
      field.type = 'checkbox';
      field.name = key;
      field.addEventListener('change', () => act(() => window.pets.modify(pet.id, { [key]: field.checked })));
      const caption = element('label');
      caption.append(label, field);
      roleSwitches.append(caption);
    }
  }
  for (const field of roleSwitches.querySelectorAll('input')) {
    field.checked = Boolean(pet[field.name]);
    if (field.name === 'randomWalk') field.disabled = !canWalk;
  }
}

document.getElementById('walkOnce').addEventListener('click', async () => {
  const started = await act(() => window.pets.walk(selected));
  if (started === false) status('角色正在忙或没有足够的移动空间。');
});

messages.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link) return;
  event.preventDefault();
  act(() => window.petApp.openChatLink(link.href));
});

function messageRow(item, row = element('div')) {
  row.className = 'message ' + item.role;
  let body = row.querySelector('.message-body');
  if (!body) {
    body = element('div', '', 'message-body');
    if (item.role !== 'user') {
      row.append(avatarOf(item.name, cards.get(item.petId)?.avatar));
      body.append(element('strong', item.name));
    }
    body.append(element('div', '', 'text'));
    row.append(body);
  }
  const text = body.querySelector('.text');
  if (item.role === 'pet') window.renderMarkdown(text, item.text);
  else text.textContent = item.text;
  if (item.reasoning) showReasoning(row, item.reasoning);
  for (const args of item.searches || []) {
    const details = element('details');
    details.append(element('summary', '工具参数 · 联网搜索'), element('div', JSON.stringify(args, null, 2)));
    body.append(details);
  }
  return row;
}

function showReasoning(row, text) {
  let details = row.querySelector('details');
  if (!details) {
    details = element('details');
    details.append(element('summary', '推理内容'), element('div'));
    row.querySelector('.text').before(details);
  }
  window.renderReasoning(details.lastChild, text);
}


window.pets.onGroupPreview(part => {
  if (!state?.responding?.includes(part.petId)) return;
  window.updateChatList(messages, () => {
    const row = messageRow({ ...part, role: 'pet', text: part.text || '正在思考…' }, previews.get(part.petId));
    row.querySelector('.text').classList.toggle('waiting', !part.text);
    if (!previews.has(part.petId)) {
      messages.querySelector('.empty-chat')?.remove();
      previews.set(part.petId, row);
      messages.append(row);
    }
    row.classList.add('streaming');
  });
});

let committed = [];
function paintMessages() {
  const signature = JSON.stringify(state.messages);
  const finished = [...previews.keys()].filter(id => !state.responding?.includes(id));
  if (messageSignature === signature && !finished.length) return;
  messageSignature = signature;
  window.updateChatList(messages, () => {
    const previous = committed.slice();
    committed = state.messages.map(item => {
      const key = JSON.stringify(item);
      const found = previous.findIndex(entry => entry.key === key);
      if (found !== -1) return previous.splice(found, 1)[0];
      const preview = finished.includes(item.petId) ? previews.get(item.petId) : undefined;
      if (preview) previews.delete(item.petId);
      if (preview && item.role === 'error') {
        preview.className = 'message error';
        preview.querySelector('.waiting')?.remove();
        preview.querySelector('.message-body').append(element('div', '回复中断，以上内容未完成。' + item.text));
        return { key, row: preview };
      }
      preview?.querySelector('.text').classList.remove('waiting');
      return { key, row: messageRow(item, preview) };
    });
    for (const id of finished) previews.delete(id);
    window.syncChatRows(messages, [...committed.map(entry => entry.row), ...previews.values()]);
  });
}

function paint(next) {
  state = next;
  const listed = new Set(state.pets.map(({ id }) => id));
  for (const [id, entry] of cards) {
    if (listed.has(id)) continue;
    entry.card.remove();
    entry.choice.remove();
    cards.delete(id);
  }
  for (const pet of state.pets) {
    let card = cards.get(pet.id);
    if (!card || card.name !== pet.name || card.avatar !== pet.avatar) {
      const next = createCard(pet);
      if (card) {
        next.member.checked = card.member.checked;
        card.card.replaceWith(next.card);
        card.choice.replaceWith(next.choice);
      } else {
        roster.append(next.card);
        groupMembers.append(next.choice);
      }
      cards.set(pet.id, next);
      card = next;
    }
    card.visible.classList.toggle('shown', pet.visible);
    card.visible.textContent = pet.visible ? '显示中' : '已隐藏';
  }
  if (!listed.has(selected)) selected = state.pets[0]?.id;
  document.getElementById('noRoles').hidden = listed.size > 0;
  paintSelection();
  if (!chatPage.hidden || previews.size) paintChat();
  clear.disabled = state.busy || !state.messages.length;
  document.getElementById('reloadCharacters').disabled = state.busy;
  const errors = document.getElementById('characterErrors');
  errors.replaceChildren(...state.characterErrors.map(({ id, message }) => element('li', `${id} · ${message}`)));
  errors.hidden = errors.childElementCount === 0;
}

function modelValues() {
  return Object.fromEntries([...provider.elements].filter(field => field.name).map(field =>
    [field.name, field.type === 'checkbox' ? field.checked : field.value.trim()]));
}

function refreshCapabilities() {
  const fields = provider.elements;
  const chat = fields.apiStyle.value === 'chat' || (fields.apiStyle.value === 'auto' && /\/chat\/completions\/?$/i.test(fields.baseUrl.value));
  let deepSeek = false;
  try { deepSeek = new URL(fields.baseUrl.value).hostname === 'api.deepseek.com'; } catch { /* 地址还没填完 */ }
  fields.supportsReasoning.disabled = chat && !deepSeek;
  fields.reasoningEffort.disabled = fields.supportsReasoning.disabled || !fields.supportsReasoning.checked;
  fields.webSearch.disabled = document.getElementById('probeSearch').disabled = chat;
  document.getElementById('protocolNote').textContent = deepSeek
    ? 'DeepSeek 官方接口支持设置推理等级。未勾选支持推理时使用服务商默认值。返回的思考内容默认折叠。'
    : chat ? '推理与搜索由服务商控制。接口返回的推理内容默认折叠。'
      : '推理和联网搜索用于 Responses 单聊与群聊。';
  const count = input => {
    const match = input.value.trim().replace(/[,\s]/g, '').match(/^(\d+(?:\.\d+)?)([km])?$/i);
    if (!match) return 0;
    return Math.round(Number(match[1]) * ({ k: 1024, m: 1048576 }[match[2]?.toLowerCase()] || 1));
  };
  const context = count(fields.contextTokens);
  const output = count(fields.maxOutputTokens);
  const budget = document.getElementById('budget');
  if (context < 4096 || context > 2_000_000) budget.textContent = '上下文范围为 4096 到 2,000,000 tokens。';
  else if (output < 64 || output > context - 2048) budget.textContent =
    `最大输出范围为 64 到 ${(context - 2048).toLocaleString()} tokens，需为输入预留至少 2048 tokens。`;
  else budget.textContent = `角色、历史与附件可用约 ${(context - output).toLocaleString()} tokens。`;
}

provider.addEventListener('input', refreshCapabilities);
document.getElementById('capabilitiesPanel').addEventListener('input', refreshCapabilities);
for (const id of ['probeConnection', 'probeSearch']) {
  const button = document.getElementById(id);
  button.addEventListener('click', async () => {
    const search = id === 'probeSearch';
    button.disabled = true;
    status(search ? '正在检测联网搜索…' : '正在测试连接…');
    try {
      const result = await window.pets.probe(modelValues(), search);
      status(search ? (result.searched ? '已调用搜索工具。' : '接口已接受搜索工具，本次未触发检索。')
        : `连接成功 · ${result.style === 'chat' ? 'Chat Completions' : 'Responses'}`);
    } catch (error) { status(error.message); }
    finally { button.disabled = false; refreshCapabilities(); }
  });
}

function fillSettings(config) {
  const fields = provider.elements;
  fields.baseUrl.value = config.baseUrl || '';
  fields.model.value = config.model || '';
  fields.apiStyle.value = config.apiStyle || 'auto';
  for (const key of ['enabled', 'webSearch', 'supportsImages', 'supportsReasoning']) fields[key].checked = config[key];
  for (const key of ['contextTokens', 'maxOutputTokens']) {
    const n = config[key];
    fields[key].value = n % 1048576 === 0 ? `${n / 1048576}M` : n % 1024 === 0 ? `${n / 1024}K` : n;
  }
  fields.reasoningEffort.value = config.reasoningEffort;
  refreshCapabilities();
  document.getElementById('version').textContent = `v${state.version}`;
  fields.apiKey.placeholder = config.hasKey ? '已保存，留空保留' : '留空时使用离线演示';
  document.getElementById('mode').textContent = config.hasKey && config.enabled ? '所有角色共用此接口和模型能力。' : '当前为离线演示。启用并配置接口后，所有角色共用同一模型。';
  system.elements.updateRepo.value = config.updateRepo || '';
  showRoleVersion();
  const store = config.storeBuild === true;
  document.getElementById('storeInfo').hidden = !store;
  system.hidden = store;
  document.getElementById('checkUpdate').parentElement.hidden = store;
  system.elements.mirror.value = config.mirror || 'auto';
  system.elements.login.checked = config.login === true;
  system.elements.login.disabled = !config.loginSupported;
}

document.getElementById('openSettings').addEventListener('click', () => {
  if (!state) return;
  fillSettings(state.provider);
  dialog.showModal();
  status('');
});
dialog.addEventListener('close', () => { provider.elements.apiKey.value = ''; provider.elements.clearKey.checked = false; });
document.getElementById('closeSettings').addEventListener('click', () => dialog.close());
const tabs = [...dialog.querySelectorAll('[data-panel]')];
for (const tab of tabs) tab.addEventListener('click', () => {
  document.getElementById('modelActions').hidden = !['modelPanel', 'capabilitiesPanel'].includes(tab.dataset.panel);
  for (const item of tabs) {
    const active = tab === item;
    item.setAttribute('aria-pressed', String(active));
    document.getElementById(item.dataset.panel).hidden = !active;
  }
  status('');
});

provider.addEventListener('submit', async (event) => {
  event.preventDefault();
  const fields = provider.elements;
  const result = await act(() => window.pets.provider(modelValues()));
  if (!result) return;
  fields.apiKey.value = '';
  fields.clearKey.checked = false;
  fillSettings(result);
  status('已保存。');
});

async function startChat(peer) {
  if (peer ? discuss.disabled : send.disabled) return;
  const text = input.value.trim();
  if (!text && !peer) return;
  const ids = Array.from(cards).filter(([, card]) => card.member.checked).map(([id]) => id);
  const draft = input.value;
  input.value = '';
  messages.scrollTop = messages.scrollHeight;
  const result = await act(() => peer ? window.pets.discuss(text, ids, Number(rounds.value)) : window.pets.send(text, ids));
  if (!result && !input.value) input.value = draft;
}
rounds.addEventListener('change', paintChat);
discuss.addEventListener('click', () => state.discussion ? act(window.pets.stopDiscussion) : startChat(true));
composer.addEventListener('submit', (event) => {
  event.preventDefault();
  startChat(false);
});
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!send.disabled) composer.requestSubmit();
  }
});
clear.addEventListener('click', () => act(window.pets.clear));

system.addEventListener('submit', async (event) => {
  event.preventDefault();
  const { updateRepo, mirror, login } = system.elements;
  const result = await act(() => window.pets.programSettings({ updateRepo: updateRepo.value, mirror: mirror.value, login: login.checked }));
  if (!result) return;
  state.provider = result;
  installUpdate.disabled = true;
  openRelease.disabled = true;
  status('已保存。');
});
const checkUpdate = document.getElementById('checkUpdate');
const installUpdate = document.getElementById('installUpdate');
const cancelUpdate = document.getElementById('cancelUpdate');
const openRelease = document.getElementById('openRelease');
checkUpdate.addEventListener('click', async () => {
  checkUpdate.disabled = true;
  installUpdate.disabled = openRelease.disabled = true;
  updateStatus.textContent = '正在检查版本…';
  try {
    const result = await window.pets.checkUpdate();
    installUpdate.disabled = !result.updateAvailable || !result.installable;
    openRelease.disabled = false;
    updateStatus.textContent = result.updateAvailable
      ? `发现 ${result.latestVersion}。${result.notes}` : `当前版本已是 ${result.latestVersion}。`;
  } catch (error) { updateStatus.textContent = error.message; }
  finally { checkUpdate.disabled = false; }
});
installUpdate.addEventListener('click', async () => {
  installUpdate.disabled = checkUpdate.disabled = true;
  cancelUpdate.disabled = false;
  updateStatus.textContent = '正在下载并校验更新包…';
  try { updateStatus.textContent = await window.pets.installUpdate() || '安装器已打开。'; }
  catch (error) { updateStatus.textContent = error.message; }
  finally { installUpdate.disabled = checkUpdate.disabled = false; cancelUpdate.disabled = true; }
});
cancelUpdate.addEventListener('click', () => act(window.pets.cancelUpdate));
openRelease.addEventListener('click', () => act(window.pets.openRelease));
window.pets.onUpdateProgress((percent) => { updateStatus.textContent = `正在下载并核验 ${Math.round(percent)}%`; });
document.getElementById('characterFolder').addEventListener('click', () => act(window.pets.openCharacterFolder));
document.getElementById('reloadCharacters').addEventListener('click', async () => {
  const result = await act(window.pets.reloadCharacters);
  if (result) status(`已加载 ${result.pets.length} 个角色。`);
});
const roleCheck = document.getElementById('roleCheck');
const roleInstall = document.getElementById('roleInstall');
const roleStatus = document.getElementById('roleStatus');
function showRoleVersion() {
  document.getElementById('roleVersion').textContent = '角色内容 · ' + (state.roleRevision ? 'R' + state.roleRevision : '本地版');
}
for (const [button, action] of [[roleCheck,'check'],[roleInstall,'install']]) {
  button.addEventListener('click', async () => {
    roleCheck.disabled = roleInstall.disabled = true;
    roleStatus.textContent = action === 'check' ? '正在检查官方角色包…' : '正在切换角色内容…';
    try {
      const result = await window.pets.roleUpdate(action);
      roleStatus.textContent = result.label || result;
      roleInstall.disabled = !result.label;
    } catch (error) {
      roleStatus.textContent = error.message.split('Error: ').pop();
      roleInstall.disabled = action !== 'install';
    } finally { roleCheck.disabled = false; showRoleVersion(); }
  });
}
window.pets.onState(paint);
act(window.pets.init).then((initial) => { if (initial) paint(initial); });
