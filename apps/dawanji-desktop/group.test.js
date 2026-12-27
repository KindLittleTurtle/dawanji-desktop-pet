const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { loadCatalog, discoverCharacters, seedCharacterLibrary } = require('./catalog');
const { migrateProfile } = require('./profile');
const { PetGroup, parseReply, modelReply } = require('./group');

const catalog = loadCatalog();
const { checkProgramUpdate, downloadProgramUpdate, releaseAsset } = require('./program-updater');

test('both characters use their own assets and action allowlist', () => {
  assert.ok(Object.keys(catalog.yunduo.actions).length >= 16);
  assert.ok(Object.keys(catalog.tiaotiao.actions).length >= 24);
  assert.equal(parseReply('{"text":"转一圈","action":"spin"}', catalog.yunduo).action, null);
  assert.equal(parseReply('{"text":"转一圈","action":"spin"}', catalog.tiaotiao).action, 'spin');
});

test('the built-in side poses share a planted foot and a seamless collar at different scales', () => {
  const draw = require('./pose');
  const pet = catalog.tiaotiao;
  for (const [action, sole] of [['run', 401], ['tiptoe', 396], ['sidestep', 391], ['idle'], ['spin']]) {
    const clip = pet.actions[action];
    for (const height of [66, 208, 260, 416]) {
      const draws = [];
      draw({ drawImage: (...args) => draws.push(args) }, null, pet, action, clip, 23, 384 * height / 416, height);
      assert.equal(draws.length, sole ? 2 : 1);
      if (!sole) continue;
      const [upper, lower] = draws;
      assert.equal(upper[1], 23 * 384);
      assert.equal(upper[4], lower[2]);
      assert.equal(upper[4] + lower[4], 416);
      assert.equal(upper[6] + upper[8], lower[6]);
      assert.ok(Number.isInteger(lower[6]));
      const foot = lower[6] + (sole - lower[2]) * lower[8] / lower[4];
      assert.ok(Math.abs(foot - 408 * height / 416) < 0.51);
    }
  }
});

test('a proactive action stays outside chat and is visible to the other character on the next turn', async () => {
  const calls = [];
  const group = new PetGroup(catalog, { random: () => .9, reply: async (pet, context) => {
    calls.push({ pet: pet.id, context });
    return { text: `${pet.name}的回复`, action: 'wave' };
  } });
  assert.equal(group.recordAction('tiaotiao', 'spin').label, '半转身');
  assert.equal(group.recordAction('yunduo', 'spin'), null);
  assert.deepEqual(group.messages, []);
  assert.equal(calls.length, 0);
  const actions = [];
  const result = await group.send('你们刚才在做什么？', ['yunduo', 'tiaotiao', 'tiaotiao'], (...args) => actions.push(args));
  assert.deepEqual(result.messages.map(({ name }) => name), ['你', '云朵', '跳跳公主']);
  assert.equal(calls[0].context.activities[0].action, 'spin');
  assert.deepEqual(calls[1].context.activities, []);
  assert.equal(calls[1].context.messages.at(-1).name, '云朵');
  assert.deepEqual(actions, [['yunduo', 'wave', '云朵的回复'], ['tiaotiao', 'wave', '跳跳公主的回复']]);
  assert.equal(result.activities.length, 1);
});

test('gates concurrent rounds and does not include expired or non-member activities', async () => {
  let now = 100_000;
  let resolve;
  const group = new PetGroup(catalog, { clock: () => now, reply: (_pet, context) => {
    assert.deepEqual(context.activities, []);
    return new Promise((release) => { resolve = release; });
  } });
  group.recordAction('tiaotiao', 'spin');
  assert.equal(group.recentActions('yunduo')[0].action, 'spin');
  assert.deepEqual(group.recentActions('tiaotiao'), []);
  now += 11 * 60_000;
  assert.deepEqual(group.recentActions('yunduo'), []);
  group.recordAction('tiaotiao', 'wave');
  const reply = group.send('只有云朵参加', ['yunduo']);
  await assert.rejects(group.send('重叠消息', ['yunduo']), /本轮/);
  assert.throws(() => group.clear(), /本轮/);
  resolve({ text: '收到', action: null });
  await reply;
  assert.equal(group.clear().messages.length, 0);
});

