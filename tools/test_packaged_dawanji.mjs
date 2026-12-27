import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const executable = process.argv[2];
if (!executable) throw new Error('Usage: node tools/test_packaged_dawanji.mjs <大湾鸡桌宠.exe>');
const screenshots = process.env.DAWANJI_UI_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const output = fileURLToPath(new URL('../dist/', import.meta.url));
await mkdir(output, { recursive: true });
const testRoot = await mkdtemp(join(output, 'dawanji-product-'));
const profile = join(testRoot, 'profile');
const requests = [];
const bodies = [];
let holdSecondTurn = false;
let pendingTurn = false;
let turnCancelled = false;
const bubbleText = '嘿嘿，再往左一点点～';
const patReply = '对，就是这里！小水花都要歪啦～';
const dragReply = '站稳啦，换个地方也挺好！';

const model = createServer(async (request, response) => {
  let data = '';
  for await (const chunk of request) data += chunk;
  const body = JSON.parse(data);
  const input = Array.isArray(body.input) ? body.input[0].content[0].text : body.input;
  let context;
  try { context = JSON.parse(input); } catch { context = {}; }
  requests.push(context);
  bodies.push(body);
  let result = { text: '桌宠收到啦。', action: 'wave' };
  if (context.event === 'drag-end') result = { text: dragReply, action: 'wave' };
  if (context.event === 'pat') result = {text:context.previous ? patReply : '朵朵也蹭蹭你的手心。',action:'jump'};
  if (context.discussion) {
    if (holdSecondTurn && context.discussion.index === 1) {
      pendingTurn = true;
      response.once('close', () => { turnCancelled = !response.writableEnded; });
      return;
    }
    const line = (context.speaker === '跳跳公主' ? 0 : 1) + (context.discussion.index < 2 ? 0 : 2);
    result.text = ['朵朵，今天想排哪支舞？','我想试试水波舞，跳跳能陪我练吗？','当然！我来数拍，你先转一圈。','那就说好啦，最后一起挥手！'][line];
    result.action = ['think', 'jump', 'groove', 'wave'][line];
  } else if (context.roster) {
    result.text = '**桌宠**收到啦。';
    result.action = context.speaker === '跳跳公主' ? 'spin' : 'laugh';
  }
  const latestUserMessage = context.history?.split('\n').filter((line) => line.startsWith('用户：')).at(-1) || '';
  if (context.event === 'chat' && latestUserMessage.includes('生成测试文档')) {
    if (context.history.includes('工具执行结果')) result.text = '**已完成办公测试**';
    else result.tool = { name: 'create_note', arguments: { filename: '集成测试文档', format: 'md', content: '大湾鸡桌宠写入通过' } };
  } else if (context.event === 'chat') {
    result.text = '我记住啦';
    result.action = null;
    result.memory = ['喜欢热可可'];
  }
  const output_text = context.gesture?.includes('摸了摸你的头') ? `{"text":"${bubbleText}","action":"` : JSON.stringify(result);
  const output = body.reasoning ? [{ type: 'reasoning', summary: [{ text: '**检查请求****整理回复**' }] }] : [];
  response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ output_text, output }));
});

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function until(check, description) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(85);
  }
  throw new Error(`等待超时：${description}`);
}

