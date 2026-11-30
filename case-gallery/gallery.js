import { drawingDocument, StrokeReplay, SourceStream } from './replay.js?v=3';
import { attachFilmMotion } from './film-motion.js?v=2';

const byId = id => document.getElementById('case-' + id);
const gallery = byId('gallery');
const scenes = byId('scenes');
const panel = byId('panel');
const strip = byId('strip');
const film = strip.closest('.case-filmstrip');
const previousPage = byId('film-prev');
const nextPage = byId('film-next');
const zoom = byId('zoom');
const filmMotion = attachFilmMotion(film, strip, zoom);
const surface = byId('surface');
const image = byId('image');
const frame = byId('drawing');
const sourceStream = new SourceStream(byId('code'), byId('line'));
const pens = [...surface.querySelectorAll('.case-pen')];
const play = byId('play');
const seek = byId('seek');
const toolbar = gallery.querySelector('.case-toolbar');
const message = gallery.querySelector('.case-message');
const two = n => String(n).padStart(2, '0');
const clock = s => Math.floor(s / 60) + ':' + two(Math.floor(s % 60));
const remembered = new Map();
const scrollBehavior = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

let catalog, scene, item;
let sheetDocument, controller, drawing;
let duration = 0, progress = 1, wantsPlay = false, visible = false, scrubbing = false;
let frameId = 0, lastTime = 0, lastPaint = 0, retryAction;

function failure(text, retry) {
  message.querySelector('span').textContent = text;
  retryAction = retry;
  message.hidden = false;
}
message.querySelector('button').addEventListener('click', () => {
  message.hidden = true;
  retryAction?.();
});

function ensureInRow(row, button) {
  const target = button.getBoundingClientRect();
  const bounds = row.getBoundingClientRect();
  if (target.left < bounds.left) row.scrollLeft += target.left - bounds.left;
  else if (target.right > bounds.right) row.scrollLeft += target.right - bounds.right;
}

function updateFilmArrows() {
  previousPage.disabled = strip.scrollLeft <= 1;
  nextPage.disabled = strip.scrollLeft >= strip.scrollWidth - strip.clientWidth - 1;
}

function pageFilm(direction) {
  const first = strip.children[0], second = strip.children[1];
  if (!second) return;
  const stride = second.offsetLeft - first.offsetLeft;
  const count = Math.max(1, Math.floor((strip.clientWidth + stride - first.offsetWidth) / stride));
  strip.scrollBy({ left: direction * count * stride, behavior: scrollBehavior() });
}
previousPage.addEventListener('click', () => pageFilm(-1));
nextPage.addEventListener('click', () => pageFilm(1));
strip.addEventListener('scroll', updateFilmArrows, { passive: true });
if ('ResizeObserver' in window) new ResizeObserver(updateFilmArrows).observe(strip);
else addEventListener('resize', updateFilmArrows);

strip.addEventListener('wheel', event => {
  if (!event.cancelable || event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  const atEdge = event.deltaY < 0 ? strip.scrollLeft <= 1 : strip.scrollLeft >= strip.scrollWidth - strip.clientWidth - 1;
  if (atEdge) return;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? strip.clientWidth : 1;
  event.preventDefault();
  strip.scrollLeft += event.deltaY * unit;
}, { passive: false });

function bindRow(row, activate) {
  row.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) activate(Number(button.dataset.index));
  });
  row.addEventListener('keydown', event => {
    const buttons = [...row.children];
    const current = buttons.indexOf(event.target);
    if (current === -1) return;
    let next;
    switch (event.key) {
      case 'ArrowRight': next = (current + 1) % buttons.length; break;
      case 'ArrowLeft': next = (current + buttons.length - 1) % buttons.length; break;
      case 'Home': next = 0; break;
      case 'End': next = buttons.length - 1; break;
      default: return;
    }
    event.preventDefault();
    buttons[next].focus({ preventScroll: true });
    activate(next);
  });
}

function stopClock() {
  if (frameId) cancelAnimationFrame(frameId);
  frameId = lastTime = lastPaint = 0;
}

function updateReadout() {
  const seconds = Math.min(duration, Math.floor(progress * duration));
  const value = Math.round(progress * 1000);
  if (Number(seek.value) !== value) seek.value = value;
  seek.style.setProperty('--played', (value / 10) + '%');
  const stamp = clock(seconds) + ' / ' + clock(duration);
  if (byId('time').textContent !== stamp) {
    byId('time').textContent = stamp;
    seek.setAttribute('aria-valuetext', seconds + ' of ' + duration + ' seconds');
  }
}

function updateAction() {
  const action = wantsPlay ? 'Pause' : progress >= 1 ? 'Replay' : 'Play';
  play.dataset.playing = String(wantsPlay);
  play.querySelector('span').textContent = action;
  play.setAttribute('aria-label', action + ' drawing and source playback');
}

