const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { createChatInteraction, modelSettings, requestResponse } = require('./ai-runtime');
const { modelReply } = require('./group');
const { previewText } = require('../../pets/yunduo/src/ai-stream');

const pet = { id: 'demo', name: '测试', actions: { wave: { label: '挥手' } } };
const config = {
  baseUrl: 'https://example.test/v1', apiKey: 'fixture-key', model: 'test',
  limits: modelSettings({ apiStyle: 'responses', supportsReasoning: true, reasoningEffort: 'high', webSearch: true }),
  profile: pet, context: { role: pet }, allowedActions: ['wave'], history: [{ role: 'user', text: '测试' }],
};
const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' };
const frame = value => 'data: ' + JSON.stringify(value) + '\r\n\r\n';
const delta = text => frame({ type: 'response.output_text.delta', delta: text });
const completed = frame({ type: 'response.completed', response: { status: 'completed' } });

test('reasoning keeps titles on separate lines without breaking deltas inside a word', async () => {
  const part = (item_id, summary_index, delta) => frame({
    type: 'response.reasoning_summary_text.delta', item_id, summary_index, delta,
  });
  const stream = part('first', 0, '**标题') + part('first', 0, '一**') +
    part('first', 1, '**标题二**') + part('next', 0, '第三段') + delta('{"text":"收到"}') + completed;
  const result = await createChatInteraction({ ...config, fetchImpl: async () => new Response(stream, { headers }) });
  assert.equal(result.reasoning, '**标题一**\n**标题二**\n第三段');
});

test('reasoning and search events keep a long chat alive without entering text or tool arguments', async () => {
  const output = { text: '好呀', action: 'wave', tool: { name: 'create_note', arguments: { content: '桌宠' } } };
  const chunks = [
    frame({ type: 'response.created', response: { id: 'r1' } }),
    frame({ type: 'response.reasoning_summary_text.delta', delta: '内部推理' }),
    frame({ type: 'response.web_search_call.searching' }),
    delta(JSON.stringify(output).slice(0, 10)),
    delta(JSON.stringify(output).slice(10)) + completed,
  ];
  const result = await createChatInteraction({ ...config, timeoutMs: 250, fetchImpl: async (_, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.stream, true);
    assert.equal(body.reasoning.effort, 'high');
    assert.equal(body.tools[0].type, 'web_search');
    return new Response(new ReadableStream({
      async pull(controller) {
        await delay(75);
        assert.equal(init.signal.aborted, false);
        controller.enqueue(Buffer.from(chunks.shift()));
        if (!chunks.length) controller.close();
      },
    }), { headers });
  } });
  assert.equal(result.requestId, 'r1');
  assert.equal(result.text, output.text);
  assert.equal(result.action, 'wave');
  assert.deepEqual(result.tool, output.tool);
});

test('group chat decodes fragmented UTF-8 and CRLF and keeps API reasoning separate from dialogue', async () => {
  const chunk = part => frame({ choices: [{ index: 0, delta: part }] });
  const bytes = Buffer.from(': ping\r\n\r\n' + chunk({ reasoning_content: '秘密' }) +
    chunk({ content: '{"text":"云' }) + chunk({ content: '朵","action":"wave"}' }) + 'data: [DONE]\r\n\r\n');
  const result = await modelReply(pet, { messages: [] }, {
    ...config, limits: modelSettings({ apiStyle: 'chat' }), fetchImpl: async (url, init) => {
      assert.match(url, /chat\/completions$/);
      assert.equal(JSON.parse(init.body).stream, true);
      return new Response(new ReadableStream({ start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      } }), { headers });
    },
  });
  assert.deepEqual(result, { text: '云朵', action: 'wave', reasoning: '秘密' });
});

test('previews extract only the dialogue, even when JSON escapes are split mid-token', () => {
  assert.equal(previewText('{"text":"第一行\\n\\"好\\"\\u4F'), '第一行\n"好"');
  assert.equal(previewText('{"text":"你好\\'), '你好');
  assert.equal(previewText('{"text":"完成","tool":{"arguments":{"text":"内部"}}}'), '完成');
  assert.equal(previewText('{"tool":{"arguments":{"text":"内部"}}}'), '');
  assert.equal(previewText('{"action":"wave","text":"挥手'), '挥手');
});

