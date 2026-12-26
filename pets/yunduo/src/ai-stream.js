// Treat an SSE event as a unit. Network chunks can split UTF-8 characters,
// lines and even the blank line between events.
async function* events(body, onActivity) {
  let tail = '';
  let name = '';
  let data = [];
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    onActivity();
    const lines = (tail + chunk).split(/\r?\n/);
    tail = lines.pop();
    for (const line of lines) {
      if (!line) {
        if (data.length) yield { name, value: data.join('\n') };
        name = '';
        data = [];
      } else if (line.startsWith('event:')) name = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
  }
  if (tail.startsWith('data:')) data.push(tail.slice(5).trimStart());
  if (data.length) yield { name, value: data.join('\n') };
}

// Preview only the leading dialogue field from the requested JSON schema.
// A split escape, a tool argument called "text", or a tag must not leak out.
function previewText(raw) {
  const start = raw.slice(0, 32768).replace(/^\s*\x60{3}(?:json)?\s*/i, '');
  const match = start.match(/^\s*\{\s*(?:"action"\s*:\s*(?:"[\w-]*"|null)\s*,\s*)?"text"\s*:\s*"((?:[^"\\]|\\(?:["\\bfnrt/]|u[\da-fA-F]{4}))*)/);
  if (!match) return '';
  try {
    return JSON.parse('"' + match[1] + '"').replace(/[\uD800-\uDBFF]$/, '').replace(/\s*[\[【]action[:：].*$/is, '');
  } catch { return ''; }
}

// Some compatible servers put a tagged block before the assistant's JSON.
// Never interpret tags inside dialogue, or a draft tool call inside a block.
function splitThinking(raw) {
  const start = /^\s*<think>/i.exec(raw);
  if (!start) return { text: raw, reasoning: '' };
  const body = raw.slice(start[0].length);
  const end = body.search(/<\/think>/i);
  if (end < 0) {
    const tail = body.lastIndexOf('<');
    const partial = tail !== -1 && '</think>'.startsWith(body.slice(tail).toLowerCase());
    return { text: '', reasoning: body.slice(0, partial ? tail : undefined).slice(0, 32768) };
  }
  return { text: body.slice(end + 8).trimStart(), reasoning: body.slice(0, Math.min(end, 32768)).trim() };
}

function readable(value) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.map(part => {
    if (typeof part === 'string') return part;
    if (!['text', 'summary_text', 'reasoning_text', 'reasoning.text', 'reasoning.summary', undefined].includes(part?.type)) return '';
    if (typeof part?.text === 'string') return part.text;
    return typeof part?.summary === 'string' ? part.summary : '';
  }).filter(Boolean).join('\n');
}

function chatReasoning(message) {
  return readable(message?.reasoning_content) || readable(message?.reasoning) || readable(message?.reasoning_details);
}

function reasoningFrom(payload) {
  const output = Array.isArray(payload?.output) ? payload.output : [];
  const items = output.filter(item => item?.type === 'reasoning');
  // A terminal summary must not replace already visible reasoning text.
  if (payload?.streamHasReasoningText && typeof payload.streamSummary === 'string' &&
      !items.some(item => readable(item.content))) return payload.streamSummary.slice(0, 32768).trim();
  const value = items
    .map(item => readable(item.content) || readable(item.summary)).filter(Boolean).join('\n')
    || chatReasoning(payload?.choices?.[0]?.message) || payload?.streamSummary || '';
  return typeof value === 'string' ? value.slice(0, 32768).trim() : '';
}

function searchActions(payload) {
  if (!Array.isArray(payload?.output)) return [];
  return payload.output.filter(item => item?.type === 'web_search_call' && item.action)
    .map(({ action }) => {
      const { type, query, queries, url, pattern } = action;
      return { type, query, queries, url, pattern };
    });
}

async function readStream(body, onActivity, onPreview) {
  let id = '';
  let text = '';
  let summary = '';
  const reasoningItems = new Map();
  const reasoningIds = new Map();
  let lastPreview = 0;
  let previousText = '';
  let previousSummary = '';
  let finished = false;
  const searches = [];
  const commentary = new Set();
  function complete(final = {}) {
    const payload = final.output_text || final.output?.some(item => item.type === 'message')
      ? final : { ...final, id: final.id || id, output_text: text };
    const streamHasReasoningText = [...reasoningItems.values()].some(item => item.content.some(Boolean));
    const result = { ...payload, streamSummary: summary, streamHasReasoningText };
    if (searches.length && !searchActions(payload).length) {
      result.output = [...(payload.output || []), ...searches];
    }
    return result;
  }
  for await (const { name, value } of events(body, onActivity)) {
    if (!value) continue;
    if (value.trim() === '[DONE]') return complete();
    let event;
    try { event = JSON.parse(value); }
    catch { throw new Error('API 流式响应格式错误，请检查接口协议。'); }
    const type = event.type || name;
    if (type === 'error' || type === 'response.failed' || event.error) {
      throw new Error(event.response?.error?.message || event.error?.message || event.message || 'API 流式请求失败');
    }
    if (type === 'response.incomplete') {
      throw new Error(event.response?.incomplete_details?.reason === 'max_output_tokens'
        ? '模型达到最大输出限制，请调高最大输出或降低推理等级。' : '模型回复未完成。');
    }
    id ||= event.response?.id || event.id || '';
    if (type === 'response.completed') return complete(event.response);
    if (type === 'response.output_item.added' && event.item?.phase === 'commentary') {
      if (event.item.id != null) commentary.add(event.item.id);
      if (event.output_index != null) commentary.add(event.output_index);
    }
    if (typeof type === 'string' && type.startsWith('response.output_text.') &&
        (event.phase === 'commentary' || commentary.has(event.item_id) || commentary.has(event.output_index))) continue;
    if (type === 'response.output_item.done' && event.item?.type === 'web_search_call') searches.push(event.item);
    // Responses gateways can repeat the same text in delta, text.done and item.done.
    const thought = /^response\.reasoning(_summary)?_text\.(delta|done)$/.exec(type);
    const summaryDone = type === 'response.reasoning_summary_part.done';
    const reasoningItem = event.item?.type === 'reasoning';
    const itemId = event.item_id ?? event.item?.id;
    if ((thought || summaryDone || reasoningItem) && itemId != null && event.output_index != null) {
      reasoningIds.set(itemId, reasoningItems.has(itemId) ? itemId : event.output_index);
    }
    if (thought || summaryDone || (type === 'response.output_item.done' && reasoningItem)) {
      const key = reasoningIds.get(itemId) ?? itemId ?? event.output_index ?? 0;
      const item = reasoningItems.get(key) || { content: [], summary: [] };
      if (thought || summaryDone) {
        const isSummary = summaryDone || thought[1];
        const parts = isSummary ? item.summary : item.content;
        const i = (isSummary ? event.summary_index : event.content_index) ?? 0;
        const full = summaryDone ? event.part?.text : event.text;
        if (Number.isInteger(i) && i >= 0 && i < 1024) {
          if (thought?.[2] === 'delta' && typeof event.delta === 'string')
            parts[i] = ((parts[i] || '') + event.delta).slice(0, 32768);
          else if (typeof full === 'string' && full) parts[i] = full.slice(0, 32768);
        }
      } else {
        const content = readable(event.item.content);
        const brief = readable(event.item.summary);
        if (content) item.content = [content.slice(0, 32768)];
        if (brief) item.summary = [brief.slice(0, 32768)];
      }
      reasoningItems.set(key, item);
      summary = [...reasoningItems.values()].map(p => p.content.filter(Boolean).join('\n') ||
        p.summary.filter(Boolean).join('\n')).filter(Boolean).join('\n').slice(0, 32768);
    }
    if (type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta;
    if (type === 'response.output_text.done' && !text && typeof event.text === 'string') text = event.text;
    const choice = event.choices?.[0];
    if (choice && (choice.index ?? 0) === 0) {
      summary = (summary + chatReasoning(choice.delta)).slice(0, 32768);
      if (typeof choice.delta?.content === 'string') text += choice.delta.content;
      if (choice.finish_reason === 'length') throw new Error('模型达到最大输出限制，请调高最大输出。');
      if (choice.finish_reason === 'content_filter') throw new Error('模型服务过滤了本次回复。');
      if (choice.finish_reason === 'stop') finished = true;
    }
    if (onPreview && (Date.now() - lastPreview >= 60 || (text && !previousText && !/^\s*<think>/i.test(text)))) {
      const split = splitThinking(text);
      const visible = previewText(split.text);
      const reasoning = summary || split.reasoning;
      if (visible !== previousText || reasoning !== previousSummary) {
        onPreview({ text: visible, reasoning });
        previousText = visible;
        previousSummary = reasoning;
        lastPreview = Date.now();
      }
    }
  }
  if (finished) return complete();
  throw new Error('API 流式响应中断，未收到完成标记。');
}

module.exports = { readStream, reasoningFrom, searchActions, previewText, splitThinking };