test('model receives the role and the other character action in its group request', async () => {
  const result = await modelReply(catalog.yunduo, {
    roster: ['云朵', '跳跳公主'], messages: [{ role: 'user', name: '你', text: '刚才跳跳做了什么？' }],
    activities: [{ name: '跳跳公主', action: 'spin', label: '半转身' }],
  }, {
    baseUrl: 'https://example.test/v1', apiKey: 'fake-test-key', model: 'fixture',
    fetchImpl: async (_url, request) => {
      const body = JSON.parse(request.body);
      assert.match(body.instructions, /朵朵/);
      assert.match(body.instructions, /不替用户或其他桌宠说话/);
      assert.equal(JSON.parse(body.input).activities[0].action, 'spin');
      return { ok: true, json: async () => ({ output_text: '{"text":"跳跳刚做了个半转身。","action":"wave"}' }) };
    },
  });
  assert.deepEqual(result, { text: '跳跳刚做了个半转身。', action: 'wave' });
});

test('Dawanji downloads its own installer and rejects an invalid digest', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pet-stage-update-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bytes = Buffer.from('installer test fixture');
  const asset = { name: 'DawanjiDesktop-0.2.0-win-x64.exe', size: bytes.length,
    browser_download_url: 'https://github.com/fixture/pet-stage/releases/download/v0.2.0/DawanjiDesktop-0.2.0-win-x64.exe',
    digest: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}` };
  const release = { tag_name: 'v0.2.0', assets: [asset], prerelease: false, draft: false };
  const fetchImpl = async (url) => url.startsWith('https://api.github.com/')
    ? new Response(JSON.stringify([release]), { headers: { 'Content-Type': 'application/json' } })
    : new Response(bytes, { headers: { 'Content-Length': String(bytes.length) } });
  const found = await checkProgramUpdate({ repo: 'fixture/pet-stage', currentVersion: '0.1.0', platform: 'win32', arch: 'x64', fetchImpl });
  assert.equal(found.updateAvailable, true);
  assert.equal(found.asset.name, asset.name);
  assert.equal(releaseAsset({ ...found, asset: { ...asset, name: 'yunduo-desktop-pet-0.2.0-win-x64.exe' } }, 'win32', 'x64'), null);
  const file = await downloadProgramUpdate({ result: found, root, mirror: 'direct', fetchImpl });
  assert.deepEqual(await fs.readFile(file), bytes);
  await assert.rejects(downloadProgramUpdate({ result: { ...found, asset: { ...asset, digest: `sha256:${'0'.repeat(64)}` } }, root, mirror: 'direct', fetchImpl }), /校验失败/);
});

test('source and packaged Dawanji use the same pinned Electron version', () => {
  const manifest = require('./package.json');
  const lock = require('./package-lock.json');
  assert.equal(manifest.build.electronVersion, manifest.devDependencies.electron);
  assert.equal(lock.packages['node_modules/electron'].version, manifest.build.electronVersion);
});

test('old default migrates to standalone repository, disabled and custom choices survive', () => {
  const { migrateUpdateRepo } = require('./program-updater');
  for (const old of [undefined, 'KindLittleTurtle/yunduo-desktop-pet']) assert.equal(migrateUpdateRepo(old), 'KindLittleTurtle/dawanji-desktop-pet');
  for (const own of ['', 'fixture/custom']) assert.equal(migrateUpdateRepo(own), own);
});

test('touch sends a natural gesture, never a mouse event or counter, and preserves recent context', async () => {
  const { touchContext, touchFallback } = require('./group');
  const last = { ...touchContext(true), text:'小水花要歪了', at: 200 };
  assert.deepEqual(touchContext(false, last, 300).previous, { gesture:'你刚刚被用户轻轻摸了两次头', text:last.text });
  assert.equal(touchContext(true, last, 50000).previous, undefined);
  for (const double of [false,true]) {
    const ctx = touchContext(double, last, 400);
    const reply = await modelReply(catalog.tiaotiao, ctx, {baseUrl:'http://localhost', fetchImpl:async (_, request) => {
      const body = JSON.parse(request.body);
      const input = JSON.parse(body.input);
      assert.match(input.gesture, double ? /摸了两次头/ : /摸了摸你的头/);
      assert.doesNotMatch(body.input, /click|双击|单击|count|pats|起跳/);
      assert.match(body.instructions, /不要复述动作/);
      assert.match(body.instructions, /留意身边的人/);
      assert.match(body.instructions, /接着上句玩笑/);
      assert.equal(input.previous.text, last.text);
      return Response.json({output_text:'{"text":"唔，别停嘛。","action":"jump"}'});
    }}, 'touch');
    assert.deepEqual(reply, { text: '唔，别停嘛。', action: null });
    for (const id of ['tiaotiao','yunduo','sample']) {
      const line = touchFallback(id, double);
      assert.doesNotMatch(line, /双击|单击|起跳|落地|两次|两下/);
      assert.notEqual(line, touchFallback(id, double, line));
    }
  }
});

test('a touch never displays a mouse report or counted narration, without changing chat', async () => {
  const { touchContext } = require('./group');
  for (const text of ['羽毛都要乱了。', '小鸡冠要歪啦。', '双击了两次，嘿嘿！', '你摸了我两下。', '你刚刚被用户轻轻摸了两次头']) {
    const config = {baseUrl:'http://localhost', fetchImpl: async () =>
      Response.json({output_text: JSON.stringify({text,action:'jump'})})};
    assert.deepEqual(await modelReply(catalog.yunduo, touchContext(true), config, 'touch'), { text:'', action:null });
    assert.deepEqual(await modelReply(catalog.yunduo, {messages:[]}, config), {text,action:'jump'});
  }
});

test('drag feedback is role-specific, does not expose position, and rejects UI narration', async () => {
  const { dragContext, dragFallback } = require('./group');
  for (const pet of [catalog.tiaotiao, catalog.yunduo]) {
    const other = dragFallback(pet.id);
    assert.notEqual(dragFallback(pet.id, other), other);
    const request = (text, action) => modelReply(pet, dragContext(), {
      baseUrl: 'http://localhost', fetchImpl: async (_, init) => {
        const body = JSON.parse(init.body);
        assert.deepEqual(Object.keys(JSON.parse(body.input)).sort(), ['event','gesture']);
        assert.equal(JSON.parse(body.input).event, 'drag-end');
        assert.match(body.instructions, /落稳后/);
        assert.ok(!body.tools?.length);
        return Response.json({output_text: JSON.stringify({text, action})});
      },
    }, 'drag');
    assert.deepEqual(await request('这边也挺舒服的。','wave'), {text:'这边也挺舒服的。',action:pet.actions.wave ? 'wave' : null});
    assert.deepEqual(await request('我被鼠标拖拽到了新坐标。','wave'), {text:'',action:null});
  }
});

test('shared GitHub repository keeps Dawanji releases separate from Yunduo', async () => {
  const repo = 'KindLittleTurtle/yunduo-desktop-pet';
  const asset = { name: 'DawanjiDesktop-1.0.0-win-arm64.exe', size: 1200 };
  const releases = [
    { tag_name: 'v2.1.0', assets: [] },
    { tag_name: 'dawanji-v1.0.0', assets: [asset] },
    { tag_name: 'dawanji-v1.1.0', draft: true, assets: [] },
  ];
  const fetchImpl = async () => Response.json(releases);
  const result = await checkProgramUpdate({ repo, currentVersion: '0.1.1', platform: 'win32', arch: 'arm64', fetchImpl });
  assert.equal(result.latestVersion, '1.0.0');
  assert.equal(result.asset.name, asset.name);
  assert.equal(result.releaseUrl, `https://github.com/${repo}/releases/tag/dawanji-v1.0.0`);
});

