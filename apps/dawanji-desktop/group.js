const { setTimeout: pause } = require('node:timers/promises');
const { requestResponse, outputTextFromPayload, decodeReply, modelSettings, roleContext, tokenEstimate, actionReply } = require('./ai-runtime');

function parseReply(text, pet) {
  const parsed = decodeReply(text);
  const action = typeof parsed.action === 'string' && Object.hasOwn(pet.actions, parsed.action) ? parsed.action : null;
  const reply = actionReply({ text: parsed.text, action }, Object.keys(pet.actions));
  if (!reply.text) throw new Error('模型回复不完整，请重试或调高最大输出。');
  return reply;
}

function demoReply(pet, context = {}) {
  const turn = context.discussion;
  if (turn) {
    const lines = [
      turn.next ? `${turn.next}，要不要一起排个小节目？` : '要不要一起排个小节目？',
      '好呀！开场你来数拍子，我转一圈怎么样？',
      '一、二、三……等一下，你转得比我的拍子还快！',
      '嘿嘿，那我这次慢一点，最后一起挥手吧。',
      '挥手的时候再加一个小跳，能跟上吗？',
      '当然啦！小跳之后咱们交换位置。',
      '换好位置一起定格，像拍合照那样！',
      '那我先练练笑容，你可别逗我笑场。',
    ];
    return { text: turn.index === turn.total - 1 ? '说好啦，谢幕的时候我们一起鞠个躬！' : lines[turn.index % lines.length],
      action: pet.demo.action };
  }
  return { text: pet.demo.text, action: pet.demo.action };
}

function touchContext(doubleClick, last, now = Date.now()) {
  const recent = last && now - last.at < 45000;
  return { event: 'pat', gesture: doubleClick ? '你刚刚被用户轻轻摸了两次头' : '用户刚刚轻轻摸了摸你的头',
    previous: recent ? { gesture: last.gesture, text: last.text } : undefined };
}

const { lines } = require('./ai-runtime');
function touchLines(id, doubleClick, feedback = lines[id]) {
  return feedback?.[doubleClick ? 1 : 0] || (doubleClick ? ['眼睛都眯起来啦。', '别停嘛，正舒服呢～'] : ['唔，好舒服～', '再摸摸嘛。']);
}

function touchFallback(id, doubleClick, previous, feedback) {
  const choices = touchLines(id, doubleClick, feedback).filter(text => text !== previous);
  return choices[Math.floor(Math.random() * choices.length)];
}

function dragContext() {
  return { event: 'drag-end', gesture: '用户刚把你挪到桌面上的新位置，你已经落稳了' };
}

function dragLines(id, feedback = lines[id]) {
  return feedback?.[2] || ['这里也挺舒服的。', '好啦，我在这儿待会儿。'];
}

function dragFallback(id, previous, feedback) {
  const choices = dragLines(id, feedback).filter(text => text !== previous);
  return choices[Math.floor(Math.random() * choices.length)];
}

function replyRules(pet, context, purpose) {
  const group = purpose === 'group';
  const discussion = context.discussion;
  const turns = context.messages || [];
  const previous = turns.at(-1);
  const partner = previous?.role === 'pet' && previous.name !== context.speaker;
  const actions = Object.keys(pet.actions).filter(id => {
    if (purpose === 'touch') return ['laugh', 'shy', 'smile', 'happy', 'blush', 'surprised', 'think'].includes(id);
    if (purpose === 'drag') return ['wave', 'laugh', 'smile', 'happy', 'surprised', 'think'].includes(id);
    return true;
  });
  const rules = [
    `你是${pet.name}，自称${pet.selfReference || pet.name}。`,
    discussion ? '现在是伙伴间对聊，直接和群里的伙伴说话，用户在旁听。用一两句自然口语，不加说话人前缀，不把问题抛给用户。'
      : `自然需要称呼用户时用“${context.userName || (pet.id === 'tiaotiao' ? 'ee99' : '你')}”，无需每句称呼。`,
    purpose === 'touch' ? 'gesture 是刚才发生在你身上的事，仅作背景。结合 previous 自然接话，用自己的口吻直接说当下的感受或俏皮回应，20 字以内。不要复述动作、提及操作方式或次数，不要旁白、打招呼或说收到。action 只选后续表情或 null。'
      : purpose === 'drag' ? 'gesture 描述刚发生的事。以自己的口吻说一句落稳后的感受，20 字以内。不复述拖动过程，不提鼠标、坐标、屏幕边缘或电脑操作，不假装看见具体物品。只选表情动作或 null。'
      : purpose === 'chat' ? '你正在和用户一对一单聊。只用自己的口吻直接回答用户，接着这次对话自然交流。不要加说话人前缀，不替用户或其他角色说话，不编造对话之外的共同经历。'
      : group ? '只以你自己的身份加入群聊，不替用户或其他桌宠说话。动作资料只作内部背景，别主动复述记录或提到通知。只有用户直接问到相关动作时才自然作答，不猜测别人的想法。' : '你正在主动发一个简短气泡。写一两句轻柔的话，避免打断用户。',
    discussion ? [
      partner ? '接住最后一位伙伴刚说的具体内容，回应它的问题、接梗或给出不同想法，别重复原话。'
        : previous?.role === 'pet' ? '顺着你刚才的话补充新细节，不要回答自己或重复开场。'
        : '有用户话题就和伙伴聊这个话题，否则结合自己的兴趣主动找伙伴开个话题。',
      discussion.closing || discussion.index === discussion.total - 1 ? '这是你的最后一句，自然收尾，不再提问。'
        : discussion.next ? '可以邀请 discussion.next 接话，别每句都点名。' : '不要指定下一位发言人。',
    ].join('') : group && partner ? '也可以接上一位伙伴的话，再补充自己的看法，不要重复回答。' : '',
    `只输出 {"text":"你的回复","action":"动作 ID 或 null"}。动作 ID 只能选：${actions.join('、') || 'null'}。`,
  ].join('\n');
  return { rules, actions };
}

