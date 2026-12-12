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
  await panel("window.pets.demo('tiaotiao')");
  await until(() => group.activities.some(({ petId }) => petId === 'tiaotiao'), '跳跳的动作进入内部记录');
  assert.equal(await panel("Boolean(document.getElementById('activities'))"), false);
  assert.equal(await cloud.window.webContents.executeJavaScript("Boolean(document.getElementById('peer'))"), false);
  await until(() => jump.bubble?.isVisible(), '跳跳显示独立气泡');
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
}

module.exports = { verify };