const sockets = [];
let child;
try {
  const apiPort = await listen(model);
  await mkdir(profile);
  await writeFile(join(profile, 'settings.json'), JSON.stringify({ pets: {
    yunduo: { randomWalk: true, model: { enabled: false, customized: true, useShared: false,
      model: 'legacy', baseUrl: 'http://127.0.0.1:1', maxOutputTokens: 1024, userName: '旧昵称' } },
  }}));
  const reserve = createTcpServer();
  const debugPort = await listen(reserve);
  await new Promise((done) => reserve.close(done));
  const launchOptions = {
    cwd: testRoot,
    env: { ...process.env, DAWANJI_USER_DATA: profile, DAWANJI_OFFICE_ROOT: testRoot, TEMP: testRoot },
    stdio: ['ignore', 'ignore', 'pipe'],
  };
  const platformArgs = process.platform === 'win32' ? ['--no-sandbox'] : [];
  child = spawn(resolve(executable), [`--remote-debugging-port=${debugPort}`, ...platformArgs], launchOptions);
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });

  async function targets() {
    if (child.exitCode !== null) throw new Error(`成品进程退出 ${child.exitCode}\n${stderr}`);
    try { return await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json(); }
    catch { return []; }
  }

  async function renderer(predicate, label) {
    const target = await until(async () => (await targets()).find(predicate), label);
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    sockets.push(socket);
    await once(socket, 'open');
    const pending = new Map();
    const exceptions = [];
    let sequence = 0;
    socket.addEventListener('message', ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.method === 'Runtime.exceptionThrown') {
        const details = msg.params.exceptionDetails;
        exceptions.push(details.exception?.description || details.text);
      }
      const reply = pending.get(msg.id);
      if (reply) reply.resolve(msg);
    });
    socket.addEventListener('close', () => {
      for (const request of pending.values()) request.reject(new Error(`${label} 调试连接已关闭`));
    });
    async function command(method, params) {
      if (socket.readyState !== WebSocket.OPEN) throw new Error(`${label} 窗口已关闭`);
      const id = ++sequence;
      let timeout;
      const reply = await new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${label} ${method} 超时`)), 15000);
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      }).finally(() => {
        clearTimeout(timeout);
        pending.delete(id);
      });
      if (reply.error || reply.result?.exceptionDetails) {
        throw new Error(reply.error?.message || reply.result.exceptionDetails.exception?.description || reply.result.exceptionDetails.text);
      }
      return reply.result;
    }
    const evaluate = async (expression) => (await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    await command('Runtime.enable');
    evaluate.exceptions = exceptions;
    evaluate.focus = () => command('Page.bringToFront');
    evaluate.click = async (selector) => {
      const point = await evaluate(`(() => {
        const node = document.querySelector(${JSON.stringify(selector)});
        if (!node || node.disabled) return null;
        const rect = node.getBoundingClientRect();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
      })()`);
      assert.ok(point, `控件不可点击 ${selector}`);
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      for (const type of ['mousePressed', 'mouseReleased']) {
        await command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
      }
    };
    evaluate.type = async (selector, text) => {
      await evaluate.click(selector);
      assert.ok(await evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`));
      await command('Input.insertText', { text });
      assert.equal(await evaluate('document.activeElement.value'), text);
    };
    evaluate.capture = async (filename) => {
      if (!screenshots) return;
      const image = await command('Page.captureScreenshot', { format: 'png', fromSurface: true });
      await writeFile(join(screenshots, filename), Buffer.from(image.data, 'base64'));
    };
    return evaluate;
  }

  const expectedId = { '云朵': 'yunduo', '跳跳公主': 'tiaotiao', '测试新角色': 'sample' };
  const view = (filename, title = '') => renderer((target) => {
    const url = new URL(target.url);
    if (!url.pathname.endsWith(`/${filename}.html`)) return false;
    const role = url.searchParams.get('role');
    return !title || (role ? role === expectedId[title] : target.title.includes(title));
  }, title ? `${title} · ${filename}` : filename);
  const panel = await view('index');
  if (process.env.DAWANJI_EXPECT_ELECTRON) {
    const agent = await panel('navigator.userAgent');
    assert.ok(agent.includes('Electron/' + process.env.DAWANJI_EXPECT_ELECTRON), agent);
    console.log('Packaged Electron runtime', process.env.DAWANJI_EXPECT_ELECTRON);
  }
  if (process.env.DAWANJI_TEST_ROLE_FEED === '1') {
    await until(() => panel("document.querySelectorAll('.pet-card').length === 2"), '角色包测试初始列表');
    await panel.click('#openSettings');
    await panel.click('[data-panel=systemPanel]');
    await panel.click('#roleCheck');
    await until(() => panel("!document.getElementById('roleCheck').disabled"), '角色清单');
    const info = await panel("document.getElementById('roleStatus').textContent");
    assert.match(info, /角色包 R\d+/);
    await panel.click('#roleInstall');
    await until(() => panel("document.getElementById('roleStatus').textContent.includes('已应用')"), '应用官方角色包');
    const version = await panel("window.pets.init().then(s=>s.roleRevision)");
    assert.ok(version >= 1);
    assert.equal(await panel("document.getElementById('roleRestore') === null"),true);
    assert.equal(await panel("window.pets.roleUpdate('restore').then(()=>false,()=>true)"),true);
    assert.equal(await panel("window.pets.init().then(s=>s.roleRevision)"),version);
    // Settings remember the active tab when reopened in the same session.
    await panel.click('[data-panel=modelPanel]');
    assert.ok(await panel("document.querySelector('#provider [name=baseUrl]').offsetHeight > 0"));
    await panel.click('#closeSettings');
    await delay(1000);
    console.log('已验证官方角色包检查、应用和旧恢复指令失效',info);
  }
  const cloud = await view('pet', '云朵');
  const jump = await view('pet', '跳跳公主');
  // Exercise renderer pointer handling and the actual native window/IPC. Synthetic
  // pointer capture alone is stubbed because the browser only captures trusted input.
  const gesture = (pet, end, dx) => pet(`(() => {
    const canvas = document.getElementById('stage');
    const capture = canvas.setPointerCapture;
    canvas.setPointerCapture = () => {};
    const send = (type, distance) => canvas.dispatchEvent(new PointerEvent(type, {
      button: 0, pointerId: 19, screenX: screenX + distance, screenY,
    }));
    const startX = screenX;
    const startY = screenY;
    const fixed = (type, distance) => canvas.dispatchEvent(new PointerEvent(type, {
      button: 0, pointerId: 19, screenX: startX + distance, screenY: startY,
    }));
    try {
      send('pointerdown', 0);
      fixed('pointermove', ${dx});
      fixed(${JSON.stringify(end)}, ${dx});
      fixed('lostpointercapture', ${dx});
    } finally { canvas.setPointerCapture = capture; }
  })()`);
  const cloudStart = await cloud('screenX');
  await gesture(cloud, 'pointerup', -52);
  await until(async () => await cloud('screenX') < cloudStart - 20, '拖动移动真实窗体');
  const offlineDrag = await view('speech', '云朵');
  const cloudDragLines = JSON.parse(await readFile(new URL('../pets/yunduo/assets/companions.json',import.meta.url),'utf8')).lines.yunduo[2];
  await until(() => offlineDrag(`${JSON.stringify(cloudDragLines)}.includes(document.getElementById('speechText')?.textContent)`),
    '模型未启用时显示云朵拖动反馈');
  assert.equal(requests.length, 0, '离线拖动不调用模型');
  // Observe the actual canvas after drawImage, independently of the reply and IPC payload.
  async function watchPaint(pet) {
    await until(() => pet("document.getElementById('stage').dataset.action === 'idle'"), '上一次动作结束');
    await pet(`(() => {
      window.paintObserver?.disconnect();
      const stage = document.getElementById('stage');
      const frames = window.paintedFrames = new Map();
      window.paintObserver = new MutationObserver(() => {
        const action = stage.dataset.action;
        if (!action || action === 'idle') return;
        const pixels = stage.getContext('2d').getImageData(0, 0, stage.width, stage.height).data;
        let hash = 0;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i]) hash = Math.imul(hash ^ pixels[i], 16777619) ^ i;
        }
        if (!hash) return;
        if (!frames.has(action)) frames.set(action, new Set());
        frames.get(action).add(hash);
      });
      window.paintObserver.observe(stage, { attributes: true, attributeFilter: ['data-action'] });
    })()`);
  }
  async function checkPaint(pet, label, actions) {
    const counts = () => pet('Object.fromEntries(Array.from(window.paintedFrames, ([k,v]) => [k, v.size]))');
    const frames = await until(async () => {
      const values = await counts();
      return actions.every(action => values[action] >= 2) && values;
    }, label + ' 至少两帧不同的非空画面 ' + actions.join(', '));
    await pet('window.paintObserver.disconnect()');
    assert.deepEqual(Object.keys(frames), actions, label + ' 动作顺序及角色归属');
    console.log('CDP', label, frames);
  }
  await until(() => panel("document.querySelectorAll('.pet-card').length === 2"), '内置的两只角色');
  for (const pet of [cloud, jump]) await until(() => pet("document.querySelector('canvas')?.dataset.action === 'idle'"), '形象绘制');
  assert.match(await cloud("window.pets.init().then(x => x.pet.actions.idle.strip)"), /\/profile\/characters\/yunduo\//);
  assert.match(await jump("window.pets.init().then(x => x.pet.actions.idle.strip)"), /\/profile\/characters\/tiaotiao\//);
  assert.ok(JSON.parse(await readFile(join(profile, 'characters', 'yunduo', 'actions.json'), 'utf8')).actions.length === 16);
  assert.ok(JSON.parse(await readFile(join(profile, 'characters', 'tiaotiao', 'actions.json'), 'utf8')).actions.length === 24);
  const jumpNotes = JSON.parse(await readFile(join(profile, 'characters', 'tiaotiao', 'persona.json'), 'utf8'));
  assert.match(jumpNotes.essentials[0], /留意身边的人/);
  assert.ok(jumpNotes.topics.length >= 28);
  assert.doesNotMatch(jumpNotes.essentials.join(''), /哦卖噶使/);
  assert.match(jumpNotes.topics.find(t => t.keys.includes('口头禅')).notes.join(''), /哦卖噶使.*偶尔/);
  assert.ok(await panel(`innerWidth <= 520 && innerHeight <= 580 &&
    !document.querySelector('#consolePage').hidden && document.querySelector('#chatPage').hidden &&
    document.querySelector('#roleCommands').getBoundingClientRect().bottom <= innerHeight &&
    document.querySelector('.app-header img').naturalWidth > 0`), '控制台首页、托盘资源及默认可见范围');
  await panel.capture('主界面.png');
  const initialPosition = await jump('[screenX, screenY]');
  await panel.click('#walkOnce');
  await until(async () => {
    const [x, y] = await jump('[screenX, screenY]');
    return Math.hypot(x - initialPosition[0], y - initialPosition[1]) > 30;
  }, '点击走一走触发真实移窗');
  await delay(1100);
  const currentPosition = await jump('[screenX, screenY]');
  console.log('CDP 跳跳移动', initialPosition, currentPosition);
  const walkBubble = await view('speech', '跳跳公主');
  await until(() => walkBubble("Boolean(document.getElementById('speechText')?.textContent.trim())"), '走一走完成后弹出本地气泡');
  await walkBubble.capture('移动气泡.png');
  await panel.click('#roleSwitches input[name=randomWalk]');
  await until(() => panel("window.pets.init().then(s => !s.pets.find(p => p.id === 'tiaotiao').randomWalk)"), '关闭随机移动');
  await panel.click('#roleSwitches input[name=randomWalk]');
  console.log('CDP 首页', await panel('({ width: innerWidth, height: innerHeight, groupHidden: document.querySelector("#chatPage").hidden })'));
  await panel.click('#openSettings');
  assert.ok(await panel("document.querySelector('#settingsDialog').open && document.querySelector('#provider').getBoundingClientRect().bottom <= innerHeight"));
  await panel.capture('程序设置.png');
  if (process.env.DAWANJI_STORE_TEST === '1') {
    await panel.click('[data-panel=systemPanel]');
    assert.ok(await panel("document.querySelector('#storeInfo').offsetHeight > 0 && !document.querySelector('#checkUpdate').offsetHeight && !document.querySelector('#system').offsetHeight"));
    await panel.capture('商店更新.png');
    await panel.click('[data-panel=modelPanel]');
  }
  await panel.click('#closeSettings');
  await panel.click('[data-pet-id=yunduo] .role-select');
  await panel.click('#openGroup');
  const chatState = () => panel(`({
    members: [...document.querySelectorAll('#groupMembers input:checked')].map(input => input.labels[0].textContent),
    draft: document.querySelector('#message').value,
    messages: [...document.querySelectorAll('#messages .text')].map(el => el.textContent),
  })`);
  const greeting = '跳跳、云朵，你们都在吗？';
  await panel.type('#message', greeting);
  await panel.click('#send');
  await until(() => panel("document.querySelectorAll('#messages .message.pet').length === 2"), '离线双角色回复');
  const replies = await chatState();
  assert.equal(replies.messages[0], greeting);
  assert.equal(replies.draft, '');
  console.log('CDP 离线群聊', replies);
  await panel.capture('离线双角色回复.png');
  await panel.click('#groupMembers input[aria-label="跳跳公主加入群聊"]');
  assert.equal(await panel("document.getElementById('discuss').disabled"), true);
  await panel.type('#message', '云朵，下午想去哪儿玩？');
  const before = await chatState();
  assert.deepEqual(before.members, ['云朵']);
  await panel.capture('重开前的草稿.png');
  const second = spawn(resolve(executable), platformArgs, launchOptions);
  try {
    await until(() => panel("!document.querySelector('#consolePage').hidden"), '再次启动唤回控制台');
    assert.equal(await panel("document.querySelector('.pet-card.active').dataset.petId"), 'yunduo');
    await panel.capture('唤回控制台.png');
  } finally {
    if (second.exitCode === null && second.signalCode === null) second.kill();
  }
  await panel.click('#openGroup');
  const after = await chatState();
  assert.deepEqual(after, before);
  console.log('CDP 重开后群聊状态逐项比对通过', after);
  await panel.capture('返回群聊.png');
  await panel.click('#clear');
  await until(() => panel("document.querySelectorAll('#messages .message').length === 0"), '清空测试对话');
  await panel.click('#groupMembers input[aria-label="跳跳公主加入群聊"]');
  await panel("document.getElementById('message').value = ''");
  await panel.click('#openConsole');

  await panel.click('#openSettings');
  await panel.type('[name=baseUrl]', `http://127.0.0.1:${apiPort}`);
  await panel.type('[name=model]', 'fixture');
  await panel.type('[name=apiKey]', 'local-test-key');
  await panel.click('#probeConnection');
  await until(() => panel("document.querySelector('#settingsStatus').textContent.includes('连接成功')"), '测试默认连接');
  await panel.click('[data-panel=capabilitiesPanel]');
  await panel.click('[name=supportsImages]');
  await panel.click('[name=supportsReasoning]');
  await panel.click('[name=webSearch]');
  await panel(`const fields = document.querySelector('#provider').elements;
    fields.reasoningEffort.value='high'; fields.contextTokens.value='1M'; fields.maxOutputTokens.value='1M';
    fields.maxOutputTokens.dispatchEvent(new Event('input',{bubbles:true}))`);
  await panel.click('#modelActions [type=submit]');
  await until(() => panel("document.querySelector('#settingsStatus').textContent.startsWith('最大输出范围')"), '无效配置显示可读上限');
  await panel(`fields.maxOutputTokens.value='384k';
    fields.maxOutputTokens.dispatchEvent(new Event('input',{bubbles:true}))`);
  assert.match(await panel("document.querySelector('#budget').textContent"), /655,?360/);
  await panel.click('#probeConnection');
  await until(() => panel("document.querySelector('#settingsStatus').textContent.includes('连接成功')"), '大上下文连接探测');
  await panel.click('#probeSearch');
  await until(() => panel("document.querySelector('#settingsStatus').textContent.includes('接受搜索工具')"), '搜索探测');
  assert.equal(bodies.at(-1).tools[0].type, 'web_search');
  await panel.click('#modelActions [type=submit]');
  await until(() => panel("document.querySelector('#settingsStatus').textContent.includes('已保存')"), '保存默认模型');
  assert.equal(await panel("fields.contextTokens.value"), '1M');
  assert.equal(await panel("fields.maxOutputTokens.value"), '384K');
  await panel.capture('模型能力.png');
  await panel.click('#closeSettings');
  const savedModel = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).provider;
  assert.equal(savedModel.contextTokens, 1048576);
  assert.equal(savedModel.maxOutputTokens, 393216);
  assert.equal(savedModel.reasoningEffort, 'high');
  assert.ok(savedModel.webSearch && savedModel.supportsImages);
  await panel.click('[data-tool=settings]');
  const settings = await view('settings', '云朵');
  await until(() => settings("document.getElementById('userName')?.value === '旧昵称'"), '保留角色称呼');
  assert.equal(await settings("document.querySelectorAll('#useShared,#enabled,#apiKey,#model,#reasoningEffort,#test,#contextTokens,#maxOutputTokens').length"), 0);
  await settings("document.getElementById('userName').value='小顾'; document.getElementById('userName').dispatchEvent(new Event('input',{bubbles:true}))");
  await settings.click('#save');
  await until(() => settings("document.querySelector('#status').textContent.includes('已保存')"), '保存角色称呼');
  const role = await settings("window.petApp.saveRoleSettings({enabled:false,model:'ignored',maxOutputTokens:64})");
  assert.equal(role.userName, '小顾');
  assert.equal(role.model, undefined);
  const disk = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8'));
  assert.equal(disk.legacyModels.yunduo.model, 'legacy');
  assert.equal(disk.pets.yunduo.model.maxOutputTokens, undefined);
  await settings.capture('角色设置.png');
  requests.length = 0;
  bodies.length = 0;

  const attachment = join(testRoot, 'attachment.txt');
  await writeFile(attachment, '来自用户明确选取的附件', 'utf8');
  await panel.click('[data-tool=chat]');
  const chat = await view('chat', '云朵');
  await until(() => chat("Boolean(document.getElementById('messages'))"), '独立单聊页');
  assert.equal(await chat("document.getElementById('pathEntry').hidden"), true);
  await chat("document.getElementById('togglePath').click()");
  assert.equal(await chat("getComputedStyle(document.getElementById('filePath')).backgroundColor"), 'rgb(23, 27, 34)');
  await chat.capture('单聊与文件路径.png');
  await chat(`document.getElementById('filePath').value=${JSON.stringify(attachment)}; document.getElementById('readFile').click()`);
  await until(() => chat("document.querySelector('#attachments button')?.textContent.includes('attachment.txt')"), '路径折叠后保留附件');
  assert.equal(await chat("document.getElementById('pathEntry').hidden"), true);
  await chat("document.getElementById('input').value='请生成测试文档'; document.getElementById('send').click()");
  await until(() => chat("Boolean(document.querySelector('#messages .tool'))"), '办公结果渲染');
  const saved = await chat("window.petApp.getChatHistory().then(history=>history.at(-1).toolResults[0])");
  assert.equal(saved.ok, true);
  assert.equal(await readFile(saved.path, 'utf8'), '大湾鸡桌宠写入通过');
  assert.match(requests[0].history, /来自用户明确选取的附件/);
  assert.ok(requests[0].activities.some(item => item.name === '跳跳公主' && ['run','tiptoe','sidestep'].includes(item.action)));
  assert.equal(await chat("Boolean(document.querySelector('#activities'))"), false);
  assert.equal(bodies[0].max_output_tokens, 393216);
  assert.equal(bodies[0].reasoning.effort, 'high');
  assert.equal(bodies[0].tools[0].type, 'web_search');
  assert.match(bodies[0].instructions, /小顾/);
  await chat("window.petApp.sendChatMessage('夕阳红组合是谁？')");
  assert.match(bodies.at(-1).instructions, /发财和燃仔搭档/);
  await until(() => chat("Boolean(document.querySelector('#messages .assistant .bubble > p > strong'))"), '办公回复 Markdown');
  await until(() => chat("[...document.querySelectorAll('#messages .msg.assistant')].at(-1)?.querySelectorAll('details:not([open]) p > strong').length === 2"), '单聊折叠摘要分段加粗');
  await chat("window.petApp.sendChatMessage('我喜欢热可可')");
  const singleBubble = await view('speech', '云朵');
  await until(() => singleBubble("document.getElementById('speechText')?.textContent === '我记住啦'"), '单聊无动作也显示气泡');
  const chatLength = await chat("window.petApp.getChatHistory().then(rows=>rows.length)");
  await singleBubble.capture('单聊气泡.png');
  await singleBubble("setTimeout(()=>document.getElementById('speech').click(), 30); true");
  await until(async () => !(await targets()).some(t => t.url.includes('speech.html?role=yunduo')), '单聊气泡点击关闭');
  assert.equal(await chat("window.petApp.getChatHistory().then(rows=>rows.length)"), chatLength);
  assert.equal(await settings("window.petApp.getPreferences().then(x=>x[0]?.text)"), '喜欢热可可');

  await panel("window.pets.openTool('tiaotiao','chat')");
  const otherChat = await view('chat', '跳跳公主');
  assert.deepEqual(await otherChat('window.petApp.getChatHistory()'), [], '不同角色的单聊保持独立');
  await panel("window.pets.openTool('tiaotiao','schedule')");
  const schedule = await view('schedule', '跳跳公主');
  const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString();
  await schedule(`window.petApp.createSchedule({title:'每周练舞', scheduledAt:${JSON.stringify(nextWeek)}, repeat:'weekly', leadMinutes:15, action:'spin'})`);
  const savedSchedules = await schedule('window.petApp.listSchedules()');
  assert.ok(savedSchedules.some((item) => item.title === '每周练舞' && item.repeat === 'weekly' && item.action === 'spin'));
  assert.ok((await readdir(join(profile, 'roles', 'tiaotiao'))).includes('schedules.json'));
  await panel("window.pets.openTool('tiaotiao','gallery')");
  const gallery = await view('gallery', '跳跳公主');
  await until(() => gallery("document.querySelectorAll('#gallery button').length === 24"), '动作画廊');

  async function beginPat(pet, times) {
    await watchPaint(pet);
    await pet(`(() => {
      const ctx = document.getElementById('stage').getContext('2d');
      const draw = ctx.drawImage;
      window.columns = [];
      ctx.drawImage = function(...args) {
        queueMicrotask(() => {
          if (this.canvas.dataset.action === 'pat') window.columns.push(args[1] / args[3]);
        });
        return draw.apply(this, args);
      };
      window.restoreDraw = () => { ctx.drawImage = draw; };
    })()`);
    const before = requests.length;
    for (let i = 0; i < times; i++) await pet.click('#stage');
    await until(() => requests.length > before, '摸头触发一次模型请求');
    const input = requests[before];
    assert.equal(input.event, 'pat');
    assert.match(input.gesture, times === 2 ? /摸了两次头/ : /摸了摸你的头/);
    assert.doesNotMatch(JSON.stringify(input), /click|双击|单击|起跳|pats|count/);
    return async () => {
      await until(() => pet("window.paintedFrames.has('pat') && document.querySelector('canvas').dataset.action === 'idle'"), '摸头返回待机');
      const cols = await pet('window.restoreDraw(); window.columns');
      // Each complete cycle traverses the 24-frame strip from left to right.
      const cycles = cols.filter((c,i) => c >= 19 && cols[i-1] < 19).length;
      assert.equal(cycles, times, JSON.stringify(cols));
      assert.equal(requests.slice(before).filter(item => item.event === 'pat').length, 1, JSON.stringify(requests.slice(before)));
      await checkPaint(pet, times === 1 ? '单击摸头' : '双击连续摸头', ['pat']);
    };
  }
  const checkSingle = await beginPat(jump, 1);
  const bubble = await view('speech', '跳跳公主');
  await until(() => bubble(`document.getElementById('speech')?.hidden === false && document.getElementById('speaker')?.textContent === '跳跳公主' && document.getElementById('speechText')?.textContent === ${JSON.stringify(bubbleText)}`), '独立气泡显示角色名及点击回复');
  assert.equal(await bubble("document.getElementById('speechText').textContent"), bubbleText);
  assert.match(requests.at(-1).gesture, /摸了摸你的头/);
  await bubble.capture('跳跳公主气泡.png');
  await checkSingle();
  await bubble("setTimeout(() => document.getElementById('speech').click(), 0); true");
  await until(() => otherChat("window.petApp.getChatHistory().then(rows => rows.some(item=>item.source==='speech'))"), '点击气泡继续跳跳单聊');
  assert.equal(await otherChat("window.petApp.getChatHistory().then(rows => rows.find(item=>item.source==='speech').text)"), bubbleText);
  await otherChat("window.petApp.sendChatMessage('接着聊吧')");
  assert.equal(bodies.at(-1).max_output_tokens, 393216);
  assert.ok(requests.at(-1).history.includes(bubbleText));
  const checkDouble = await beginPat(jump, 2);
  assert.equal(requests.at(-1).previous.text, bubbleText);
  const patBubble = await view('speech', '跳跳公主');
  await until(() => patBubble(`document.getElementById('speechText')?.textContent === ${JSON.stringify(patReply)}`), '摸头气泡接住上次回应');
  await patBubble.capture('双击气泡.png');
  await checkDouble();
  const checkCloud = await beginPat(cloud, 2);
  assert.equal(requests.at(-1).previous, undefined, '不混用另一角色的触碰记录');
  await checkCloud();

  for (const [name, pet] of [['跳跳公主', jump], ['云朵', cloud]]) {
    const beforeDrag = requests.length;
    await gesture(pet, 'pointercancel', -30);
    await delay(330);
    assert.ok(!requests.slice(beforeDrag).some(item => ['pat','drag-end'].includes(item.event)), '取消拖动不触发摸头或拖动请求');
    await gesture(pet, 'pointerup', -42);
    const dragIndex = await until(() => { const i = requests.findIndex((item, index) => index >= beforeDrag && item.event === 'drag-end'); return i >= 0 ? i : null; }, '松手后调用模型');
    const input = requests[dragIndex];
    assert.equal(input.event, 'drag-end');
    assert.deepEqual(Object.keys(input).sort(), ['event', 'gesture', 'userName']);
    assert.ok(bodies[dragIndex].instructions.includes(`你是${name}`));
    assert.ok(!bodies[dragIndex].tools?.length);
    const movedBubble = await view('speech', name);
    await until(() => movedBubble(`document.getElementById('speechText')?.textContent === ${JSON.stringify(dragReply)}`), '被移动的角色显示模型回应');
    await delay(330);
    assert.deepEqual(requests.slice(beforeDrag).map(item => item.event).filter(event => ['pat','drag-end'].includes(event)), ['drag-end'], '一次拖动只调用一次模型，不同时摸头');
  }

  await panel.focus();
  assert.equal(await cloud("Boolean(document.getElementById('peer'))"), false);
  assert.equal(await panel("Boolean(document.getElementById('activities'))"), false);
  assert.equal(await panel("document.querySelectorAll('#messages .message').length"), 0);
  await panel.click('#openGroup');
  assert.equal(await panel("document.querySelectorAll('#groupMembers input:checked').length"), 2);
  await panel.type('#message', '一起说说 GF 组合吧');
  // Keep unrelated ambient animations out of the frame-order assertion.
  for (const id of ['tiaotiao','yunduo']) await panel(`window.pets.modify('${id}',{autonomous:false,randomWalk:false})`);
  await Promise.all([watchPaint(jump), watchPaint(cloud)]);
  await panel.click('#send');
  await until(() => panel("document.querySelectorAll('#messages .message').length === 3"), '群聊收到两条回复');
  assert.equal(await panel("document.querySelectorAll('#messages .pet .text strong').length"), 2);
  assert.equal(await panel("document.querySelectorAll('#messages .pet details:not([open]) p > strong').length"), 4);
  await Promise.all([checkPaint(jump, '普通群聊 跳跳', ['spin']), checkPaint(cloud, '普通群聊 云朵', ['laugh'])]);
  await delay(520);
  await Promise.all([jump.capture('群聊-跳跳半转身.png'), cloud.capture('群聊-云朵笑.png')]);
  for (const name of ['跳跳公主','云朵']) {
    const speech = await view('speech', name);
    await until(() => speech("document.getElementById('speechText')?.textContent === '桌宠收到啦。' && document.querySelector('.speech-open')?.textContent.includes('回群聊')"), name + '群聊气泡');
  }
  const rounds = bodies.filter((body, i) => requests[i].roster);
  assert.equal(rounds.length, 2);
  assert.ok(rounds.every(body => body.instructions.includes('GF 组合指功夫和贵妃')));
  for (const body of rounds) {
    assert.equal(body.model, 'fixture');
    assert.equal(body.reasoning.effort, 'high');
    assert.equal(body.tools[0].type, 'web_search');
    assert.equal(body.max_output_tokens, 393216);
  }
  console.log('CDP 群聊模型参数', rounds.map(body => [body.max_output_tokens, body.reasoning.effort, body.tools?.[0].type]));
  await panel.capture('群聊.png');
  await panel.click('#openConsole');
  assert.equal(await panel("document.querySelector('.pet-card.active').dataset.petId"), 'yunduo');
  assert.ok(requests.some((item) => item.roster?.length === 2 && item.activities.some((event) => event.petId === 'tiaotiao')));
  for (const [id, pet] of [['tiaotiao', jump], ['yunduo', cloud]]) {
    const actions = await pet('window.pets.init().then(state => Object.keys(state.pet.actions))');
    for (const action of actions) {
      const ok = await panel(`window.pets.play(${JSON.stringify(id)}, ${JSON.stringify(action)})`);
      assert.equal(ok, true);
      await until(() => pet(`document.querySelector('canvas').dataset.action === ${JSON.stringify(action)}`), `${id} 渲染 ${action}`);
    }
    console.log('CDP 已验证动作绘制', id, actions.length);
    await panel(`window.pets.play('${id}', 'idle')`);
  }
  for (const [id, name] of [['yunduo', '云朵'], ['tiaotiao', '跳跳公主']]) {
    await panel(`window.pets.openTool('${id}','scale')`);
    const scale = await view('scale', name);
    await until(() => scale("document.readyState === 'complete'"), '缩放面板');
    assert.ok(await scale(`(() => {
      const buttons = [...document.querySelectorAll('[data-scale]')];
      return document.documentElement.dataset.palette === 'desktop' &&
        getComputedStyle(document.documentElement).getPropertyValue('--pet-accent-start').trim() === '#a1c2df' &&
        buttons.length === 5 && buttons.every(button => {
          const rect = button.getBoundingClientRect();
          return rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
        });
    })()`), `${name}使用统一配色，五个缩放预设完整显示`);
    await scale.click('[data-scale="125"]');
    await until(() => panel(`window.pets.init().then(state => state.pets.find(p => p.id === '${id}').scale === 1.25)`), '缩放状态');
    await scale.click('[data-scale="100"]');
    await until(() => panel(`window.pets.init().then(state => state.pets.find(p => p.id === '${id}').scale === 1)`), '恢复原缩放');
    await scale("window.petApp.closeScalePanel()");
  }
  console.log('CDP 已验证成品中双角色缩放布局、统一主题和按钮操作');
  await panel("window.pets.modify('yunduo',{ alwaysOnTop: false, autonomous:false })");
  assert.ok(await panel("window.pets.init().then(state => state.pets.some(p => p.id === 'yunduo' && !p.alwaysOnTop && !p.autonomous))"));
  await panel("window.pets.modify('yunduo',{alwaysOnTop:true,autonomous:true})");
  await panel("window.pets.modify('tiaotiao',{visible:false})");
  assert.equal(await panel("window.pets.walk('tiaotiao')"), false);
  await panel("window.pets.modify('tiaotiao',{visible:true})");
  await panel("window.pets.openTool('yunduo','chat')");
  assert.equal((await targets()).filter(target => target.url.includes('chat.html?role=yunduo')).length, 1);
  await chat.focus();
  await chat.click('#clear');
  await until(() => chat('window.petApp.getChatHistory().then(items => items.length === 0)'), '云朵单独清空单聊');
  assert.ok(await otherChat('window.petApp.getChatHistory().then(items => items.length > 0)'));
  assert.equal(await panel("document.querySelectorAll('#messages .message').length"), 3);
  console.log('CDP 已验证缩放、置顶、自发动作、隐藏、聊天窗口复用与单聊独立清空');
  await panel.focus();
  await panel.click('#openGroup');
  await panel.click('#clear');
  await until(() => panel("!document.querySelector('#messages .message')"), '清空后发起桌宠对聊');
  // Keep unrelated ambient animations out of the frame-order assertion.
  for (const id of ['tiaotiao','yunduo']) await panel(`window.pets.modify('${id}',{autonomous:false,randomWalk:false})`);
  await Promise.all([watchPaint(jump), watchPaint(cloud)]);
  await panel.click('#discuss');
  await until(() => panel("document.querySelectorAll('#messages .message.pet').length === 2"), '两位伙伴互相接话');
  await panel.capture('对聊进行中.png');
  await until(() => panel("document.querySelectorAll('#messages .message.pet').length === 4 && !document.querySelector('#discuss').classList.contains('running')"), '对聊两轮自动结束');
  await Promise.all([checkPaint(jump, '桌宠对聊 跳跳', ['think','groove']), checkPaint(cloud, '桌宠对聊 云朵', ['jump','wave'])]);
  await delay(420);
  await Promise.all([jump.capture('对聊-跳跳节拍舞.png'), cloud.capture('对聊-云朵挥手.png')]);
  const peerTurns = requests.filter(r => r.discussion);
  assert.equal(peerTurns.length, 4);
  assert.equal(peerTurns[0].messages.length, 0);
  for (const start of [0,2]) {
    assert.deepEqual(new Set(peerTurns.slice(start,start+2).map(r=>r.speaker)), new Set(['跳跳公主','云朵']));
  }
  assert.ok(peerTurns[2].messages.some(m=>m.text.includes('水波舞')));
  assert.ok(peerTurns.every(r => r.messages.every(m => m.role === 'pet')));
  await panel.capture('桌宠对聊.png');
  const jumpSpeech = await view('speech', '跳跳公主');
  const cloudSpeech = await view('speech', '云朵');
  await until(() => jumpSpeech("document.getElementById('speechText')?.textContent.includes('我来数拍')"), '跳跳同步最后一条对聊');
  await until(() => cloudSpeech("document.getElementById('speechText')?.textContent.includes('一起挥手')"), '云朵同步最后一条对聊');
  await jumpSpeech.capture('群聊气泡-跳跳.png');
  await cloudSpeech.capture('群聊气泡-云朵.png');
  await panel.click('#openConsole');
  await cloudSpeech("setTimeout(()=>document.getElementById('speech').click(),30); true");
  await until(() => panel("!document.querySelector('#chatPage').hidden"), '点击气泡回到原群聊');
  assert.equal((await chatState()).messages.length, 4);
  assert.equal(await chat("window.petApp.getChatHistory().then(items=>items.length)"), 0);
  console.log('CDP 单聊无动作气泡、双角色群聊气泡、对聊更新与点击返回均通过');
  await panel.type('#message','聊聊新舞步');
  await panel.click('#discuss');
  await until(() => panel("document.querySelectorAll('#messages .message.pet').length >= 5"), '话题对聊开场');
  assert.equal(requests.filter(r=>r.discussion)[4].messages.at(-1).text, '聊聊新舞步');
  await panel.click('#discuss');
  await delay(1400);
  const stopped = requests.filter(r => r.discussion).length;
  assert.ok(stopped===5 || stopped===6);
  const completed = await panel("document.querySelectorAll('#messages .message.pet').length");
  holdSecondTurn = true;
  await panel.click('#discuss');
  await until(() => panel(`document.querySelectorAll('#messages .message.pet').length === ${completed+1}`), '重新开始对聊');
  await until(() => pendingTurn, '第二位角色正在等待模型');
  await panel.type('#message','我也来');
  await panel.click('#send');
  await until(() => panel(`document.querySelectorAll('#messages .message.pet').length === ${completed+3} && !document.getElementById('send').disabled`), '插话切回普通群聊');
  await until(() => turnCancelled, '插话取消执行中的对聊请求');
  assert.equal(requests.filter(r => r.discussion).length, stopped+2);
  assert.equal(requests.at(-1).messages.findLast(m => m.role === 'user').text, '我也来');
  assert.equal(requests.at(-1).discussion, undefined);
  console.log('CDP 对聊开场、伙伴上下文、轮数、停止与插话均通过');
  await panel.click('#openConsole');
  const sample = join(profile, 'characters', 'sample');
  await mkdir(sample);
  const avatar = await jump("window.pets.init().then(x => x.pet.avatar)");
  await copyFile(fileURLToPath(avatar), join(sample, 'pose.webp'));
  await writeFile(join(sample, 'character.json'), JSON.stringify({ version: 1, name: '测试新角色', persona: '我来试用共享框架。' }));
  await writeFile(join(sample, 'actions.json'), JSON.stringify({ cell: { w: 128, h: 128 }, actions: [
    { id: 'idle', label: '待机', asset: 'pose.webp', frames: 1, duration: 1000 },
    { id: 'wave', label: '挥手', asset: 'pose.webp', frames: 1, duration: 1000 },
  ] }));
  await panel('window.pets.reloadCharacters()');
  const addition = await view('pet', '测试新角色');
  await until(() => addition("document.querySelector('canvas')?.dataset.action === 'idle'"), '从三份数据加载新角色');
  await panel("window.pets.openTool('sample','chat')");
  const sampleChat = await view('chat', '测试新角色');
  assert.equal((await sampleChat('window.petApp.getAiSettings()')).characterName, '测试新角色');
  const beforeDisable = requests.length;
  await panel("window.pets.init().then(s => window.pets.provider({...s.provider, enabled:false}))");
  for (const target of [chat, otherChat, sampleChat]) {
    assert.equal((await target('window.petApp.getAiSettings()')).supportsImages, false);
    await target("window.petApp.sendChatMessage('离线测试')");
  }
  await panel("window.pets.send('离线群聊',['tiaotiao','yunduo','sample'])");
  assert.equal(requests.length, beforeDisable, '全局关闭后所有形象均停止模型调用');
  assert.deepEqual(settings.exceptions, [], '角色设置未捕获的运行时异常');
  assert.deepEqual(panel.exceptions, [], '控制台未捕获的运行时异常');
  console.log('OK: packaged assets, shared tool windows, attachment, office file, role isolation, memory, schedule, gallery, proactive signal, group AI, new data-only character');
} finally {
  for (const socket of sockets) socket.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  model.closeAllConnections();
  await new Promise((resolveClose) => model.close(resolveClose));
  await rm(testRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