async function modelReply(pet, context, config, purpose = 'group') {
  const limits = config.limits || modelSettings(config);
  const group = purpose === 'group';
  const discussion = context.discussion;
  const turns = context.messages || [];
  const previous = turns.at(-1);
  const { rules, actions } = replyRules(pet, context, purpose);
  const maxOutputTokens = group ? limits.maxOutputTokens : Math.min(limits.maxOutputTokens, 512);
  const budget = limits.contextTokens - maxOutputTokens - tokenEstimate(rules) - 64;
  const topic = turns.filter(item => discussion || item.role === 'user').slice(-2).map(item => item.text).join('\n');
  const question = discussion ? previous : turns.findLast(item => item.role === 'user');
  const reserve = question ? tokenEstimate(JSON.stringify({ ...context, activities: [], messages: [question] })) : 0;
  const roleBudget = Math.max(0, Math.min(group ? 3600 : 560, Math.floor(budget * 0.45), budget - reserve));
  const role = roleContext(pet.profile || pet, topic, roleBudget, [], !group);
  const instructions = `${rules}\n${role}`;
  const inputBudget = budget - tokenEstimate(role);
  const data = { ...context };
  if (group) {
    data.messages = [];
    data.activities = [...(context.activities || [])];
    const lastUser = discussion ? turns.length - 1 : turns.findLastIndex(item => item.role === 'user');
    if (lastUser >= 0) data.messages.push(turns[lastUser]);
    while (data.activities.length && tokenEstimate(JSON.stringify(data)) > inputBudget) data.activities.shift();
    for (let index = turns.length - 1; index >= 0; index--) {
      if (index === lastUser) continue;
      const entry = turns[index];
      const position = index > lastUser && lastUser >= 0 ? 1 : 0;
      data.messages.splice(position, 0, entry);
      if (tokenEstimate(JSON.stringify(data)) > inputBudget) {
        data.messages.splice(position, 1);
        break;
      }
    }
  }
  const input = JSON.stringify(data);
  if (tokenEstimate(input) > inputBudget) throw new Error('消息超出当前上下文，请提高上下文长度或减小最大输出。');
  const result = await requestResponse({ ...config, instructions, input, purpose, limits, maxOutputTokens,
    timeoutMs: group ? config.timeoutMs : 40000 });
  const reply = parseReply(outputTextFromPayload(result.payload), pet);
  if (group && result.reasoning) reply.reasoning = result.reasoning;
  if (group && result.searches.length) reply.searches = result.searches;
  if (purpose === 'touch') {
    if (['tiaotiao', 'yunduo'].includes(pet.id) && /羽毛|鸡毛|鸡冠|头毛|绒毛|翎毛/.test(reply.text)) {
      return { text: '', action: null };
    }
    // Ignore interaction reports from a model that echoes UI events. The caller has a per-role fallback.
    if (/双击|单击|鼠标|double[- ]?click|摸了(?:我|你的头|我的头)?(?:两|二|2)(?:次|下)/i.test(reply.text)) {
      return { text: '', action: null };
    }
    if (!actions.includes(reply.action)) return { ...reply, action: null };
  }
  if (purpose === 'drag') {
    if (/鼠标|坐标|拖拽|拖动|指针|屏幕边缘|mouse|pointer/i.test(reply.text)) return { text: '', action: null };
    return { ...reply, action: actions.includes(reply.action) ? reply.action : null };
  }
  return reply;
}

class PetGroup {
  constructor(catalog, { reply = demoReply, displayName = pet => pet.name, onChanged = () => {}, clock = Date.now, turnDelay = 1200, random = Math.random } = {}) {
    this.catalog = catalog;
    this.displayName = displayName;
    this.reply = reply;
    this.onChanged = onChanged;
    this.clock = clock;
    this.turnDelay = turnDelay;
    this.random = random;
    this.responding = new Set();
    this.discussion = null;
    this.messages = [];
    this.activities = [];
    this.busy = false;
  }

  snapshot() {
    return { messages: this.messages.slice(), activities: this.activities.slice(), busy: this.busy,
      responding: [...this.responding], discussion: this.discussion?.progress || null };
  }