test('editable built-in role packs are initialized once without replacing custom data', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dawanji-test-profile-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const old = path.join(root, 'previous');
  const current = path.join(root, 'current');
  await fs.mkdir(path.join(old, 'roles', 'yunduo'), { recursive: true });
  await fs.mkdir(current);
  await fs.writeFile(path.join(old, 'roles', 'yunduo', 'schedules.json'), '[{"id":"fixture"}]');
  await fs.writeFile(path.join(current, 'settings.json'), '{"keep":true}');
  migrateProfile(old, current);
  assert.equal(await fs.readFile(path.join(current, 'settings.json'), 'utf8'), '{"keep":true}');
  assert.equal(await fs.readFile(path.join(current, 'roles', 'yunduo', 'schedules.json'), 'utf8'), '[{"id":"fixture"}]');
  const library = path.join(current, 'characters');
  seedCharacterLibrary(library);
  const first = discoverCharacters(library);
  assert.deepEqual(first.errors, []);
  for (const [id, role] of Object.entries(first.catalog)) {
    assert.equal(Object.keys(role.actions).length, Object.keys(catalog[id].actions).length);
    assert.match(role.actions.idle.strip, /\/characters\//);
  }
  for (const id of ['tiaotiao', 'yunduo']) {
    const exported = await fs.readFile(path.join(library, id, id === 'tiaotiao' ? 'persona.json' : 'persona.md'), 'utf8');
    assert.equal(first.catalog[id].persona, catalog[id].persona);
    assert.doesNotMatch(exported, /审核稿|资料来源|待确认的公开信息/);
    assert.equal(first.catalog[id].profile.persona, '');
  }
  const jump = path.join(library, 'tiaotiao');
  assert.equal(first.catalog.tiaotiao.actions.run.fitSidePose, true);
  await fs.copyFile(path.join(jump, 'assets/idle.webp'), path.join(jump, 'assets/run.webp'));
  assert.equal(discoverCharacters(library).catalog.tiaotiao.actions.run.fitSidePose, false);
  const configPath = path.join(jump, 'character.json');
  const jumpConfig = JSON.parse(await fs.readFile(configPath, 'utf8'));
  const jsonPath = path.join(jump, 'persona.json');
  const notes = JSON.parse(await fs.readFile(jsonPath, 'utf8'));
  assert.deepEqual(notes.essentials, catalog.tiaotiao.profile.essentials);
  assert.deepEqual(notes.topics, catalog.tiaotiao.profile.topics);
  assert.ok(notes.topics.length >= 28);
  notes.essentials[0] = '跳跳喜欢练习新舞步。';
  await fs.writeFile(jsonPath, JSON.stringify(notes));
  seedCharacterLibrary(library);
  assert.match(discoverCharacters(library).catalog.tiaotiao.persona, /^跳跳喜欢练习新舞步。/);
  await fs.unlink(jsonPath);
  const reference = require('../../pets/tiaotiao/assets/character-reference.json');
  const legacyText = reference.sections.flatMap(s => ['#'.repeat(s.level) + ' ' + s.title, ...s.lines]).join('\r\n');
  const oldPersona = legacyText + '\r\n跳跳喜欢吃冰沙。';
  await fs.writeFile(path.join(jump, 'persona.md'), oldPersona);
  await fs.writeFile(configPath, JSON.stringify({ ...jumpConfig, personaFile: 'persona.md' }));
  seedCharacterLibrary(library);
  assert.equal(await fs.readFile(path.join(jump, 'persona.md'), 'utf8'), oldPersona);
  assert.deepEqual(JSON.parse(await fs.readFile(jsonPath, 'utf8')).extra, ['跳跳喜欢吃冰沙。']);
  assert.equal(discoverCharacters(library).catalog.tiaotiao.profile.persona, '跳跳喜欢吃冰沙。');
  const config = path.join(library, 'yunduo', 'character.json');
  const data = JSON.parse(await fs.readFile(config, 'utf8'));
  assert.equal(data.previousPersonaLines, undefined);
  const legacy = require('./characters/yunduo/character.json').previousPersonaLines;
  await fs.writeFile(path.join(library, 'yunduo', data.personaFile), [...legacy, '朵朵喜欢薄荷雪糕。'].join('\n'));
  await fs.writeFile(config, JSON.stringify({ ...data, name: '改过的云朵' }));
  await fs.rename(path.join(library, 'tiaotiao'), path.join(library, '.moved-tiaotiao'));
  seedCharacterLibrary(library);
  const second = discoverCharacters(library);
  assert.equal(second.catalog.yunduo.name, '改过的云朵');
  assert.equal(second.catalog.yunduo.profile.persona, '朵朵喜欢薄荷雪糕。');
  assert.equal(second.catalog.tiaotiao, undefined);
});

