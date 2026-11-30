// Pan the native scroll container without changing the case on the stage.
export function attachFilmMotion(film, strip, dialog) {
  const pixelsPerSecond = 16;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = false, held = false, keyboard = false;
  let activePage = true, direction = 1, limit = 0;
  let frame = 0, timer = 0, last = 0, fraction = 0;
  let inputUntil = 0, edgeUntil = 0;

  function stop() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = timer = last = 0;
    fraction = 0;
  }

  function sync() {
    if (!visible || limit <= 1 || reduced.matches || document.hidden || !activePage ||
        dialog.open || held || keyboard) {
      stop();
      return;
    }
    const delay = Math.max(inputUntil, edgeUntil) - performance.now();
    if (delay > 0) {
      stop();
      timer = setTimeout(sync, Math.ceil(delay));
    } else if (!frame) {
      frame = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    frame = 0;
    if (last) fraction += Math.min(now - last, 100) * pixelsPerSecond / 1000;
    last = now;
    // Keep the subpixel remainder on browsers that round scrollLeft to integers.
    const pixels = Math.floor(fraction);
    if (pixels) {
      fraction -= pixels;
      const next = Math.max(0, Math.min(limit, strip.scrollLeft + direction * pixels));
      strip.scrollLeft = next;
      if (next === 0 || next === limit) {
        direction *= -1;
        edgeUntil = now + 900;
        sync();
        return;
      }
    }
    frame = requestAnimationFrame(tick);
  }

  function measure() {
    limit = strip.scrollWidth - strip.clientWidth;
    if (!('IntersectionObserver' in window)) {
      const box = film.getBoundingClientRect();
      visible = box.height > 0 && box.bottom > 0 && box.top < innerHeight;
    }
    sync();
  }

  function yieldToInput() {
    inputUntil = performance.now() + 1600;
    sync();
  }
  film.addEventListener('pointerdown', () => {
    held = true;
    keyboard = false;
    sync();
  });
  function release() {
    if (!held) return;
    held = false;
    yieldToInput();
  }
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  film.addEventListener('wheel', yieldToInput, { passive: true });
  strip.addEventListener('scroll', () => {
    // Let a touch fling or smooth arrow scroll finish before taking over.
    if (!frame && performance.now() < inputUntil) yieldToInput();
  }, { passive: true });
  film.addEventListener('keydown', () => { keyboard = true; sync(); });
  film.addEventListener('focusin', event => { keyboard = event.target.matches(':focus-visible'); sync(); });
  film.addEventListener('focusout', event => {
    if (!film.contains(event.relatedTarget)) { keyboard = false; sync(); }
  });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }).observe(film);
  } else {
    window.addEventListener('scroll', measure, { passive: true });
  }
  if ('ResizeObserver' in window) new ResizeObserver(measure).observe(strip);
  else window.addEventListener('resize', measure);
  if (reduced.addEventListener) reduced.addEventListener('change', sync);
  else reduced.addListener(sync);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => { activePage = false; stop(); });
  window.addEventListener('pageshow', () => { activePage = true; measure(); });
  return {
    sync,
    reset() {
      stop();
      direction = strip.scrollLeft >= strip.scrollWidth - strip.clientWidth - 1 ? -1 : 1;
      inputUntil = edgeUntil = 0;
      measure();
    }
  };
}