function paintPosition() {
  if (!drawing) return;
  const { offset, point } = drawing.seek(progress);
  sourceStream.seek(offset);
  for (const pen of pens) pen.hidden = !point;
  if (point) {
    surface.style.setProperty('--pen-x', (point.x * 100).toFixed(3) + '%');
    surface.style.setProperty('--pen-y', (point.y * 100).toFixed(3) + '%');
  }
  updateReadout();
}

function tick(now) {
  frameId = 0;
  if (lastTime) progress = Math.min(1, progress + (now - lastTime) / (duration * 1000));
  lastTime = now;
  if (progress === 1 || now - lastPaint >= 1000 / 30) {
    paintPosition();
    lastPaint = now;
  }
  if (progress === 1) {
    wantsPlay = false;
    updateAction();
  }
  syncClock();
}

function syncClock() {
  if (scrubbing || zoom.open || !wantsPlay || !drawing || !visible || document.hidden) stopClock();
  else if (!frameId) frameId = requestAnimationFrame(tick);
}

if (typeof zoom.showModal === 'function') {
  const enlargedImage = zoom.querySelector('img');
  for (const link of surface.querySelectorAll('.case-enlarge')) {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (!item || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      const kind = link.id === 'case-original-file' ? 'Original' : 'Finished SVG';
      byId('zoom-title').textContent = item.title + ' · ' + kind;
      enlargedImage.alt = item.title + ', ' + kind;
      zoom.style.setProperty('--case-ratio', item.width / item.height);
      enlargedImage.src = link.href;
      zoom.showModal();
      syncClock();
      filmMotion.sync();
    });
  }
  zoom.querySelector('button').addEventListener('click', () => zoom.close());
  zoom.addEventListener('click', event => { if (event.target === zoom) zoom.close(); });
  zoom.addEventListener('close', () => {
    enlargedImage.removeAttribute('src');
    syncClock();
    filmMotion.sync();
  });
}

async function loadOriginal(entry, signal) {
  const full = entry.asset + entry.ext;
  const sources = entry.preview ? [entry.preview, full] : [full];
  for (const url of sources) {
    if (signal.aborted) return;
    image.src = url;
    try {
      await image.decode();
      if (!signal.aborted) image.hidden = false;
      return;
    } catch (error) {
      if (!signal.aborted && url === full) throw error;
    }
  }
}

async function loadStage() {
  const signal = controller.signal;
  try {
    sheetDocument ||= drawingDocument(frame);
    const source = fetch(item.asset + '.svg', { signal }).then(response => {
      if (!response.ok) throw new Error('SVG unavailable');
      return response.text();
    });
    const [doc, xml] = await Promise.all([sheetDocument, source, loadOriginal(item, signal)]);
    if (signal.aborted) return;
    drawing = new StrokeReplay(doc, xml);
    sourceStream.reset(xml);
    frame.style.visibility = 'visible';
    paintPosition();
    syncClock();
  } catch (error) {
    if (signal.aborted) return;
    failure('This case could not be loaded.', loadStage);
  }
}

function selectCase(next, autoplay = true) {
  stopClock();
  controller?.abort();
  controller = new AbortController();
  drawing = null;
  scrubbing = false;
  frame.style.visibility = 'hidden';
  pens.forEach(pen => { pen.hidden = true; });
  sourceStream.reset('');
  message.hidden = true;
  item = scene.cases[next];
  remembered.set(scene.id, next);
  byId('position').textContent = two(next + 1) + ' / ' + two(scene.cases.length);
  wantsPlay = autoplay;
  progress = autoplay ? 0 : 1;
  duration = Math.max(6, Math.min(14, 6 + Math.round(item.shapes / 36)));
  [...strip.children].forEach((button, i) => {
    button.setAttribute('aria-current', String(i === next));
    button.tabIndex = i === next ? 0 : -1;
  });
  ensureInRow(strip, strip.children[next]);
  updateFilmArrows();
  byId('original-file').href = item.asset + item.ext;
  byId('svg-file').href = item.asset + '.svg';
  const video = byId('video');
  video.hidden = !item.video;
  if (item.video) video.href = item.video;
  else video.removeAttribute('href');
  image.alt = item.title + ', original image';
  image.hidden = true;
  frame.title = item.title + ', SVG stroke replay';
  surface.style.setProperty('--case-ratio', item.width / item.height);
  updateReadout();
  updateAction();
  loadStage();
}