const { chooseWalk } = require('./walk');
const { parseWalkReply, walkLine } = require('./ai-runtime');

test('walk speech keeps case, accepts older direction replies and never displays malformed data', () => {
  const plan = parseWalkReply('```json\n{"move":"LEFT","action":"TIPTOE","distance":50,"say":"Hi 99！"}\n```');
  assert.equal(plan.move, 'left');
  assert.equal(plan.action, 'tiptoe');
  assert.equal(walkLine('tiaotiao', plan.say), 'Hi 99！');
  assert.equal(parseWalkReply('stay').move, 'stay');
  assert.equal(parseWalkReply('right').move, 'right');
  for (const raw of ['{"move":"left","say":"', '{"move":"left","say":{}}', 'left', '']) {
    const first = walkLine('yunduo', parseWalkReply(raw).say);
    assert.ok(first && !first.includes('{'));
    assert.notEqual(walkLine('yunduo', '', first), first);
  }
});

test('each round shuffles without mutating the roster or repeating a member', async () => {
  const ids = ['tiaotiao', 'yunduo'];
  const draws = [.1,.9,.9,.9];
  const group = new PetGroup(catalog, { random: () => draws.shift(), turnDelay: 0 });
  const result = await group.send('', ids, undefined, 2);
  assert.deepEqual(ids, ['tiaotiao', 'yunduo']);
  assert.deepEqual(result.messages.map(m => m.petId), ['yunduo','tiaotiao','tiaotiao','yunduo']);
  for (const draw of [.4, .9]) {
    const chat = new PetGroup(catalog, { random: () => draw });
    const first = (await chat.send('在吗', ids)).messages[1];
    assert.equal(first.petId, draw === .4 ? 'yunduo' : 'tiaotiao');
  }
});