test('a provider rejecting optional summaries still receives streaming, reasoning and search', async () => {
  const requests = [];
  const result = await createChatInteraction({ ...config, fetchImpl: async (_, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return body.reasoning.summary ? Response.json({ error: { param: 'reasoning.summary' } }, { status: 422 })
      : new Response(delta('{"text":"收到"}') + completed, { headers });
  } });
  assert.equal(result.text, '收到');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].reasoning, { effort: 'high' });
  assert.equal(requests[1].stream, true);
  assert.equal(requests[1].tools[0].type, 'web_search');
});

test('Responses takes the final message once and ignores non-message output', async () => {
  const response = { id: 'r2', output: [{ type: 'reasoning' },
    { type: 'message', content: [{ type: 'output_text', text: '{"text":"你好"}' }] }] };
  const result = await createChatInteraction({ ...config, fetchImpl: async () =>
    new Response(delta('{"text":"你好"}') + frame({ type: 'response.completed', response }), { headers }) });
  assert.equal(result.text, '你好');
  assert.equal(result.requestId, 'r2');
});

test('web search details expose parameters only, without repeating final events or sources', async () => {
  const item = { type: 'web_search_call', action: { type: 'search', query: '天气', sources: ['raw result'] } };
  for (const output of [[], [item]]) {
    const result = await modelReply(pet, {}, { ...config, fetchImpl: async () =>
      new Response(frame({ type: 'response.output_item.done', item }) + delta('{"text":"晴天"}') +
        frame({ type: 'response.completed', response: { output } }), { headers }) });
    assert.equal(result.text, '晴天');
    assert.deepEqual(JSON.parse(JSON.stringify(result.searches)), [{ type: 'search', query: '天气' }]);
  }
});

test('a failed or truncated stream never returns a tool or replays the request', async () => {
  for (const [ending, message] of [
    ['', /中断/],
    ['data: invalid\n\n', /格式错误/],
    [frame({ type: 'response.failed', response: { error: { message: 'failed fixture-key' } } }), /failed \[已隐藏\]/],
    [frame({ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }), /最大输出/],
  ]) {
    let calls = 0;
    await assert.rejects(createChatInteraction({ ...config, fetchImpl: async () => {
      calls++;
      return new Response(delta('{"text":"完成","tool":{"name":"create_note","arguments":{}}}') + ending, { headers });
    } }), message);
    assert.equal(calls, 1);
  }
});

test('explicit stream rejection falls back to ordinary JSON without losing reasoning or search', async () => {
  const requests = [];
  const result = await createChatInteraction({ ...config, fetchImpl: async (_, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return body.stream ? Response.json({ error: { message: 'stream is unsupported' } }, { status: 400 })
      : Response.json({ output_text: '{"text":"好"}' });
  } });
  assert.equal(result.text, '好');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], { ...requests[1], stream: true });
});

test('body timeouts and manual cancellation are distinct from empty output', async () => {
  const fetchImpl = async (_, { signal }) => ({
    ok: true, json: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  });
  await assert.rejects(createChatInteraction({ ...config, timeoutMs: 30, fetchImpl }), /请求超时.*等待完整回复/);
  const controller = new AbortController();
  const request = modelReply(pet, {}, { ...config, fetchImpl, cancelSignal: controller.signal });
  await delay(5);
  controller.abort();
  await assert.rejects(request, /已取消/);
});

test('non-chat requests keep their non-streaming protocol', async () => {
  for (const purpose of ['probe', 'search-probe', 'touch', 'drag', 'proactive']) {
    await requestResponse({ ...config, purpose, fetchImpl: async (_, init) => {
      assert.equal(JSON.parse(init.body).stream, undefined);
      return Response.json({ output_text: 'ok' });
    } });
  }
});
