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

function reasoningFrom(payload) {
  const summary = Array.isArray(payload?.output) && payload.output
    .filter(item => item?.type === 'reasoning' && Array.isArray(item.summary))
    .flatMap(item => item.summary).map(part => part?.text).filter(Boolean).join('\n');
  const value = summary || payload?.choices?.[0]?.message?.reasoning_content || payload?.streamSummary;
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
  let summaryPart;
  let lastPreview = 0;
  let previousText = '';
  let previousSummary = '';
  let finished = false;
  const searches = [];
  function complete(final = {}) {
    const payload = final.output_text || final.output?.some(item => item.type === 'message')
      ? final : { ...final, id: final.id || id, output_text: text };
    if (searches.length && !searchActions(payload).length) {
      return { ...payload, streamSummary: summary, output: [...(payload.output || []), ...searches] };
    }
    return { ...payload, streamSummary: summary };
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
    if (type === 'response.output_item.done' && event.item?.type === 'web_search_call') searches.push(event.item);
    if (type === 'response.reasoning_summary_text.delta' && typeof event.delta === 'string') {
      const part = JSON.stringify([event.item_id ?? event.output_index, event.summary_index]);
      if (summary && summaryPart !== part) summary += '\n';
      summaryPart = part;
      summary = (summary + event.delta).slice(0, 32768);
    }
    if (type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta;
    if (type === 'response.output_text.done' && !text && typeof event.text === 'string') text = event.text;
    const choice = event.choices?.[0];
    if (choice && (choice.index ?? 0) === 0) {
      if (typeof choice.delta?.reasoning_content === 'string') summary = (summary + choice.delta.reasoning_content).slice(0, 32768);
      if (typeof choice.delta?.content === 'string') text += choice.delta.content;
      if (choice.finish_reason === 'length') throw new Error('模型达到最大输出限制，请调高最大输出。');
      if (choice.finish_reason === 'content_filter') throw new Error('模型服务过滤了本次回复。');
      if (choice.finish_reason === 'stop') finished = true;
    }
    if (onPreview && (Date.now() - lastPreview >= 60 || (text && !previousText))) {
      const visible = previewText(text);
      if (visible !== previousText || summary !== previousSummary) {
        onPreview({ text: visible, reasoning: summary });
        previousText = visible;
        previousSummary = summary;
        lastPreview = Date.now();
      }
    }
  }
  if (finished) return complete();
  throw new Error('API 流式响应中断，未收到完成标记。');
}

module.exports = { readStream, reasoningFrom, searchActions, previewText };
