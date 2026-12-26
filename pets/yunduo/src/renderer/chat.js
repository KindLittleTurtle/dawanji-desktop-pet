const messagesEl = document.getElementById('messages');
const inputEl = document.getElementById('input');
const sendBtn = document.getElementById('send');
const clearBtn = document.getElementById('clear');
const filePath = document.getElementById('filePath');
const pathEntry = document.getElementById('pathEntry');
const togglePath = document.getElementById('togglePath');
const readButton = document.getElementById('readFile');
const filePicker = document.getElementById('images');
const attachStatus = document.getElementById('attachStatus');
const attachmentList = document.getElementById('attachments');
const imageButton = document.getElementById('pickImages');
let pendingAttachments = [];
let sending = false;
let previewRow;
let characterName = '云朵';

function detailBlock(title, value, render) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = title;
  const content = document.createElement('div');
  if (render) render(content, value);
  else content.textContent = value;
  details.append(summary, content);
  return details;
}

let historyRows = [];
function assistantRow(row, part, streaming) {
  row.className = streaming ? 'msg assistant streaming' : 'msg assistant';
  let bubble = row.querySelector('.bubble');
  if (!bubble) {
    bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.append(document.createElement('div'));
    row.replaceChildren(bubble);
  }
  const content = [part.progress, part.text].filter(Boolean).join('\n\n');
  bubble.lastChild.classList.toggle('waiting', !content);
  window.renderMarkdown(bubble.lastChild, content || characterName + '正在想…');
  if (part.reasoning) {
    if (!bubble.querySelector('details')) bubble.prepend(detailBlock('推理内容', part.reasoning, window.renderReasoning));
    else window.renderReasoning(bubble.firstChild.lastChild, part.reasoning);
  }
  return row;
}

function messageRow(item, row = document.createElement('div')) {
  if (item.role === 'assistant') return assistantRow(row, item, false);
  row.className = 'msg ' + item.role;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = item.text;
  for (const file of item.attachments || []) {
    const label = document.createElement('div');
    label.textContent = (file.kind === 'image' ? '图片' : '文件') + ' · ' + file.name;
    bubble.append(label);
  }
  row.append(bubble);
  return row;
}

function toolCard(result) {
  if (!result) return;
  const card = document.createElement('div');
  card.className = 'tool';
  card.textContent = result.message || '办公操作已完成';
  if (result.tool) card.append(detailBlock(`工具参数 · ${result.tool.name}`, JSON.stringify(result.tool.arguments, null, 2)));
  if (result.path) {
    const line = document.createElement('div');
    line.textContent = result.path;
    card.appendChild(line);
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.textContent = '打开所在文件夹';
    openBtn.addEventListener('click', () => window.petApp.openChatOutput(result.path));
    card.appendChild(openBtn);
  }
  return card;
}


function paintHistory(history = [], pending) {
  window.updateChatList(messagesEl, () => {
    const previous = historyRows.slice();
    historyRows = history.map((item, index) => {
      const key = JSON.stringify(item);
      const final = pending && index === history.length - 1 && item.role === 'assistant';
      const found = previous.findIndex(entry => entry.key === key);
      if (!final && found !== -1) return previous.splice(found, 1)[0];
      const row = final ? messageRow(item, pending) : messageRow(item);
      const nodes = [row, ...(item.toolResults || []).filter(Boolean).map(toolCard)];
      if (item.remembered?.length) {
        const note = document.createElement('div');
        note.className = 'typing';
        note.textContent = '已记住：' + item.remembered.join('、');
        nodes.push(note);
      }
      return {key, nodes};
    });
    const rows = historyRows.flatMap(entry => entry.nodes);
    if (!rows.length) rows.push(messageRow({role:'assistant', text:characterName + '在这里。想聊天、整理想法，或者让我帮你做一份简单办公文档，都可以。'}));
    window.syncChatRows(messagesEl, rows);
  });
}

window.petApp.onChatPreview(part => {
  if (!sending || !previewRow) return;
  window.updateChatList(messagesEl, () => assistantRow(previewRow, part, true));
});