  publish() {
    this.onChanged(this.snapshot());
  }

  recordAction(petId, action) {
    const pet = this.catalog[petId];
    if (!Object.hasOwn(this.catalog, petId) || !Object.hasOwn(pet.actions, action) || action === 'idle') return null;
    const record = { petId, name: this.displayName(pet), action, label: pet.actions[action].label, at: this.clock() };
    this.activities = [...this.activities, record].slice(-24);
    return record;
  }

  recentActions(id, members = Object.keys(this.catalog)) {
    const now = this.clock();
    return this.activities.filter(item => item.petId !== id && members.includes(item.petId)
      && now - item.at <= 10 * 60_000).slice(-6);
  }

  stopDiscussion() {
    const current = this.discussion;
    if (!current) return false;
    this.discussion = null;
    this.busy = false;
    this.responding.clear();
    current.controller.abort();
    this.publish();
    return true;
  }

  planTurns(ids, rounds) {
    const batches = [];
    for (let round = 0; round < rounds; round++) {
      const order = [...ids];
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      // Only adjacent speakers from this round can start together.
      while (order.length) batches.push(order.splice(0, order.length > 1 && this.random() < 1/3 ? 2 : 1));
    }
    return batches;
  }

  async send(raw, participants, onReply = () => {}, rounds = 0) {
    const text = String(raw || '').trim();
    const ids = [...new Set(Array.isArray(participants) ? participants : [])]
      .filter(id => typeof id === 'string' && Object.hasOwn(this.catalog, id));
    if (![0, 1, 2, 3].includes(rounds)) throw new Error('请选择 1 到 3 轮对聊');
    if (ids.length > 8) throw new Error('每轮最多选择 8 位角色。');
    if (rounds && ids.length < 2) throw new Error('请至少选择两位角色对聊');
    if ((!text && !rounds) || text.length > 2000 || !ids.length) throw new Error('请选至少一只桌宠，输入 1–2000 字');
    if (!rounds && this.discussion) this.stopDiscussion();
    if (this.busy) throw new Error('请等本轮回复结束');
    if (text) this.messages = [...this.messages, { role: 'user', name: '你', text }].slice(-40);
    const batches = this.planTurns(ids, rounds || 1);
    const total = ids.length * (rounds || 1);
    const session = rounds ? { controller: new AbortController(), progress: null } : null;
    const signal = session?.controller.signal;
    this.discussion = session;
    this.busy = true;
    try {
      let index = 0;
      for (const [batchIndex, batch] of batches.entries()) {
        if (session && index > 0 && this.turnDelay) {
          try { await pause(this.turnDelay, undefined, { signal }); }
          catch (error) { if (signal.aborted) break; throw error; }
        }
        if (signal?.aborted) break;
        const nameOf = id => this.displayName(this.catalog[id]);
        const next = batches[batchIndex + 1];
        const history = this.messages.filter(message => message.role !== 'error').slice(-12)
          .map(({ name, text, role }) => ({ name, role, text }));
        this.responding = new Set(batch);
        if (session) session.progress = { index, total, name: batch.map(nameOf).join('、') };
        this.publish();
        let failed = false;
        await Promise.all(batch.map(async (id, offset) => {
          const pet = this.catalog[id];
          const name = nameOf(id);
          try {
            const result = await this.reply(pet, {
              roster: ids.map(nameOf), speaker: name, messages: history, activities: this.recentActions(id, ids),
              ...(session ? { discussion: { index: index + offset, total, closing: !next,
                next: batch.length === 1 && next?.length === 1 && next[0] !== id ? nameOf(next[0]) : undefined } } : {}),
            }, signal);
            if (signal?.aborted) return;
            this.messages.push({ role: 'pet', petId: id, name, text: result.text,
              ...(result.reasoning ? { reasoning: result.reasoning } : {}),
              ...(result.searches ? { searches: result.searches } : {}) });
            onReply(id, result.action && Object.hasOwn(pet.actions, result.action) ? result.action : null, result.text);
          } catch (error) {
            if (signal?.aborted) return;
            failed = true;
            this.messages.push({ role: 'error', petId: id, name, text: error.message || '回复失败' });
          }
          this.responding.delete(id);
          if (session && this.responding.size) session.progress = { index: index + 1, total, name: [...this.responding].map(nameOf).join('、') };
          this.messages = this.messages.slice(-40);
          this.publish();
        }));
        if (signal?.aborted || (session && failed)) break;
        index += batch.length;
      }
    } finally {
      // A new user message may already own the chat after a cancellation.
      if (!signal?.aborted) {
        this.responding.clear();
        this.discussion = null;
        this.busy = false;
        this.publish();
      }
    }
    return this.snapshot();
  }

  clear() {
    if (this.busy) throw new Error('请等本轮回复结束');
    this.messages = [];
    this.publish();
    return this.snapshot();
  }
}

module.exports = { PetGroup, modelReply, parseReply, demoReply, touchContext, touchFallback, dragContext, dragFallback,
  touchLines, dragLines, replyRules };
