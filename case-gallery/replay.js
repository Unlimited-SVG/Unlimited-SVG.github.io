// Draw the reference itself at the size of the viewport. Only the current
// geometry needs a temporary outline; settled elements keep their own paints.
const svgNamespace = 'http://www.w3.org/2000/svg';
const paint = 'path,line,circle,ellipse,rect,polyline,polygon,text,use,image';
const resources = 'defs,clipPath,mask,pattern,marker,symbol,filter,linearGradient,radialGradient,text';
const pending = 'data-case-pending';

// Match XML tokens to DOM paint elements, preserving offsets in the actual source.
function drawingSteps(root, source) {
  const nodes = [root, ...root.querySelectorAll('*')], stack = [], steps = [];
  const markup = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:[^<>"']|"[^"]*"|'[^']*')+>/g;
  let next = 0;
  for (const match of source.matchAll(markup)) {
    const token = match[0];
    if (token[1] === '!' || token[1] === '?') continue;
    const end = match.index + token.length;
    if (token.startsWith('</')) {
      stack.pop().sourceEnd = end;
      continue;
    }
    const el = nodes[next++];
    const step = { el, sourceStart: match.index, sourceEnd: end };
    if (el !== root && el.matches(paint) && !el.parentElement.closest(resources)) steps.push(step);
    if (!token.endsWith('/>')) stack.push(step);
  }
  return steps;
}

function formatXml(text) {
  const fragment = document.createDocumentFragment();
  let from = 0;
  for (const match of text.matchAll(/[<>="'/]+/g)) {
    if (match.index > from) fragment.append(text.slice(from, match.index));
    const punctuation = document.createElement('span');
    punctuation.className = 'case-code-punctuation';
    punctuation.textContent = match[0];
    fragment.append(punctuation);
    from = match.index + match[0].length;
  }
  if (from < text.length) fragment.append(text.slice(from));
  return fragment;
}

export class SourceStream {
  constructor(pane, lineLabel) {
    this.pane = pane;
    this.lineLabel = lineLabel;
    this.history = document.createTextNode('');
    this.recent = document.createElement('span');
    this.live = pane.querySelector('.case-writing');
    pane.querySelector('.case-written').append(this.history, this.recent);
    this.reset('');
  }

  reset(source) {
    this.source = source;
    this.rows = [0];
    for (const match of source.matchAll(/\n/g)) this.rows.push(match.index + 1);
    this.history.data = '';
    this.recent.replaceChildren();
    this.live.replaceChildren();
    this.offset = this.start = this.historyEnd = 0;
    this.lineLabel.textContent = '';
    this.pane.scrollTop = 0;
  }

  seek(offset) {
    if (offset === this.offset) return;
    let low = 0, high = this.rows.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (this.rows[mid] <= offset) low = mid;
      else high = mid;
    }
    const start = this.rows[low];
    if (start !== this.start) {
      // Keep a pane's worth of styled rows. Earlier lines remain scrollable as one text node.
      const historyEnd = this.rows[Math.max(0, low - 16)];
      if (historyEnd > this.historyEnd) this.history.appendData(this.source.slice(this.historyEnd, historyEnd));
      else if (historyEnd < this.historyEnd) this.history.data = this.source.slice(0, historyEnd);
      this.recent.replaceChildren(formatXml(this.source.slice(historyEnd, start)));
      this.historyEnd = historyEnd;
    }
    this.live.replaceChildren(formatXml(this.source.slice(start, offset)));
    this.offset = offset;
    this.start = start;
    this.lineLabel.textContent = 'L ' + (low + 1);
    this.pane.scrollTop = this.pane.scrollHeight;
  }
}

export function drawingDocument(frame) {
  return new Promise(resolve => {
    function ready() {
      const doc = frame.contentDocument;
      if (!doc?.getElementById('paper')) return;
      frame.removeEventListener('load', ready);
      resolve(doc);
    }
    frame.addEventListener('load', ready);
    // The parent owns the clock. The isolated artboard only paints local SVG.
    frame.srcdoc = `<!doctype html><html lang="en"><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <style>html,body,body>svg{display:block;margin:0;width:100%;height:100%;overflow:hidden}
      body{background:#fff}[data-case-pending]{visibility:hidden!important}</style>
      </head><body id="paper"></body></html>`;
  });
}

export class StrokeReplay {
  constructor(doc, source) {
    const xml = new DOMParser().parseFromString(source, 'image/svg+xml');
    if (xml.documentElement.localName !== 'svg' || xml.querySelector('parsererror')) {
      throw new Error('Invalid SVG');
    }
    this.root = doc.importNode(xml.documentElement, true);
    doc.body.replaceChildren(this.root);
    this.source = source;
    this.total = 0;
    this.items = drawingSteps(this.root, source);
    for (const item of this.items) {
      const el = item.el;
      item.start = this.total;
      const d = el.getAttribute('d') || el.getAttribute('points') || '';
      this.total += d ? 1 + Math.min(7, Math.sqrt(d.length / 15)) : 1;
      item.end = this.total;
      el.setAttribute(pending, '');
    }
    const defs = doc.createElementNS(svgNamespace, 'defs');
    const clip = doc.createElementNS(svgNamespace, 'clipPath');
    clip.id = 'case-replay-writing-window';
    clip.setAttribute('clipPathUnits', 'objectBoundingBox');
    this.window = doc.createElementNS(svgNamespace, 'rect');
    this.window.setAttribute('height', '1');
    clip.append(this.window);
    defs.append(clip);
    this.root.append(defs);
    this.index = 0;
    this.active = null;
  }

  endActive() {
    if (!this.active) return;
    const { el, overlay, style } = this.active;
    if (style === null) el.removeAttribute('style');
    else el.setAttribute('style', style);
    el.setAttribute(pending, '');
    overlay.remove();
    this.active = null;
  }

  begin(el) {
    const doc = el.ownerDocument;
    const style = el.getAttribute('style');
    const clone = el.cloneNode(true);
    clone.removeAttribute('id');
    clone.removeAttribute(pending);
    if (typeof el.getTotalLength !== 'function') {
      // A referenced symbol or text run retains its own transforms and clip.
      const overlay = doc.createElementNS(svgNamespace, 'g');
      overlay.setAttribute('clip-path', 'url(#case-replay-writing-window)');
      overlay.append(clone);
      el.after(overlay);
      this.active = { el, overlay, style, sweep: true };
      return;
    }
    const computed = doc.defaultView.getComputedStyle(el);
    const opacity = Number(computed.opacity);
    const hasStroke = computed.stroke !== 'none';
    if (!hasStroke) {
      const fill = computed.fill;
      clone.style.stroke = fill === 'none' || fill.includes('url(') ? '#5a6b79' : fill;
      clone.style.strokeWidth = '1.2px';
      clone.style.vectorEffect = 'non-scaling-stroke';
    }
    clone.style.fill = 'none';
    clone.style.strokeDasharray = '1 1';
    clone.style.strokeLinecap = 'round';
    clone.setAttribute('pathLength', '1');
    el.after(clone);
    el.removeAttribute(pending);
    this.active = { el, overlay: clone, style, opacity, sweep: false };
  }

  penPosition(part) {
    const active = this.active;
    try {
      if (!active.matrix) {
        active.matrix = this.root.getScreenCTM().inverse().multiply(active.el.getScreenCTM());
        if (active.sweep) active.box = active.el.getBBox();
        else active.length = active.el.getTotalLength();
      }
      let point;
      if (active.sweep) {
        const box = active.box;
        point = new DOMPoint(box.x + box.width * part, box.y + box.height / 2);
      } else {
        point = active.el.getPointAtLength(active.length * part);
      }
      const local = point.matrixTransform(active.matrix);
      const view = this.root.viewBox.baseVal;
      const x = (local.x - view.x) / view.width, y = (local.y - view.y) / view.height;
      return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
    } catch {
      // Empty paths and fully clipped elements can have no measurable position.
      return null;
    }
  }

  seek(fraction) {
    const position = fraction * this.total;
    let low = 0, high = this.items.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.items[mid].end <= position) low = mid + 1;
      else high = mid;
    }
    const target = low;
    if (target !== this.index) {
      this.endActive();
      for (let i = this.index; i < target; i++) this.items[i].el.removeAttribute(pending);
      for (let i = target; i < this.index; i++) this.items[i].el.setAttribute(pending, '');
      this.index = target;
    }
    const item = this.items[target];
    if (!item) return { offset: this.source.length, point: null };
    if (!this.active) this.begin(item.el);
    const part = Math.max(0, Math.min(1, (position - item.start) / (item.end - item.start)));
    if (this.active.sweep) {
      this.window.setAttribute('width', part);
    } else {
      this.active.overlay.style.strokeDashoffset = 1 - part;
      this.active.el.style.opacity = this.active.opacity * Math.max(0, (part - .55) / .45);
    }
    const offset = Math.round(item.sourceStart + (item.sourceEnd - item.sourceStart) * part);
    return { offset, point: fraction > 0 ? this.penPosition(part) : null };
  }
}