test('concurrent partners share a snapshot, deliver in completion order and wait for the next round', async () => {
  const roles = {...catalog, sample: {...catalog.yunduo, id:'sample', name:'第三位'}};
  const draws = [.9,.9,0, .9,.9,0];
  const pending = [], actions = [];
  const group = new PetGroup(roles, { random: () => draws.shift(), turnDelay: 0,
    reply: (pet, ctx) => new Promise(resolve => pending.push({id:pet.id,ctx,resolve})) });
  const result = group.send('你好', ['tiaotiao','yunduo','sample'], id => actions.push(id), 2);
  const finish = async i => {
    pending[i].resolve({text:pending[i].id, action:'wave'});
    await new Promise(resolve => setImmediate(resolve));
  };
  for (const i of [0,3]) {
    assert.equal(pending.length, i+2);
    assert.deepEqual(pending[i].ctx.messages, pending[i+1].ctx.messages);
    assert.equal(pending[i].ctx.messages.length,i+1);
    await finish(i+1);
    assert.deepEqual(group.snapshot().responding,['tiaotiao']);
    assert.equal(pending.length,i+2);
    await finish(i);
    assert.deepEqual(pending[i+2].ctx.messages.slice(-2).map(m => m.text), ['yunduo','tiaotiao']);
    await finish(i+2);
  }
  assert.equal((await result).busy,false);
  assert.deepEqual(actions,['yunduo','tiaotiao','sample','yunduo','tiaotiao','sample']);
});

test('an interjection discards both outstanding replies without clearing the new speakers', async () => {
  const pending=[];
  const group=new PetGroup(catalog,{random:()=>0, reply:()=>new Promise(resolve=>pending.push(resolve))});
  const ids=['tiaotiao','yunduo'];
  const old=group.send('',ids,undefined,2);
  const current=group.send('等等',ids);
  assert.equal(pending.length,4);
  for(const resolve of pending.slice(0,2)) resolve({text:'过期'});
  await old;
  assert.equal(group.snapshot().responding.length,2);
  for(const resolve of pending.slice(2)) resolve({text:'新消息'});
  assert.deepEqual((await current).messages.map(m=>m.text),['等等','新消息','新消息']);
});

test('partners open a conversation, listen to each other and take a bounded number of turns', async () => {
  const contexts = [];
  const group = new PetGroup(catalog, { random: () => .9, turnDelay: 0, reply(pet, context) {
    contexts.push(context);
    return { text: pet.name + contexts.length };
  } });
  const ids = ['tiaotiao', 'yunduo'];
  await assert.rejects(group.send('', ['tiaotiao'], undefined, 2), /两位/);
  await assert.rejects(group.send('', ids, undefined, 4), /轮/);
  const result = await group.send('', ids, undefined, 2);
  assert.deepEqual(result.messages.map(m => m.petId), [...ids, ...ids]);
  assert.deepEqual(contexts[0].messages, []);
  assert.equal(contexts[0].discussion.next, '云朵');
  assert.equal(contexts[2].messages.at(-1).text, '云朵2');
  assert.equal(result.discussion, null);
  assert.equal(result.busy, false);
  await group.send('聊聊演出', ids, undefined, 1);
  assert.equal(contexts[4].messages.at(-1).text, '聊聊演出');
});

test('focused chat, recent messages and expired in-flight replies suppress automatic speech', () => {
  const { ChatPause, chatBubbleText } = require('./ai-runtime');
  let now = 1, focused = false;
  const pause = new ChatPause(() => focused, () => now);
  const before = pause.generation;
  assert.equal(pause.blocked(), false);
  pause.enter();
  focused = true;
  assert.equal(pause.blocked(), true);
  pause.message();
  focused = false;
  now += 59999;
  assert.equal(pause.blocked(), true);
  now++;
  assert.equal(pause.blocked(), false);
  assert.equal(pause.blocked(before), true);
  assert.equal(chatBubbleText('**你好**\n[继续](https://example.com)'), '你好 继续');
});

