// Minimal, safe Markdown renderer for AI replies. Everything is built with
// DOM text nodes so model output can never inject HTML into the window.
(function () {
  const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\([^)\s]+\))/g;
  const SAFE_URL = /^https?:\/\//i;

  function appendInline(parent, text) {
    const pattern = new RegExp(INLINE.source, 'g');
    let last = 0;
    let match;
    while ((match = pattern.exec(text))) {
      if (match.index > last) parent.appendChild(document.createTextNode(text.slice(last, match.index)));
      const token = match[0];
      if (match[1]) {
        const code = document.createElement('code');
        code.textContent = token.slice(1, -1);
        parent.appendChild(code);
      } else if (match[2]) {
        const strong = document.createElement('strong');
        appendInline(strong, token.slice(2, -2));
        parent.appendChild(strong);
      } else if (match[3]) {
        const em = document.createElement('em');
        appendInline(em, token.slice(1, -1));
        parent.appendChild(em);
      } else {
        const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
        if (link && SAFE_URL.test(link[2])) {
          const anchor = document.createElement('a');
          anchor.textContent = link[1];
          anchor.href = link[2];
          anchor.target = '_blank';
          anchor.rel = 'noreferrer noopener';
          parent.appendChild(anchor);
        } else {
          parent.appendChild(document.createTextNode(token));
        }
      }
      last = pattern.lastIndex;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  const rendered = new WeakMap();
  function render(element, source, reasoning = false) {
    if (rendered.has(element) && rendered.get(element) === source) return;
    rendered.set(element, source);
    element.classList.add('markdown');
    element.textContent = '';
    const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    let list = null;
    let fence = null;
    const closeFence = () => {
      if (fence) {
        fence.code.textContent = fence.lines.join('\n');
        element.appendChild(fence.pre);
        fence = null;
      }
    };
    for (const line of lines) {
      const marks = /^\s*```([\w#+.-]*)\s*$/.exec(line);
      if (fence) {
        if (marks) closeFence();
        else fence.lines.push(line);
        continue;
      }
      if (marks) {
        list = null;
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        if (marks[1]) code.dataset.lang = marks[1];
        pre.appendChild(code);
        fence = { pre, code, lines: [] };
        continue;
      }
      if (!line.trim()) {
        list = null;
        continue;
      }
      const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
      const ordered = /^\s*\d+[.)、]\s*(.*)$/.exec(line);
      if (bullet || ordered) {
        const tag = ordered ? 'OL' : 'UL';
        if (!list || list.tagName !== tag) {
          list = document.createElement(tag);
          element.appendChild(list);
        }
        const item = document.createElement('li');
        appendInline(item, (bullet || ordered)[1]);
        list.appendChild(item);
        continue;
      }
      list = null;
      const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
      if (heading) {
        const title = document.createElement('div');
        title.className = 'md-heading';
        appendInline(title, heading[1]);
        element.appendChild(title);
        continue;
      }
      // Some gateways concatenate multiple bold-only summary titles without
      // separators. Keep literal stars in code and ordinary dialogue intact.
      const paragraphs = reasoning && /^\s*(?:\*\*[^*]+\*\*){2,}\s*$/.test(line)
        ? line.match(/\*\*[^*]+\*\*/g) : [line];
      for (const part of paragraphs) {
        const paragraph = document.createElement('p');
        appendInline(paragraph, part);
        element.appendChild(paragraph);
      }
    }
    closeFence();
  }

  window.renderMarkdown = render;
  window.renderReasoning = (element, source) => render(element, source, true);

  // Measure before a preview changes height or two speakers swap completion order.
  window.updateChatList = (list, update) => {
    const top = list.scrollTop;
    const follow = list.scrollHeight - list.clientHeight - top <= 8;
    const edge = list.getBoundingClientRect().top;
    const anchor = !follow && [...list.children].find(row => row.getBoundingClientRect().bottom > edge);
    const offset = anchor && anchor.getBoundingClientRect().top - edge;
    update();
    if (follow) list.scrollTop = list.scrollHeight;
    else if (anchor && anchor.parentNode === list) {
      list.scrollTop += anchor.getBoundingClientRect().top - list.getBoundingClientRect().top - offset;
    } else list.scrollTop = top;
  };

  // Keep existing nodes (including open details) when history is published again.
  window.syncChatRows = (list, rows) => {
    const keep = new Set(rows);
    for (const child of [...list.children]) if (!keep.has(child)) child.remove();
    rows.forEach((row, index) => {
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
    });
  };
})();