async function loadFilmstrip(group) {
  const first = strip.firstElementChild;
  const url = new URL('./thumbs/' + group.id + '.webp', import.meta.url);
  url.search = new URL(import.meta.url).search;
  const sheet = new Image();
  sheet.src = url.href;
  try {
    await sheet.decode();
    if (strip.firstElementChild !== first) return;
    if (sheet.naturalWidth * 3 === sheet.naturalHeight * 4 * group.cases.length) {
      strip.style.setProperty('--film', 'url("' + url.href + '")');
      return;
    }
  } catch { /* Individual case images can also supply the filmstrip. */ }
  if (strip.firstElementChild !== first) return;
  group.cases.forEach((entry, i) => {
    const original = entry.asset + entry.ext;
    const thumbnail = new Image(384, 288);
    thumbnail.alt = entry.title;
    thumbnail.loading = 'lazy';
    thumbnail.decoding = 'async';
    if (entry.preview && entry.preview !== original) {
      thumbnail.addEventListener('error', () => { thumbnail.src = original; }, { once: true });
    }
    thumbnail.src = entry.preview || original;
    strip.children[i].querySelector('.case-thumb-image').append(thumbnail);
  });
}

function selectScene(next, autoplay = true) {
  scene = catalog[next];
  const active = scenes.children[next];
  [...scenes.children].forEach(button => {
    button.setAttribute('aria-selected', String(button === active));
    button.tabIndex = button === active ? 0 : -1;
  });
  panel.setAttribute('aria-labelledby', active.id);
  strip.setAttribute('aria-label', scene.label + ' cases');
  strip.style.setProperty('--film-width', (scene.cases.length * 100) + '%');
  strip.style.removeProperty('--film');
  strip.replaceChildren(...scene.cases.map((entry, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'case-thumb';
    button.dataset.index = i;
    button.title = entry.title;
    button.setAttribute('aria-label', two(i + 1) + ' · ' + entry.title);
    button.style.setProperty('--thumb-position', 100 * i / Math.max(1, scene.cases.length - 1) + '%');
    const thumb = document.createElement('span');
    thumb.className = 'case-thumb-image';
    button.append(thumb);
    return button;
  }));
  loadFilmstrip(scene);
  strip.scrollLeft = 0;
  selectCase(remembered.get(scene.id) || 0, autoplay);
  filmMotion.reset();
}

play.addEventListener('click', () => {
  wantsPlay = !wantsPlay;
  if (wantsPlay && progress === 1) progress = 0;
  if (!wantsPlay) stopClock();
  paintPosition();
  updateAction();
  syncClock();
});
seek.addEventListener('pointerdown', () => {
  scrubbing = true;
  stopClock();
});
function finishScrub() {
  if (!scrubbing) return;
  scrubbing = false;
  syncClock();
}
addEventListener('pointerup', finishScrub);
addEventListener('pointercancel', finishScrub);
seek.addEventListener('blur', finishScrub);
seek.addEventListener('input', () => {
  progress = Number(seek.value) / 1000;
  lastTime = 0;
  if (progress === 1) { wantsPlay = false; stopClock(); }
  paintPosition();
  updateReadout();
  updateAction();
  syncClock();
});

bindRow(scenes, n => selectScene(n));
bindRow(strip, n => {
  selectCase(n);
  const header = document.querySelector('header.nav');
  if (surface.getBoundingClientRect().bottom <= header.offsetHeight) {
    surface.scrollIntoView({ block: 'start' });
  }
});

async function start() {
  try {
    const response = await fetch(new URL('./catalog.json', import.meta.url), { cache: 'no-cache' });
    if (!response.ok) throw new Error('Catalog unavailable');
    catalog = await response.json();
    scenes.replaceChildren(...catalog.map((group, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = 'case-scene-' + group.id;
      button.dataset.index = i;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', panel.id);
      button.textContent = group.label;
      return button;
    }));
    toolbar.hidden = false;
    film.hidden = false;
    selectScene(0);
  } catch {
    failure('The case library could not be loaded.', start);
  }
}

function measureSurface() {
  const box = surface.getBoundingClientRect();
  visible = box.bottom > document.querySelector('header.nav').offsetHeight && box.top < innerHeight;
  syncClock();
}
if ('IntersectionObserver' in window) {
  const loader = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) { loader.disconnect(); start(); }
  }, { rootMargin: '350px 0px' });
  loader.observe(gallery);
  const observer = new IntersectionObserver(entries => {
    visible = entries[0].isIntersecting;
    syncClock();
  }, { threshold: .01 });
  observer.observe(surface);
} else {
  start();
  addEventListener('scroll', measureSurface, { passive: true });
  addEventListener('resize', measureSurface);
  measureSurface();
}
document.addEventListener('visibilitychange', measureSurface);
addEventListener('pagehide', stopClock);
addEventListener('pageshow', measureSurface);