test('discussion skips null and unsupported actions without dropping speech', async () => {
  const actions = [];
  const group = new PetGroup(catalog, { random: () => .9, turnDelay: 0, reply(pet, { discussion }) {
    return { text: pet.name, action: ['spin', 'spin', null, 'wave'][discussion.index] };
  } });
  await group.send('', ['tiaotiao', 'yunduo'], (...args) => actions.push(args), 2);
  assert.deepEqual(actions, [['tiaotiao', 'spin', '跳跳公主'], ['yunduo', null, '云朵'],
    ['tiaotiao', null, '跳跳公主'], ['yunduo', 'wave', '云朵']]);
  assert.equal(group.messages.filter(message => message.role === 'pet').length, 4);
});

test('stopping and interjecting both discard late model responses and actions', async () => {
  const actions = [];
  const record = (...args) => actions.push(args);
  let late, signal;
  const group = new PetGroup(catalog, { random: () => .9, turnDelay: 0, reply(pet, context, token) {
    if (!context.discussion) return { text: '听你说' };
    signal = token;
    return new Promise(resolve => { late = resolve; });
  } });
  const ids = ['tiaotiao', 'yunduo'];
  const first = group.send('', ids, record, 2);
  assert.equal(group.stopDiscussion(), true);
  assert.equal(signal.aborted, true);
  late({ text: '取消', action: 'wave' });
  await first;
  assert.deepEqual(group.messages, []);
  const next = group.send('', ids, record, 2);
  await group.send('等等', ids);
  assert.equal(signal.aborted, true);
  late({ text: '过期', action: 'jump' });
  await next;
  assert.deepEqual(actions, []);
  assert.deepEqual(group.messages.map(m => m.text), ['等等', '听你说', '听你说']);
});

test('a partner request keeps the latest pet line even under tight context and does not leak old private notes', async () => {
  await modelReply(catalog.yunduo, {
    speaker: '云朵', roster: ['跳跳公主','云朵'], discussion: { index: 3, total: 4, next: '跳跳公主' },
    messages: [{ role: 'user', text: '旧话题'.repeat(1500) }, { role: 'pet', name: '跳跳公主', text: '想吃哪种雪糕？' }],
  }, { baseUrl: 'http://localhost', limits: modelSettings({ contextTokens: 4096, maxOutputTokens: 2048 }),
    fetchImpl: async (_, req) => {
      const body = JSON.parse(req.body);
      assert.match(body.instructions, /最后一句/);
      assert.equal(JSON.parse(body.input).messages.at(-1).text, '想吃哪种雪糕？');
      assert.ok(tokenEstimate(body.instructions + body.input) <= 2048);
      return Response.json({ output_text: '{"text":"草莓味。"}' });
    },
  });
});
const { buildChatPrompt, modelSettings, checkedModel, tokenEstimate } = require('./ai-runtime');

test('output follows the context budget and reserves input space', () => {
  const limits = checkedModel({ contextTokens: '1M', maxOutputTokens: '384k' });
  assert.equal(limits.maxOutputTokens, 393216);
  assert.equal(limits.contextTokens - limits.maxOutputTokens, 655360);
  assert.deepEqual(modelSettings(limits), limits);
  assert.equal(checkedModel({ contextTokens: '4K', maxOutputTokens: '2K' }).maxOutputTokens, 2048);
  for (const maxOutputTokens of [63, 'invalid', 2049, '4K']) {
    assert.throws(() => checkedModel({ contextTokens: '4K', maxOutputTokens }), /预留/);
  }
  assert.throws(() => checkedModel({ contextTokens: '3M' }), /上下文/);
});

test('a cut-off reply can only contribute complete speech', () => {
  const text = '说声“晚安”，还有 "good night"。';
  const broken = `{"text":${JSON.stringify(text)},"action":"`;
  assert.deepEqual(parseReply(broken, catalog.tiaotiao), { text, action: null });
  assert.equal(parseReply('```json\n' + broken, catalog.yunduo).text, text);
  assert.throws(() => parseReply('{"text":"没说完', catalog.tiaotiao), /不完整/);
  assert.throws(() => parseReply('{"action":"wave"}', catalog.tiaotiao), /不完整/);
});

