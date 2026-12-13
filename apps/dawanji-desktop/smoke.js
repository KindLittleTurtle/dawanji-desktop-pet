const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');

async function until(check, description) {
  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    if (await check()) { console.log('OK', description); return; }
    await pause(75);
  }
  throw new Error(`等待超时 ${description}`);
}

async function verify(control, pets, charactersDirectory, group, trayIcon, tray, startWalk, chatPause, proactive) {
  assert.equal(process.versions.electron, require('./package.json').build.electronVersion);
  console.log('Electron runtime', process.versions.electron);
  const panel = (source) => control.webContents.executeJavaScript(source);
  const cloud = pets.get('yunduo');
  const jump = pets.get('tiaotiao');
  await until(() => panel("document.querySelectorAll('.pet-card').length === 2"), '角色列表');
  assert.ok(control.getSize()[0] <= 520 && control.getSize()[1] <= 580);
  assert.ok(!trayIcon.isEmpty());
  const bitmap = trayIcon.toBitmap();
  const alpha = bitmap.filter((value, index) => index % 4 === 3);
  // PNG encoders and WebP decoders can vary slightly across builders.
  const pixels = file => require('electron').nativeImage.createFromPath(path.join(__dirname, file)).toBitmap();
  const header = pixels('tray.png');
  const original = pixels('../../pets/tiaotiao/build/tray.png');
  assert.equal(header.length, original.length);
  const error = header.reduce((sum, value, i) => sum + Math.abs(value - original[i]), 0);
  assert.ok(error / header.length < 2, '托盘和标题栏使用跳跳全身图');
  const { width, height } = trayIcon.getSize();
  assert.ok(alpha.includes(0) && alpha.filter(value => value > 200).length > alpha.length / 6);
  for (const y of [0.15, 0.45, 0.7, 0.85]) {
    const offset = Math.floor(height * y) * width;
    assert.ok(alpha.subarray(offset, offset + width).some(a => a > 128), '缩放后头饰、脸、裙摆和脚仍可见');
  }
  assert.equal(tray.isDestroyed(), false);
  assert.ok(await panel("!document.querySelector('#consolePage').hidden && document.querySelector('#chatPage').hidden"));
  assert.ok(await panel("document.querySelector('#roleCommands').getBoundingClientRect().bottom <= innerHeight"));
  for (const pet of [cloud, jump]) {
    await until(() => pet.window.webContents.executeJavaScript("document.getElementById('stage').dataset.action === 'idle'"), pet.info.name);
  }
  if (process.argv.includes('--timed-walk')) {
    const start = Date.now();
    const pending = new Map([cloud, jump].map(pet => [pet, pet.window.getPosition()]));
    for (const pet of pending.keys()) await panel(`window.pets.modify('${pet.info.id}', { autonomous: false })`);
    while (pending.size && Date.now() - start < 550000) {
      await pause(500);
      for (const [pet, [x, y]] of pending) {
        const [nextX, nextY] = pet.window.getPosition();
        if (pet.walk || (x === nextX && y === nextY)) continue;
        const elapsed = Math.round((Date.now() - start) / 1000);
        const distance = Math.hypot(nextX - x, nextY - y);
        assert.ok(distance >= 39 && distance <= 201 && elapsed >= 238);
        assert.ok(group.activities.some(item => item.petId === pet.info.id));
        console.log(pet.info.name, { elapsed, x, y, nextX, nextY, distance });
        pending.delete(pet);
      }
    }
    assert.equal(pending.size, 0, '两只桌宠分别自动移动');
    return;
  }
  // Exercise the real renderer/preload drag IPC against a native window, rather
  // than only checking the clamping helper. Small moves expose DPI round-trip drift.
  const { screen } = require('electron');
  const canvasMatchesViewport = `(() => {
    const canvas = document.getElementById('stage');
    const dpr = Math.min(devicePixelRatio || 1, 2);
    return canvas.width === Math.round(canvas.clientWidth * dpr) &&
      canvas.height === Math.round(canvas.clientHeight * dpr);
  })()`;
  for (const pet of [cloud, jump]) {
    const win = pet.window;
    const [x, y] = win.getPosition();
    const work = screen.getDisplayMatching(win.getBounds()).workArea;
    const dx = x > work.x + work.width / 3 ? -1.37 : 1.37;
    const dy = y > work.y + work.height / 3 ? -0.83 : 0.83;
    const [width, height] = [pet.info.width, pet.info.height].map(value => Math.round(value * pet.scale));
    const sizes = new Set();
    await win.webContents.executeJavaScript(`window.pets.drag('begin', ${x}, ${y})`);
    try {
      for (let start = 0; start < 200; start += 20) {
        await win.webContents.executeJavaScript(`for (let i = ${start + 1}; i <= ${start + 20}; i++)
          window.pets.drag('move', ${x} + i * ${dx}, ${y} + i * ${dy});`);
        const goalX = x + (start + 20) * dx;
        await until(() => Math.abs(win.getPosition()[0] - goalX) <= 3, `${pet.info.name}拖动 ${start + 20}/200`);
        const [w, h] = win.getContentSize();
        sizes.add(`${w}x${h}`);
        assert.ok(Math.abs(w - width) <= 3 && Math.abs(h - height) <= 3,
          `${pet.info.name}移动时尺寸漂移：${[...sizes].join(', ')}，配置 ${width}x${height}`);
      }
    } finally {
      await win.webContents.executeJavaScript("window.pets.drag('cancel', 0, 0)");
    }
    await until(() => win.webContents.executeJavaScript(canvasMatchesViewport), '拖动后画布像素匹配窗口和 DPI');
    console.log('OK 连续移动尺寸', pet.info.name, await win.webContents.executeJavaScript('devicePixelRatio'), [...sizes]);
    await panel(`window.pets.modify('${pet.info.id}', {resetPosition: true})`);
  }
  // Open the size tool through the same role selector and button used by users.
  const { BrowserWindow } = require('electron');
  for (const pet of [cloud, jump]) {
    const id = pet.info.id;
    const other = pet === cloud ? jump : cloud;
    const before = pet.scale;
    const otherBefore = other.scale;
    await panel(`window.pets.modify('${id}', { scale: 1.1 })`);
    await panel(`document.querySelector('[data-pet-id=${id}] .role-select').click();
      document.querySelector('#roleCommands [data-tool=scale]').click()`);
    let sizeWindow;
    await until(() => {
      sizeWindow = BrowserWindow.getAllWindows().find(win => {
        const url = win.webContents.getURL();
        return url.includes('/scale.html?') && new URL(url).searchParams.get('role') === id;
      });
      return sizeWindow?.isVisible();
    }, `${pet.info.name}显示大小窗口`);
    const size = (source) => sizeWindow.webContents.executeJavaScript(source);
    await until(() => size("document.getElementById('value')?.textContent === '110%'"), '显示角色当前大小');
    const [width, height] = sizeWindow.getContentSize();
    console.log("缩放窗口内容", pet.info.name, width, height, await size("devicePixelRatio"));
    assert.ok(await size(`document.documentElement.dataset.palette === "desktop" &&
      getComputedStyle(document.documentElement).getPropertyValue("--pet-accent-start").trim() === "#a1c2df"`),
      "选择任一角色都使用统一蓝色主题");
    assert.ok(await size(`(() => {
      const buttons = [...document.querySelectorAll('[data-scale]')];
      return buttons.length === 5 && !document.querySelector('#close') &&
        document.documentElement.scrollHeight <= innerHeight &&
        buttons.every(button => {
          const bounds = button.getBoundingClientRect();
          return bounds.left >= 0 && bounds.right <= innerWidth &&
            bounds.top >= 0 && bounds.bottom <= innerHeight;
        });
    })()`), '五个预设完整显示，且无重复关闭按钮');
    await size(`document.querySelector('[data-scale="125"]').click()`);
    await until(() => pet.scale === 1.25, '预设缩放选中角色');
    await until(() => pet.window.webContents.executeJavaScript(canvasMatchesViewport), '缩放后画布像素匹配窗口和 DPI');
    assert.equal(other.scale, otherBefore);
    assert.equal(await size("document.querySelector('[aria-pressed=true]').dataset.scale"), '125');
    await size(`document.getElementById('slider').value = '140';
      document.getElementById('slider').dispatchEvent(new Event('input'))`);
    await until(() => pet.scale === 1.4, '滑杆调整角色大小');
    await until(() => size("document.getElementById('slider').value === '140' && !document.querySelector('[aria-pressed=true]')"), '滑杆和预设同步');
    await size("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await until(() => !sizeWindow.isVisible(), 'Escape 关闭缩放窗口');
    await panel(`window.pets.modify('${id}', { scale: ${before} })`);
  }
  for (const [kind, selector] of [['chat', '.send'], ['schedule', 'button.primary']]) {
    await panel(`window.pets.openTool('yunduo', '${kind}')`);
    let tool;
    await until(() => {
      tool = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes(`/${kind}.html?role=yunduo`));
      return tool?.isVisible();
    }, `${kind} 窗口`);
    await until(() => tool.webContents.executeJavaScript(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      return button && getComputedStyle(button).backgroundImage.includes('rgb(161, 194, 223)');
    })()`), `${kind} 窗口使用统一蓝色主题`);
    tool.close();
  }
  await panel("window.pets.demo('tiaotiao')");
  await until(() => group.activities.some(({ petId }) => petId === 'tiaotiao'), '跳跳的动作进入内部记录');
  assert.equal(await panel("Boolean(document.getElementById('activities'))"), false);
  assert.equal(await cloud.window.webContents.executeJavaScript("Boolean(document.getElementById('peer'))"), false);
  await until(() => jump.bubble?.isVisible(), '跳跳显示独立气泡');
  const layouts = await jump.bubble.webContents.executeJavaScript(`(() => {
    const body = document.body, text = document.getElementById('speechText');
    const old = text.textContent, below = body.dataset.below, results = [];
    for (const side of ['true', 'false']) {
      body.dataset.below = side;
      for (const count of [4, 26, 55, 150]) {
        text.textContent = '跳'.repeat(count);
        const box = document.getElementById('speech').getBoundingClientRect();
        results.push({ top: box.top, bottom: innerHeight - box.bottom,
          lines: Math.round(text.getBoundingClientRect().height / parseFloat(getComputedStyle(text).lineHeight)) });
      }
    }
    text.textContent = old;
    body.dataset.below = below;
    return results;
  })()`);
  assert.deepEqual(layouts.map(row => row.lines), [1, 2, 3, 3, 1, 2, 3, 3]);
  assert.ok(layouts.every(row => row.top >= 10 && row.bottom >= 10), JSON.stringify(layouts));
  console.log('OK 气泡上下边缘留白', layouts);
  await jump.bubble.webContents.executeJavaScript("setTimeout(() => document.getElementById('speech').click(), 30); true").catch((error) => {
    if (!/destroyed|closed|frame was disposed/i.test(error.message) || jump.bubble) throw error;
  });
  await until(() => jump.services.history().some(({ source }) => source === 'speech'), '点击气泡继续单聊');
  assert.equal(jump.services.history().filter(({ source }) => source === 'speech').length, 1);
  assert.equal(await panel("document.querySelectorAll('#messages .message').length"), 0);
  await panel("document.getElementById('openGroup').click(); document.querySelector('#groupMembers input').click(); document.getElementById('message').value = '草稿'");
  control.close();
  tray.emit('click');
  await until(() => panel("!document.getElementById('consolePage').hidden"), '托盘重开控制台');
  await panel("document.getElementById('openGroup').click()");
  assert.equal(await panel("document.getElementById('message').value"), '草稿');
  assert.equal(await panel("document.querySelectorAll('#groupMembers input:checked').length"), 1);
  await panel("document.querySelector('#groupMembers input').click()");
  await panel("document.getElementById('message').value = '你们都在吗？'; document.getElementById('composer').requestSubmit()");
  await until(() => panel("document.querySelectorAll('#messages .message').length === 3"), '两只桌宠完成群聊回复');
  assert.equal(await panel("document.querySelector('#messages').textContent.includes('刚刚')"), false);
  assert.equal(group.activities.length, 1, '聊天动作不应成为主动动作');
  await until(() => jump.window.webContents.executeJavaScript("document.getElementById('stage').dataset.action === 'cheer'"), '群聊动作进入跳跳画布');
  await until(() => cloud.window.webContents.executeJavaScript("document.getElementById('stage').dataset.action === 'wave'"), '群聊动作进入云朵画布');
  await until(() => [jump, cloud].every(p => p.bubble?.isVisible() && p.speech?.source === 'group'), '群聊双方各自显示气泡');
  assert.equal(await proactive(jump), false);
  assert.equal(await startWalk(cloud, false), false);
  await cloud.bubble.webContents.executeJavaScript("setTimeout(() => document.getElementById('speech').click(), 20); true");
  await until(() => !cloud.bubble, '群聊气泡点击关闭');
  assert.equal(cloud.services.history().length, 0);
  assert.equal(group.messages.length, 3);
  const clock = chatPause.clock;
  chatPause.clock = () => Date.now() + 61000;
  assert.equal(await proactive(jump), false, '群聊前台时超过一分钟也不主动发言');
  await panel("document.getElementById('openConsole').click()");
  await until(() => !chatPause.blocked(), '离开群聊且冷却结束后恢复');
  chatPause.clock = clock;
  assert.equal(chatPause.blocked(), true, '离开后仍在冷却期');
  chatPause.until = 0;
  await panel("document.querySelector('[data-pet-id=yunduo] .role-select').click(); document.querySelector('#roleSwitches [name=visible]').click()");
  await until(() => !cloud.window.isVisible(), '单独隐藏云朵');
  assert.equal(jump.window.isVisible(), true);
  await panel("document.querySelector('#roleSwitches [name=visible]').click()");
  await until(() => cloud.window.isVisible(), '重新显示云朵');

  const beforeWalk = cloud.window.getPosition();
  assert.equal(await panel("window.pets.walk('yunduo')"), true);
  await until(() => cloud.window.getPosition().some((coordinate, i) => coordinate !== beforeWalk[i]), '云朵移动第一帧');
  await panel("window.pets.modify('yunduo', { randomWalk: false })");
  const stoppedAt = cloud.window.getPosition();
  await pause(240);
  assert.deepEqual(cloud.window.getPosition(), stoppedAt);
  assert.equal(cloud.walk, null);
  assert.ok(!cloud.bubble, '中途停止不应弹出气泡');
  assert.equal(await panel("window.pets.walk('tiaotiao')"), true);
  await until(() => jump.walk?.token, '移动请求');
  await panel("window.pets.modify('tiaotiao', { visible: false })");
  assert.equal(jump.walk, null);
  assert.equal(await panel("window.pets.walk('tiaotiao')"), false);
  await panel("window.pets.modify('tiaotiao', { visible: true })");
  await panel("window.pets.modify('yunduo', { randomWalk: true, autonomous: false })");
  assert.equal(await startWalk(cloud, false), true);
  await until(() => !cloud.walk && cloud.bubble?.isVisible(), '离线随机移动结束后显示气泡');
  assert.ok(cloud.speech.text && cloud.speech.source === 'roam');
  const originalProvider = jump.services.globalProvider;
  const { modelSettings } = require('./ai-runtime');
  let walkCalls = 0;
  jump.services.settings.roam = true;
  jump.services.globalProvider = () => ({ enabled: true, baseUrl: 'http://localhost', model: 'test', apiKey: 'fixture',
    limits: modelSettings(), fetchImpl: async (_, req) => {
      walkCalls++;
      const body = JSON.parse(req.body);
      assert.match(body.instructions, /跳跳公主/);
      assert.match(body.instructions, /say/);
      return Response.json({ output_text: '{"move":"left","action":"tiptoe","say":"小碎步，Hi 99！"}' });
    } });
  assert.equal(await startWalk(jump, false), true);
  await until(() => !jump.walk && jump.bubble?.isVisible(), '模型随机移动结束后显示气泡');
  assert.equal(walkCalls, 1);
  assert.equal(jump.speech.text, '小碎步，Hi 99！');
  const topic = jump.speech.text;
  await jump.bubble.webContents.executeJavaScript("setTimeout(() => document.getElementById('speech').click(), 30); true").catch(() => {});
  await until(() => jump.services.history().at(-1)?.text === topic, '移动气泡点击续聊');
  jump.services.globalProvider = originalProvider;
  console.log('OK: cancelled, offline and AI random walks, one request, click to continue');

  const sample = path.join(charactersDirectory, 'sample');
  fs.mkdirSync(sample);
  fs.copyFileSync(path.join(__dirname, '../../pets/tiaotiao/ui/assets/avatar.webp'), path.join(sample, 'pose.webp'));
  fs.writeFileSync(path.join(sample, 'character.json'), JSON.stringify({ version: 1, name: '新角色', persona: '我是正在测试的第三只角色。' }));
  fs.writeFileSync(path.join(sample, 'actions.json'), JSON.stringify({ cell: { w: 128, h: 128 }, actions: [
    { id: 'idle', label: '待机', asset: 'pose.webp', frames: 1, duration: 1000 },
    { id: 'wave', label: '挥手', asset: 'pose.webp', frames: 1, duration: 1000 },
  ] }));
  await panel("document.getElementById('reloadCharacters').click()");
  await until(() => panel("document.querySelectorAll('.pet-card').length === 3"), '刷新加载数据角色');
  const added = pets.get('sample');
  await until(() => added.window.webContents.executeJavaScript("document.getElementById('stage').dataset.action === 'idle'"), '第三个角色绘制');
  await panel("document.getElementById('openGroup').click()");
  assert.equal(await panel("document.querySelectorAll('#groupMembers input:checked').length"), 3);
  await panel("document.getElementById('message').value = '第三位也一起聊吧'; document.getElementById('composer').requestSubmit()");
  await until(() => panel("document.querySelector('#messages').textContent.includes('新角色在这里')"), '数据角色参加群聊');
  console.log('OK: tray icon, compact console, group draft and members, speech, group actions, role visibility, character reload');
  await until(() => !group.busy, '上一轮群聊结束');
  await verifyStreaming(panel, cloud, group);
}

async function verifyStreaming(panel, cloud, group) {
  const { BrowserWindow } = require('electron');
  const { modelSettings } = require('./ai-runtime');
  const original = cloud.services.globalProvider;
  const requests = [];
  const titles = '**Checking schedules****Considering available times**';
  async function checkMarkdown(view, selector) {
    const result = await view(`(() => {
      const details = document.querySelector('${selector} details');
      const headings = Array.from(details.querySelectorAll('p > strong'));
      const collapsed = !details.open;
      details.open = true;
      const result = [collapsed, ...headings.map(n => n.textContent),
        headings.length === 2 && headings[0].getBoundingClientRect().bottom <= headings[1].getBoundingClientRect().top,
        headings.every(n => Number(getComputedStyle(n).fontWeight) >= 600)];
      details.open = false;
      return result;
    })()`);
    assert.deepEqual(result, [true, 'Checking schedules', 'Considering available times', true, true]);
  }
  let finish;
  cloud.services.globalProvider = () => ({
    enabled: true, baseUrl: 'http://localhost', apiKey: 'fixture', model: 'test',
    limits: modelSettings({ supportsReasoning: true, reasoningEffort: 'high' }),
    fetchImpl: async (_, request) => {
      const body = JSON.parse(request.body);
      assert.equal(body.stream, true);
      requests.push(body);
      if (requests.length === 2) return Response.json({ output_text: '{"text":"**日程**检查完毕"}' });
      return new Response(new ReadableStream({ start(controller) {
        const send = (type, delta) => controller.enqueue(Buffer.from('data: ' + JSON.stringify({ type, delta }) + '\n\n'));
        send('response.reasoning_summary_text.delta', titles);
        send('response.output_text.delta', '{"text":"**正在检查**');
        finish = () => {
          send('response.output_text.delta', requests.length === 1
            ? '日程","tool":{"name":"list_schedules","arguments":{"test":"**参数标记**"}}}'
            : '完毕","action":"wave"}');
          send('response.completed');
          controller.close();
        };
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  try {
    await panel("window.pets.openTool('yunduo','chat')");
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/chat.html?role=yunduo'));
    const chat = code => win.webContents.executeJavaScript(code);
    await chat("document.querySelector('#input').value='查看日程'; document.querySelector('#send').click()");
    await until(() => chat("document.querySelector('.streaming .bubble > .markdown strong')?.textContent === '正在检查'"), '单聊流式正文加粗');
    await checkMarkdown(chat, '.streaming');
    assert.equal(cloud.services.history().length, 0);
    finish();
    await until(() => chat("document.querySelector('.tool details:not([open])')?.textContent.includes('**参数标记**')"), '工具参数默认折叠并保留原始 JSON');
    await checkMarkdown(chat, '.assistant:has(details)');
    assert.equal(await chat("document.querySelector('.assistant .bubble > p > strong')?.textContent"), '日程');
    assert.doesNotMatch(requests[1].input, /参数标记|Checking schedules/);
    assert.equal(cloud.speech.text, '日程检查完毕');
    assert.equal(await chat("document.querySelectorAll('.streaming').length"), 0);
    win.close();
    const count = group.messages.length;
    await panel("window.pets.send('测试流式群聊',['yunduo']); true");
    await until(() => panel("document.querySelector('.streaming .text strong')?.textContent === '正在检查'"), '群聊流式正文加粗');
    await checkMarkdown(panel, '.streaming');
    assert.equal(group.messages.length, count + 1);
    finish();
    await until(() => panel("!document.querySelector('.streaming') && document.querySelector('.message:last-child .text')?.textContent === '正在检查完毕'"), '群聊预览替换为最终回复');
    await checkMarkdown(panel, '.message:last-child');
    assert.equal(await panel("document.querySelector('.message:last-child .text strong')?.textContent"), '正在检查');
    assert.equal(group.messages.length, count + 2);
    assert.equal(cloud.speech.text, '正在检查完毕');
    await panel("window.pets.discuss('中断测试',['yunduo','tiaotiao'],1); true");
    await until(() => panel("!!document.querySelector('.streaming')"), '桌宠对聊出现流式预览');
    assert.equal(await panel('window.pets.stopDiscussion()'), true);
    finish();
    await until(() => panel("!document.querySelector('.streaming')"), '中止对聊移除临时内容');
    assert.equal(group.messages.at(-1).text, '中断测试');
    assert.equal(group.busy, false);
  } finally { cloud.services.globalProvider = original; }
}

module.exports = { verify };
