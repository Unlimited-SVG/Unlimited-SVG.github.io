(() => {
  const heroSection = document.getElementById('top');
  const hero = document.getElementById('hero-video');
  const mobileMp4 = hero.querySelector('source[media]').src;
  const header = document.querySelector('header.nav');
  hero.muted = true;
  hero.playsInline = true;
  let visibleRatio = 0;
  let active = null;
  let requestNumber = 0;
  let suspended = false;
  let retriedHeroSource = '';

  function candidate() {
    return !suspended && !document.hidden && visibleRatio >= 0.01 ? hero : null;
  }

  function syncPlayback(retry = false) {
    const next = candidate();
    // Native autoplay can begin before the deferred script takes over.
    if (!next && !hero.paused) hero.pause();
    if (active === next && !retry) return;
    active = next;
    requestNumber++;
    if (next) hero.play().catch(() => { /* Keep the poster until playback is allowed. */ });
  }

  function showHeroFrame() {
    if (!hero.paused && active === hero && hero.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      hero.classList.add('has-frame');
    }
  }
  hero.addEventListener('playing', () => {
    if (hero.paused || active !== hero || hero.classList.contains('has-frame')) return;
    if (hero.requestVideoFrameCallback) hero.requestVideoFrameCallback(showHeroFrame);
    else showHeroFrame();
  });
  hero.addEventListener('timeupdate', () => {
    if (hero.currentTime > 0 && !hero.classList.contains('has-frame')) showHeroFrame();
  });
  hero.addEventListener('stalled', () => {
    const source = hero.currentSrc;
    if (source === retriedHeroSource || hero.paused || active !== hero || candidate() !== hero || hero.readyState !== hero.HAVE_NOTHING) return;
    // WebKit can finish the HTTP response but leave the player waiting for metadata.
    const completed = performance.getEntriesByName(source, 'resource')
      .some(item => item.responseEnd > 0 && item.encodedBodySize > 0 && (!item.responseStatus || item.responseStatus === 200));
    if (completed) {
      retriedHeroSource = source;
      hero.load();
      syncPlayback(true);
    }
  });
  hero.addEventListener('waiting', () => {
    if (hero.currentSrc === mobileMp4 || hero.currentTime !== hero.duration) return;
    const request = requestNumber;
    // Allow the native loop to seek before falling back from a stuck high-resolution stream.
    setTimeout(() => {
      if (request !== requestNumber || candidate() !== hero || hero.paused || hero.currentTime !== hero.duration) return;
      hero.src = mobileMp4;
      hero.load();
      syncPlayback(true);
    }, 500);
  });
  for (const event of ['error', 'emptied']) {
    hero.addEventListener(event, () => hero.classList.remove('has-frame'));
  }
  heroSection.addEventListener('click', event => {
    if (event.target.closest('a, button')) return;
    if (candidate() !== hero || (!hero.paused && hero.classList.contains('has-frame'))) return;
    syncPlayback(true);
  });

  hero.addEventListener('play', () => {
    if (active !== hero || document.hidden || suspended) hero.pause();
  });

  // Seed deep links and restored scroll positions before the first observer delivery.
  function measureVisibility() {
    const box = heroSection.getBoundingClientRect();
    const visible = Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, header.offsetHeight));
    visibleRatio = box.height ? visible / box.height : 0;
    syncPlayback();
  }

  if ('IntersectionObserver' in window) {
    let observer, inset;
    function onIntersection(entries) {
      const entry = entries[entries.length - 1];
      visibleRatio = entry.isIntersecting ? entry.intersectionRatio : 0;
      syncPlayback();
    }
    function observeViewport() {
      if (inset === header.offsetHeight) return;
      inset = header.offsetHeight;
      if (observer) observer.disconnect();
      observer = new IntersectionObserver(onIntersection, {
        rootMargin: '-' + inset + 'px 0px 0px',
        threshold: [0, 0.01]
      });
      observer.observe(heroSection);
    }
    observeViewport();
    addEventListener('resize', observeViewport);
  } else {
    let scheduled = false;
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; measureVisibility(); });
    };
    addEventListener('scroll', schedule, { passive: true });
    addEventListener('resize', schedule);
  }

  document.addEventListener('visibilitychange', measureVisibility);
  addEventListener('pagehide', () => { suspended = true; syncPlayback(); });
  addEventListener('pageshow', () => { suspended = false; measureVisibility(); });
  function resolvePreviewBookmark() {
    if (location.hash === '#interactive-preview') location.replace('#top');
  }
  addEventListener('hashchange', resolvePreviewBookmark);
  resolvePreviewBookmark();
  measureVisibility();
})();