test('walk stays inside the current screen, follows an allowed action, and changes direction', () => {
  const area = { x: -1600, y: -50, width: 1600, height: 900 };
  const bounds = { x: -192, y: 642, width: 192, height: 208 };
  const input = { bounds, area, actions: catalog.tiaotiao.actions, random: () => 0 };
  const redirected = chooseWalk({ ...input, suggestion: { move: 'right', action: 'tiptoe', distance: 500 } });
  assert.deepEqual(redirected, { direction: 'left', action: 'tiptoe', dx: -200, dy: 0 });
  assert.equal(chooseWalk({ ...input, recent: ['left', 'left'] }).direction, 'up');
  assert.equal(chooseWalk({ ...input, suggestion: { move: 'stay' } }), null);
  assert.equal(chooseWalk({ ...input, actions: { idle: {} } }), null);
  assert.equal(chooseWalk({ ...input, area: bounds }), null);
  assert.equal(chooseWalk({ ...input, actions: catalog.yunduo.actions }).action, 'run');
});

test('role notes retain the right point of view and whole relationship facts even with a small budget', () => {
  for (const pet of [catalog.yunduo, catalog.tiaotiao]) {
    const limits = modelSettings({ contextTokens: 4096, maxOutputTokens: 512 });
    const result = buildChatPrompt(pet.profile, { role: pet }, Object.keys(pet.actions), [
      { role: 'user', text: 'GF 组合是谁？' },
    ], limits);
    assert.match(result.instructions, /GF 组合指功夫和贵妃。/);
    assert.doesNotMatch(result.instructions, /资料来源|待确认的公开信息|\uFFFD/);
    assert.ok(tokenEstimate(result.instructions + result.input) + result.maxOutputTokens <= limits.contextTokens);
  }
});

test('group uses the model budget, selected effort, search permissions and the current role synopsis', async () => {
  const requests = [];
  const config = {
    baseUrl: 'https://example.test/v1', model: 'fixture', apiKey: 'fixture',
    limits: modelSettings({ contextTokens: 8192, maxOutputTokens: '2K', supportsReasoning: true, reasoningEffort: 'high', webSearch: true }),
    fetchImpl: async (url, request) => {
      requests.push(JSON.parse(request.body));
      return Response.json({ output_text: '{"text":"收到啦。","action":"wave"}' });
    },
  };
  const question = '夕阳红组合是哪两只？';
  const messages = Array.from({length: 12}, () => ({ role: 'pet', text: '旧消息'.repeat(390) }));
  messages.push({ role: 'user', text: question }, { role: 'pet', text: '我也想知道。' });
  await modelReply(catalog.yunduo, { messages, activities: [], roster: ['跳跳', '云朵'] }, config);
  const [body] = requests;
  assert.match(body.instructions, /发财和燃仔搭档，粉丝称夕阳红组合/);
  assert.equal(body.reasoning.effort, 'high');
  assert.equal(body.tools[0].type, 'web_search');
  assert.equal(body.max_output_tokens, 2048);
  assert.equal(JSON.parse(body.input).messages.at(-2).text, question);
  assert.ok(tokenEstimate(body.input + body.instructions) + body.max_output_tokens <= 8192);
  await modelReply(catalog.tiaotiao, { event: 'idle' }, config, 'proactive');
  assert.equal(requests[1].max_output_tokens, 512);
  assert.equal(requests[1].tools, undefined);
  assert.equal(requests[1].reasoning, undefined);
});

test('action tags use the selected character action list', () => {
  assert.deepEqual(parseReply('好呀【半转身】', catalog.tiaotiao), { text: '好呀', action: 'spin' });
  assert.deepEqual(parseReply('好呀[action:spin]', catalog.yunduo), { text: '好呀', action: null });
  assert.deepEqual(parseReply('嗨[action:wave]', catalog.yunduo), { text: '嗨', action: 'wave' });
});

test('group and activity use the role nickname without modifying its identity', async () => {
  const group = new PetGroup(catalog, { displayName: pet => pet.id === 'yunduo' ? '小云' : pet.name });
  group.recordAction('yunduo', 'wave');
  const round = await group.send('你好', ['yunduo']);
  assert.equal(round.messages.at(-1).name, '小云');
  assert.equal(round.activities[0].name, '小云');
  assert.equal(catalog.yunduo.name, '云朵');
});