async function sendMessage() {
  const text = inputEl.value.trim();
  if (sending || (!text && !pendingAttachments.length)) return;
  sending = true;
  const attachments = pendingAttachments;
  pendingAttachments = [];
  renderAttachments();
  inputEl.value = '';
  sendBtn.disabled = true;
  if (!historyRows.length) messagesEl.replaceChildren();
  const user = {role: 'user', text, attachments: attachments.map(({kind, name}) => ({kind, name}))};
  const row = messageRow(user);
  historyRows.push({key: JSON.stringify(user), nodes: [row]});
  messagesEl.append(row);
  const typing = document.createElement('div');
  previewRow = typing;
  typing.className = 'typing';
  typing.textContent = `${characterName}正在想…`;
  messagesEl.appendChild(typing);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  try {
    const result = await window.petApp.sendChatMessage({ text, attachments });
    paintHistory(result.history, typing);
  } catch (error) {
    window.updateChatList(messagesEl, () => {
      const bubble = typing.querySelector('.bubble');
      if (!bubble) {
        assistantRow(typing, {text: '这次没有接上：' + error.message}, false);
        return;
      }
      typing.classList.remove('streaming');
      bubble.querySelector('.waiting')?.remove();
      const notice = document.createElement('div');
      notice.className = 'typing';
      notice.textContent = '回复中断，以上内容未完成。' + error.message;
      bubble.append(notice);
    });
    if (!inputEl.value) inputEl.value = text;
    pendingAttachments = [...attachments, ...pendingAttachments].slice(0, 3);
    renderAttachments();
  } finally {
    previewRow = null;
    sendBtn.disabled = false;
    sending = false;
    inputEl.focus({preventScroll: true});
  }
}

function renderAttachments() {
  attachmentList.replaceChildren();
  attachmentList.hidden = pendingAttachments.length === 0;
  for (const item of pendingAttachments) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = `${item.name} ×`;
    chip.setAttribute('aria-label', `移除 ${item.name}`);
    if (item.kind === 'image') {
      const preview = document.createElement('img');
      preview.src = item.dataUrl;
      preview.width = 28;
      preview.height = 28;
      preview.alt = '';
      chip.prepend(preview, ' ');
    }
    chip.addEventListener('click', () => {
      pendingAttachments = pendingAttachments.filter((candidate) => candidate !== item);
      renderAttachments();
    });
    attachmentList.append(chip);
  }
}

function addAttachment(item) {
  if (pendingAttachments.length >= 3) throw new Error('每条消息最多发送 3 个附件');
  pendingAttachments.push(item);
  renderAttachments();
}

function showPathEntry(visible) {
  togglePath.setAttribute('aria-expanded', String(visible));
  pathEntry.hidden = !visible;
  if (visible) filePath.focus();
}

togglePath.addEventListener('click', () => showPathEntry(pathEntry.hidden));
filePath.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { showPathEntry(false); togglePath.focus(); }
  if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); readButton.click(); }
});

readButton.addEventListener('click', async () => {
  readButton.disabled = true;
  try {
    addAttachment(await window.petApp.readChatFile(filePath.value));
    filePath.value = '';
    attachStatus.textContent = '';
    showPathEntry(false);
    inputEl.focus();
  } catch (error) { attachStatus.textContent = error.message; }
  finally { readButton.disabled = false; }
});

imageButton.addEventListener('click', () => filePicker.click());
filePicker.addEventListener('change', async () => {
  const files = [...filePicker.files];
  filePicker.value = '';
  try {
    for (const file of files) {
      if (file.size > 8 * 1024 * 1024) throw new Error('图片不能超过 8 MB');
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.readAsDataURL(file);
      });
      addAttachment({ kind: 'image', name: file.name, dataUrl });
    }
    attachStatus.textContent = '';
  } catch (error) { attachStatus.textContent = error.message; }
});

function updateAiCapabilities(settings) {
  if (settings.characterName) {
    characterName = settings.characterName;
    document.title = `和${characterName}聊天`;
    document.querySelector('header .title').textContent = `和${characterName}聊天`;
    inputEl.placeholder = `和${characterName}说点什么…`;
  }
  imageButton.disabled = !settings.supportsImages;
  imageButton.title = settings.supportsImages ? '' : '当前模型未启用图像输入';
}

window.petApp.getAiSettings().then(updateAiCapabilities).catch(() => {});
window.petApp.onAiSettingsUpdated(updateAiCapabilities);
messagesEl.addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link) return;
  event.preventDefault();
  window.petApp.openChatLink(link.href).catch((error) => { attachStatus.textContent = error.message; });
});

window.petApp.getChatHistory().then(history => { if (!sending && !historyRows.length) paintHistory(history); });
window.petApp.onChatHistoryUpdated(history => { if (!sending) paintHistory(history); });

sendBtn.addEventListener('click', sendMessage);
inputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    sendMessage();
  }
});
clearBtn.addEventListener('click', async () => {
  try {
    await window.petApp.clearChatHistory();
    pendingAttachments = [];
    renderAttachments();
    paintHistory([]);
  } catch (error) { attachStatus.textContent = error.message; }
});
document.querySelectorAll('[data-prompt]').forEach((button) => {
  button.addEventListener('click', () => {
    inputEl.value = button.dataset.prompt;
    inputEl.focus();
  });
});