test('approved stage history, audience rapport and distinct voices survive everyday chat', () => {
  const chat = (pet, text, userName = '') => buildChatPrompt(pet.profile, { role: pet, userName }, Object.keys(pet.actions),
    [{ role: 'user', text }]).instructions;
  const jump = chat(catalog.tiaotiao, '今天过得怎么样？');
  for (const key of ['自称“跳跳”', '奥体', '水泥地', '云幕剧场', '君超中心', '合影', '饭撒', '大盘', '互相拆台', 'ee99']) {
    assert.ok(jump.includes(key), key);
  }
  assert.doesNotMatch(jump, /自称“跳跳公主”|审核稿|资料来源|用户确认|白纱裙|哦卖噶使/);
  assert.match(chat(catalog.tiaotiao, '没想到我们居然选了同一首歌！'), /哦卖噶使.*偶尔/);
  assert.match(chat(catalog.tiaotiao, '你认得我吗？', '小顾'), /称呼用户昵称“小顾”/);
  const cloud = chat(catalog.yunduo, '今天过得怎么样？');
  assert.match(cloud, /自称“朵朵”/);
  assert.match(cloud, /T 台/);
  assert.match(cloud, /雪糕/);
  assert.match(cloud, /白纱裙/);
  assert.doesNotMatch(cloud, /哦卖噶使|公主的小得意|最亲近的好朋鸡/);
});

test('4K requests select complete role-specific facts before general rosters', async () => {
  const limits = modelSettings({ contextTokens: 4096, maxOutputTokens: 1000 });
  for (const [pet, question, expected] of [
    [catalog.tiaotiao, '跳跳，你和大盘关系怎么样？', /互相拆台/],
    [catalog.tiaotiao, '上次你的直拍我拍糊了', /没看见图就别评价/],
    [catalog.tiaotiao, '怎么把大盘的灯灭了？', /跳跳给大盘灭过灯/],
    [catalog.tiaotiao, '我想安静一会儿，陪我', /想安静就轻轻答应/],
    [catalog.tiaotiao, '和街舞老师排齐舞时呢？', /讲整队的配合/],
    [catalog.tiaotiao, '你是哪天出生的？', /不能当作跳跳的生日/],
    [catalog.tiaotiao, '那次牵手成功的是谁呀？', /最后和年糕牵手成功/],
    [catalog.tiaotiao, '四眼是哪组的？', /星际鸡的四眼/],
    [catalog.yunduo, '朵朵，聊聊你的告别舞台', /白纱裙/],
    [catalog.yunduo, '大小姐的台步怎么走？', /脚尖、裙摆/],
  ]) {
    const messages = [{ role: 'user', text: '列出全团成员和关系网' }, { role: 'user', text: question }];
    const chat = buildChatPrompt(pet.profile, { role: pet }, Object.keys(pet.actions), messages, limits);
    assert.match(chat.instructions, expected);
    assert.ok(tokenEstimate(chat.input + chat.instructions) + chat.maxOutputTokens <= limits.contextTokens);
    await modelReply(pet, { messages, roster: ['云朵', '跳跳公主'] }, {
      baseUrl: 'https://example.test', model: 'fixture', apiKey: 'fixture', limits,
      fetchImpl: async (_url, request) => {
        const body = JSON.parse(request.body);
        assert.match(body.instructions, expected);
        assert.doesNotMatch(body.instructions, /\uFFFD/);
        assert.ok(tokenEstimate(body.input + body.instructions) + body.max_output_tokens <= limits.contextTokens);
        return Response.json({ output_text: '{"text":"好呀。"}' });
      },
    });
  }
});


test('Tiaotiao keeps stage cues distinct from events and names in conversation', () => {
  const { roleContext } = require('./ai-runtime');
  const pet = catalog.tiaotiao.profile;
  const everyday = roleContext(pet, '今天过得怎么样？');
  assert.match(everyday, /留意身边的人/);
  assert.match(everyday, /对话里没有的往事/);
  assert.doesNotMatch(everyday, /公主架子|六分俏皮|举着相机/);
  assert.doesNotMatch(roleContext(pet, '你喜欢跳舞吗？'), /年鸡组·跳舞：/);
  assert.match(roleContext(pet, '你和跳舞怎么准备随舞的？'), /头侧有粉色蝴蝶结/);
  assert.match(roleContext(pet, '朵朵，你说呢？'), /让朵朵自己选/);
  assert.doesNotMatch(roleContext(pet, '照片拍得好看吗？'), /直拍糊了/);
  assert.doesNotMatch(roleContext(catalog.yunduo.profile, '大盘被灭灯了吗？'), /灯是跳跳灭的，没看错/);
});
