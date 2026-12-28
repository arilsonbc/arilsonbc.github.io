(() => {
  const data = window.ARILSON_PORTFOLIO;
  if (!data) return;

  function loadSavedLang() {
    try {
      const saved = localStorage.getItem('arilsonbc_lang');
      return saved === 'en' ? 'en' : 'pt';
    } catch {
      return 'pt';
    }
  }

  const state = {
    lang: loadSavedLang(),
    filter: 'original',
    search: '',
    ambientOn: true,
    soundOn: false,
    soundVolume: 0.38,
    videoPlaying: true,
    hotspotsOn: true,
    scanlinesOn: false,
    activeHotspotId: null,
    activeCofreLevel: 1,
    coffeeCount: 0,
    lastFocusedElement: null,
    paletteOpen: false,
    paletteIndex: 0
  };

  function t(key) {
    const dict = data.i18n[state.lang] || data.i18n.pt;
    return dict[key] ?? data.i18n.pt[key] ?? key;
  }

  function pick(obj, field) {
    if (state.lang === 'en') {
      const enField = `${field}En`;
      if (obj[enField] !== undefined && obj[enField] !== null) return obj[enField];
    }
    return obj[field];
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(attrs)) {
      if (key === 'className') node.className = val;
      else if (key === 'text') node.textContent = val;
      else if (key.startsWith('data-')) node.setAttribute(key, val);
      else if (val !== null && val !== undefined) node.setAttribute(key, val);
    }
    for (const child of children) {
      if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else if (child) node.appendChild(child);
    }
    return node;
  }

  function formatDateLocale(isoDate) {
    if (!isoDate) return '';
    const [y, m] = isoDate.split('-');
    const monthsPt = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const idx = Number(m) - 1;
    const list = state.lang === 'en' ? monthsEn : monthsPt;
    return list[idx] ? `${list[idx]} ${y}` : isoDate;
  }

  function computeLangBreakdown(languages) {
    const entries = Object.entries(languages || {});
    const total = entries.reduce((sum, [, bytes]) => sum + bytes, 0);
    if (!total) return [];
    return entries
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name, bytes]) => ({
        name,
        pct: Math.max(1, Math.round((bytes / total) * 1000) / 10),
        color: data.langColors[name] || '#94a3b8'
      }));
  }

  // =========================================================================
  // 1. Sintetizador Procedural de Chuva via Web Audio API
  // =========================================================================
  class RainAudioEngine {
    constructor() {
      this.ctx = null;
      this.gainNode = null;
      this.source = null;
      this.initialized = false;
    }

    init() {
      if (this.initialized) return true;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;

      const ctx = new AudioCtx();
      const sampleRate = ctx.sampleRate;
      const durationSec = 4;
      const length = sampleRate * durationSec;
      const buffer = ctx.createBuffer(2, length, sampleRate);

      // Ruído marrom/rosa suave em estéreo para chuva contínua na janela
      for (let ch = 0; ch < 2; ch++) {
        const out = buffer.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0, last = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.997 * b0 + white * 0.029;
          b1 = 0.985 * b1 + white * 0.032;
          b2 = 0.950 * b2 + white * 0.048;
          const pink = b0 + b1 + b2 + white * 0.12;
          last = last * 0.86 + pink * 0.14;
          out[i] = Math.max(-0.9, Math.min(0.9, last * 0.45));
        }
        // Crossfade curto nos extremos para loop sem cliques
        const fade = Math.floor(sampleRate * 0.05);
        for (let i = 0; i < fade; i++) {
          const k = i / fade;
          out[i] = out[i] * k + out[length - fade + i] * (1 - k);
        }
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 180;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 2500;

      const gain = ctx.createGain();
      gain.gain.value = 0;

      source.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(gain);
      gain.connect(ctx.destination);
      source.start(0);

      this.ctx = ctx;
      this.gainNode = gain;
      this.source = source;
      this.initialized = true;
      return true;
    }

    setEnabled(enabled, volume) {
      if (enabled && !this.initialized) {
        if (!this.init()) return false;
      }
      if (!this.initialized || !this.ctx || !this.gainNode) return false;
      if (enabled && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      const target = enabled ? Math.max(0, Math.min(1, volume)) * 0.55 : 0;
      this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
      return true;
    }

    setVolume(volume, isEnabled) {
      if (!this.initialized || !this.ctx || !this.gainNode) return;
      const target = isEnabled ? Math.max(0, Math.min(1, volume)) * 0.55 : 0;
      this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
    }
  }

  const rainAudio = new RainAudioEngine();

  // =========================================================================
  // 2. Efeito de chuva pixelada no canvas de fundo
  // =========================================================================
  function initRain() {
    const canvas = document.getElementById('rain-canvas');
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion || !ctx) return null;

    let width = 0;
    let height = 0;
    let drops = [];
    let rafId = null;

    function resize() {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      const count = Math.min(115, Math.max(36, Math.floor(width / 16)));
      drops = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        len: 10 + Math.random() * 14,
        speed: 4.5 + Math.random() * 4.5,
        alpha: 0.14 + Math.random() * 0.25,
        isAmber: Math.random() < 0.08
      }));
    }

    function tick() {
      if (!state.ambientOn) {
        rafId = null;
        return;
      }
      ctx.clearRect(0, 0, width, height);
      for (const d of drops) {
        ctx.fillStyle = d.isAmber
          ? `rgba(245, 166, 35, ${d.alpha * 0.7})`
          : `rgba(96, 165, 250, ${d.alpha})`;
        ctx.fillRect(Math.round(d.x), Math.round(d.y), 2, Math.round(d.len));

        d.y += d.speed;
        d.x -= d.speed * 0.12;
        if (d.y > height + 20) {
          d.y = -20;
          d.x = Math.random() * (width + 60);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    }

    resize();
    window.addEventListener('resize', resize, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return {
      syncAmbient() {
        if (state.ambientOn && !rafId) {
          rafId = window.requestAnimationFrame(tick);
        }
      }
    };
  }

  // =========================================================================
  // 3. Palco do Estúdio: Vídeo, Hotspots & Easter Eggs (Café e Pets)
  // =========================================================================
  let studioApi = null;

  function initStudioStage() {
    const hotspotsLayer = document.getElementById('hotspots-layer');
    const easterLayer = document.getElementById('easter-layer');
    const easterBubble = document.getElementById('easter-bubble');
    const viewport = document.getElementById('studio-viewport');
    const popover = document.getElementById('scene-popover');
    const popoverBadge = document.getElementById('popover-badge');
    const popoverTitle = document.getElementById('popover-title');
    const popoverDesc = document.getElementById('popover-desc');
    const popoverProjects = document.getElementById('popover-projects');
    const popoverFilterBtn = document.getElementById('popover-filter-btn');
    const popoverClose = document.getElementById('popover-close');
    const studioHint = document.getElementById('studio-hint');

    const toggleSoundBtn = document.getElementById('toggle-sound');
    const soundVolumeInput = document.getElementById('sound-volume');
    const toggleVideoBtn = document.getElementById('toggle-video');
    const studioVideo = document.getElementById('studio-video');
    const toggleHotspotsBtn = document.getElementById('toggle-hotspots');
    const toggleScanlinesBtn = document.getElementById('toggle-scanlines');

    let bubbleTimer = null;

    function syncControlLabels() {
      if (toggleSoundBtn) {
        toggleSoundBtn.classList.toggle('is-active', state.soundOn);
        toggleSoundBtn.setAttribute('aria-pressed', String(state.soundOn));
        toggleSoundBtn.textContent = `${state.soundOn ? '🔊' : '🔇'} ${t('soundBtn')}: ${state.soundOn ? t('on') : t('off')}`;
      }
      if (toggleVideoBtn) {
        toggleVideoBtn.classList.toggle('is-active', state.videoPlaying);
        toggleVideoBtn.setAttribute('aria-pressed', String(state.videoPlaying));
        toggleVideoBtn.textContent = `${t('stageVideoLabel')}: ${state.videoPlaying ? t('on') : t('pause')}`;
      }
      if (toggleHotspotsBtn) {
        toggleHotspotsBtn.classList.toggle('is-active', state.hotspotsOn);
        toggleHotspotsBtn.setAttribute('aria-pressed', String(state.hotspotsOn));
        toggleHotspotsBtn.textContent = `${t('stageHotspotsLabel')}: ${state.hotspotsOn ? t('on') : t('off')}`;
      }
      if (toggleScanlinesBtn) {
        toggleScanlinesBtn.classList.toggle('is-active', state.scanlinesOn);
        toggleScanlinesBtn.setAttribute('aria-pressed', String(state.scanlinesOn));
        toggleScanlinesBtn.textContent = `${t('stageCrtLabel')}: ${state.scanlinesOn ? t('on') : t('off')}`;
      }
      if (soundVolumeInput) {
        soundVolumeInput.setAttribute('aria-label', t('volumeLabel'));
      }
    }

    function showEasterBubble(egg) {
      if (!easterBubble) return;
      if (egg.isCoffee) state.coffeeCount += 1;
      const rawText = state.lang === 'en' ? egg.en : egg.pt;
      const msg = rawText.replace('#{count}', String(state.coffeeCount));

      easterBubble.textContent = msg;
      const clampedX = Math.max(15, Math.min(85, egg.x));
      const clampedY = Math.max(18, Math.min(85, egg.y - 6));
      easterBubble.style.left = `${clampedX}%`;
      easterBubble.style.top = `${clampedY}%`;
      easterBubble.hidden = false;

      if (bubbleTimer) window.clearTimeout(bubbleTimer);
      bubbleTimer = window.setTimeout(() => {
        easterBubble.hidden = true;
      }, 3800);
    }

    function renderEasterEggs() {
      if (!easterLayer) return;
      easterLayer.replaceChildren(
        ...data.easterEggs.map((egg) => {
          const btn = el('button', {
            type: 'button',
            className: 'easter-zone',
            'aria-label': state.lang === 'en' ? egg.labelEn : egg.labelPt,
            title: state.lang === 'en' ? egg.labelEn : egg.labelPt
          });
          btn.style.left = `${egg.x}%`;
          btn.style.top = `${egg.y}%`;
          btn.style.width = `${egg.w}%`;
          btn.style.height = `${egg.h}%`;
          btn.addEventListener('click', () => showEasterBubble(egg));
          return btn;
        })
      );
    }

    function closePopover() {
      state.activeHotspotId = null;
      popover.hidden = true;
      hotspotsLayer.querySelectorAll('.hotspot-pin').forEach((btn) => {
        btn.classList.remove('is-selected');
      });
    }

    function openHotspot(spot) {
      state.activeHotspotId = spot.id;
      hotspotsLayer.querySelectorAll('.hotspot-pin').forEach((btn) => {
        btn.classList.toggle('is-selected', btn.dataset.spotId === spot.id);
      });

      popoverBadge.textContent = pick(spot, 'badge');
      popoverTitle.textContent = pick(spot, 'title');
      popoverDesc.textContent = pick(spot, 'desc');

      popoverProjects.replaceChildren(
        ...spot.projects.map((name) => el('span', { className: 'popover-chip', text: name }))
      );

      popoverFilterBtn.textContent =
        spot.targetSection === '#projetos'
          ? t('popoverFilterProjects')
          : spot.targetSection === '#cofre'
            ? t('popoverGoCofre')
            : t('popoverGoRadar');

      popoverFilterBtn.onclick = () => {
        if (spot.targetSection === '#projetos' && spot.filterCategory) {
          setCategoryFilter(spot.filterCategory);
        }
        const target = document.querySelector(spot.targetSection);
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      };

      if (studioHint) {
        studioHint.replaceChildren(
          el('span', { className: 'pulse-amber', text: '●' }),
          document.createTextNode(` ${t('activeAreaPrefix')}: ${pick(spot, 'title')}`)
        );
      }

      popover.hidden = false;
    }

    function renderHotspots() {
      hotspotsLayer.replaceChildren();
      data.hotspots.forEach((spot) => {
        const label = pick(spot, 'pinLabel');
        const btn = el(
          'button',
          {
            type: 'button',
            className: `hotspot-pin${state.activeHotspotId === spot.id ? ' is-selected' : ''}`,
            'data-spot-id': spot.id,
            'data-tone': spot.tone,
            'aria-label': `${label}: ${pick(spot, 'title')}`
          },
          [
            el('span', { className: 'pin-dot', 'aria-hidden': 'true' }),
            el('span', { className: 'hotspot-label', text: label })
          ]
        );
        btn.style.left = `${spot.x}%`;
        btn.style.top = `${spot.y}%`;
        btn.addEventListener('click', () => {
          if (state.activeHotspotId === spot.id && !popover.hidden) {
            closePopover();
          } else {
            openHotspot(spot);
          }
        });
        hotspotsLayer.appendChild(btn);
      });

      if (state.activeHotspotId && !popover.hidden) {
        const active = data.hotspots.find((s) => s.id === state.activeHotspotId);
        if (active) openHotspot(active);
      }
    }

    function toggleSound() {
      state.soundOn = !state.soundOn;
      const ok = rainAudio.setEnabled(state.soundOn, state.soundVolume);
      if (state.soundOn && !ok) state.soundOn = false;
      syncControlLabels();
    }

    function toggleVideo() {
      if (!studioVideo) return;
      if (studioVideo.paused) {
        state.videoPlaying = true;
        const p = studioVideo.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            state.videoPlaying = !studioVideo.paused;
            syncControlLabels();
          });
        }
      } else {
        studioVideo.pause();
        state.videoPlaying = false;
      }
      syncControlLabels();
    }

    function toggleHotspots() {
      state.hotspotsOn = !state.hotspotsOn;
      hotspotsLayer.classList.toggle('is-hidden', !state.hotspotsOn);
      if (!state.hotspotsOn) closePopover();
      syncControlLabels();
    }

    function toggleScanlines() {
      state.scanlinesOn = !state.scanlinesOn;
      viewport.classList.toggle('has-crt', state.scanlinesOn);
      syncControlLabels();
    }

    if (studioVideo) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion) {
        studioVideo.pause();
        state.videoPlaying = false;
      } else {
        const playPromise = studioVideo.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            state.videoPlaying = !studioVideo.paused;
            syncControlLabels();
          });
        }
      }
    }

    if (toggleSoundBtn) toggleSoundBtn.addEventListener('click', toggleSound);
    if (soundVolumeInput) {
      soundVolumeInput.addEventListener('input', (e) => {
        state.soundVolume = Number(e.target.value) / 100;
        rainAudio.setVolume(state.soundVolume, state.soundOn);
      });
    }
    if (toggleVideoBtn) toggleVideoBtn.addEventListener('click', toggleVideo);
    if (toggleHotspotsBtn) toggleHotspotsBtn.addEventListener('click', toggleHotspots);
    if (toggleScanlinesBtn) toggleScanlinesBtn.addEventListener('click', toggleScanlines);
    popoverClose.addEventListener('click', closePopover);

    renderHotspots();
    renderEasterEggs();
    syncControlLabels();

    studioApi = {
      renderHotspots,
      renderEasterEggs,
      syncControlLabels,
      toggleSound,
      toggleVideo,
      toggleHotspots,
      toggleScanlines
    };
  }

  // =========================================================================
  // 4. Renderização & Filtros de Projetos
  // =========================================================================
  function buildLangMeter(languages) {
    const breakdown = computeLangBreakdown(languages);
    if (!breakdown.length) return null;

    const bar = el(
      'div',
      { className: 'lang-bar', 'aria-hidden': 'true' },
      breakdown.map((lang) => {
        const seg = el('span', { className: 'lang-seg' });
        seg.style.width = `${lang.pct}%`;
        seg.style.backgroundColor = lang.color;
        return seg;
      })
    );

    const labels = el(
      'div',
      { className: 'lang-labels' },
      breakdown.map((lang) => {
        const dot = el('span', { className: 'lang-dot' });
        dot.style.backgroundColor = lang.color;
        return el('span', { className: 'lang-item' }, [
          dot,
          document.createTextNode(`${lang.name} ${lang.pct}%`)
        ]);
      })
    );

    return el('div', { className: 'lang-meter' }, [bar, labels]);
  }

  const pengu = {
    title: 'PenguGG', created: '2026-12-22T15:57:32Z', repoName: 'PenguGG', category: 'web',
    categoryLabel: 'Web', categoryLabelEn: 'Web',
    summary: 'Converse por voz e chat e compartilhe a tela enquanto joga com os amigos.',
    summaryEn: 'Talk, chat and share your screen while playing with friends.',
    highlights: ['Disponível no Windows e no navegador.'],
    highlightsEn: ['Available on Windows and in the browser.'],
    stack: ['Windows', 'Web'], languages: {}, liveUrl: 'https://transmissaodosguri.pages.dev/'
  };
  data.projects.unshift(pengu);

  function siteUrl(value) {
    if (!value || value.startsWith('#')) return '';
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
          /(^|\.)github\.com$/.test(url.hostname)) return '';
      return url.href;
    } catch { return ''; }
  }
  function siteLink(url, text, className) {
    return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', className, text });
  }
  function openSiteLabel(proj) {
    return (state.lang === 'en' ? 'Open site' : 'Abrir site') + ' ↗';
  }

  const weekMs = 7 * 24 * 60 * 60 * 1000;
  let expiryTimer;
  function isNew(project, now = Date.now()) {
    const age = now - Date.parse(project.created);
    return age >= 0 && age < weekMs;
  }

  function scheduleExpiry(now) {
    clearTimeout(expiryTimer);
    const next = data.projects.reduce((min, p) =>
      isNew(p, now) ? Math.min(min, Date.parse(p.created) + weekMs) : min, Infinity);
    if (Number.isFinite(next)) expiryTimer = setTimeout(renderProjects, Math.max(1, next - Date.now() + 1));
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && data.projects.filter(p => isNew(p)).length !==
        Number(document.querySelector('[data-count="new"]').textContent)) renderProjects();
  });

  function renderProjects() {
    const grid = document.getElementById('projects-grid');
    const empty = document.getElementById('projects-empty');
    if (!grid) return;

    const now = Date.now();
    const query = state.search.trim().toLowerCase();
    const filtered = data.projects.filter((proj) => {
      const catOk = state.filter === 'new' ? isNew(proj, now) : state.filter === 'fork'
        ? proj.fork
        : !proj.fork && (state.filter === 'original' || proj.category === state.filter);
      if (!catOk) return false;
      if (!query) return true;
      const hay = [
        proj.title,
        proj.repoName,
        pick(proj, 'summary'),
        pick(proj, 'categoryLabel'),
        proj.releaseTag || '',
        ...(proj.stack || []),
        ...Object.keys(proj.languages || {})
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });

    grid.replaceChildren();
    empty.hidden = filtered.length > 0;

    filtered.forEach((proj) => {
      const site = siteUrl(proj.liveUrl);
      const badges = [];
      if (isNew(proj, now)) {
        badges.push(el('span', {
          className: 'badge-pill is-new',
          text: state.lang === 'en' ? 'NEW' : 'NOVO'
        }));
      }
      if (proj.releaseTag) {
        badges.push(el('span', { className: 'badge-pill is-release', text: proj.releaseTag }));
      } else if (site) {
        badges.push(el('span', { className: 'badge-pill is-live', text: 'LIVE' }));
      }
      if (proj.stars > 0) {
        badges.push(el('span', { className: 'badge-pill is-star', text: `★ ${proj.stars}` }));
      } else if (proj.updated) {
        badges.push(el('span', { className: 'badge-pill', text: formatDateLocale(proj.updated) }));
      }

      const actions = [
        el('button', {
          type: 'button',
          className: 'pixel-btn pixel-btn-surface pixel-btn-sm',
          text: t('btnDetails')
        }),
        el('a', {
          href: proj.githubUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          className: 'pixel-btn pixel-btn-ghost pixel-btn-sm',
          text: `${t('btnCode')} ↗`
        })
      ];

      actions[0].addEventListener('click', () => openProjectModal(proj, actions[0]));

      if (!proj.githubUrl) actions.pop();
      if (site) {
        actions.unshift(siteLink(site, openSiteLabel(proj), 'pixel-btn pixel-btn-amber pixel-btn-sm'));
      } else if (proj.liveUrl) {
        const isAnchor = proj.liveUrl.startsWith('#');
        const label = pick(proj, 'liveLabel') || t('btnOpen');
        actions.push(
          el('a', {
            href: proj.liveUrl,
            ...(isAnchor ? {} : { target: '_blank', rel: 'noopener noreferrer' }),
            className: 'pixel-btn pixel-btn-amber pixel-btn-sm',
            text: `${label} ${isAnchor ? '↓' : '↗'}`
          })
        );
      }

      const card = el(
        'article',
        { className: `project-card${proj.featured ? ' is-featured' : ''}` },
        [
          el('div', { className: 'card-top' }, [
            el('span', { className: 'card-cat', text: pick(proj, 'categoryLabel') }),
            el('div', { className: 'card-badges' }, badges)
          ]),
          el('h3', { className: 'card-title' }, [
            site ? siteLink(site, proj.title, 'site-title') : proj.title
          ]),
          site ? siteLink(site, new URL(site).host + new URL(site).pathname.replace(/\/$/, ''), 'site-address') : null,
          el('p', { className: 'card-desc', text: pick(proj, 'summary') }),
          el(
            'div',
            { className: 'card-stack' },
            proj.stack.map((tech) => el('span', { className: 'stack-chip', text: tech }))
          ),
          buildLangMeter(proj.languages),
          el('div', { className: 'card-actions' }, actions)
        ]
      );

      grid.appendChild(card);
    });
    updateCounts(now);
    scheduleExpiry(now);
  }

  function setCategoryFilter(category) {
    state.filter = category;
    document.querySelectorAll('.filter-tab').forEach((tab) => {
      const active = tab.dataset.filter === category;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    renderProjects();
  }

  function updateCounts(now = Date.now()) {
    const counts = {
      new: data.projects.filter(p => isNew(p, now)).length,
      original: data.projects.filter(p => !p.fork).length,
      fork: data.projects.filter(p => p.fork).length,
      desktop: data.projects.filter((p) => p.category === 'desktop').length,
      web: data.projects.filter((p) => p.category === 'web').length,
      lowlevel: data.projects.filter((p) => p.category === 'lowlevel').length
    };
    Object.entries(counts).forEach(([key, count]) => {
      const badge = document.querySelector(`[data-count="${key}"]`);
      if (badge) badge.textContent = String(count);
    });

  }

  function initFilters() {
    document.querySelectorAll('.filter-tab').forEach((tab) => {
      tab.addEventListener('click', () => setCategoryFilter(tab.dataset.filter));
    });

    const searchInput = document.getElementById('project-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.search = e.target.value;
        renderProjects();
      });
    }

    const resetBtn = document.getElementById('reset-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.search = '';
        if (searchInput) searchInput.value = '';
        setCategoryFilter('original');
      });
    }
  }

  // =========================================================================
  // 5. Modal de Detalhes do Projeto (com Blueprint Técnico)
  // =========================================================================
  const modalBackdrop = document.getElementById('project-modal');
  const modalPath = document.getElementById('modal-path');
  const modalBody = document.getElementById('modal-body');
  const modalClose = document.getElementById('modal-close');

  function closeProjectModal() {
    if (!modalBackdrop || modalBackdrop.hidden) return;
    modalBackdrop.hidden = true;
    document.body.style.overflow = '';
    if (state.lastFocusedElement && typeof state.lastFocusedElement.focus === 'function') {
      state.lastFocusedElement.focus();
    }
  }

  function buildBlueprintBox(proj) {
    if (!proj.blueprint) return null;
    return el('div', { className: 'blueprint-box' }, [
      el('div', { className: 'blueprint-head', text: proj.blueprint.header }),
      el(
        'div',
        { className: 'blueprint-grid' },
        proj.blueprint.rows.map(([k, v]) =>
          el('div', { className: 'blueprint-cell' }, [
            el('span', { className: 'bp-key', text: k }),
            el('span', { className: 'bp-val', text: v })
          ])
        )
      )
    ]);
  }

  function openProjectModal(proj, triggerEl) {
    state.lastFocusedElement = triggerEl || document.activeElement;
    const site = siteUrl(proj.liveUrl);
    modalPath.textContent = proj.githubUrl ? `~/arilsonbc/${proj.repoName}` : site;

    const actionBtns = [
      el('a', {
        href: proj.githubUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
        className: 'pixel-btn pixel-btn-cyan',
        text: t('modalRepoBtn')
      })
    ];

    if (!proj.githubUrl) actionBtns.pop();
    if (site) {
      actionBtns.unshift(siteLink(site, openSiteLabel(proj), 'pixel-btn pixel-btn-amber'));
    } else if (proj.liveUrl) {
      const isAnchor = proj.liveUrl.startsWith('#');
      const label = pick(proj, 'liveLabel') || t('btnOpen');
      actionBtns.push(
        el('a', {
          href: proj.liveUrl,
          ...(isAnchor ? {} : { target: '_blank', rel: 'noopener noreferrer' }),
          className: 'pixel-btn pixel-btn-amber',
          text: `${proj.releaseTag ? `${t('modalReleaseBtn')} ${label}` : label} ${isAnchor ? '↓' : '↗'}`
        })
      );
    }

    const highlights = pick(proj, 'highlights') || proj.highlights;

    modalBody.replaceChildren(...[
      el('div', { className: 'modal-meta-row' }, [
        el('span', { className: 'pixel-tag tag-cyan', text: pick(proj, 'categoryLabel') }),
        proj.updated && el('span', { className: 'badge-pill', text: `${t('modalUpdated')}: ${formatDateLocale(proj.updated)}` }),
        proj.releaseTag ? el('span', { className: 'badge-pill is-release', text: proj.releaseTag }) : null,
        proj.stars > 0 ? el('span', { className: 'badge-pill is-star', text: `★ ${proj.stars}` }) : null
      ]),
      el('h2', { id: 'modal-title', text: proj.title }),
      el('p', { className: 'modal-lead', text: pick(proj, 'summary') }),
      el(
        'ul',
        { className: 'modal-highlights' },
        highlights.map((item) => el('li', { text: item }))
      ),
      buildBlueprintBox(proj),
      el(
        'div',
        { className: 'card-stack' },
        proj.stack.map((tech) => el('span', { className: 'stack-chip', text: tech }))
      ),
      buildLangMeter(proj.languages),
      el('div', { className: 'modal-actions' }, actionBtns)
    ].filter(Boolean));

    modalBackdrop.hidden = false;
    document.body.style.overflow = 'hidden';
    modalClose.focus();
  }

  if (modalClose) modalClose.addEventListener('click', closeProjectModal);
  if (modalBackdrop) {
    modalBackdrop.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) closeProjectModal();
    });
  }

  // =========================================================================
  // 6. Seção Série Cofre (4 Níveis Progressivos)
  // =========================================================================
  function renderCofreLevel(levelNum) {
    state.activeCofreLevel = levelNum;
    const item = data.cofreLevels.find((l) => l.level === levelNum) || data.cofreLevels[0];

    document.querySelectorAll('.vault-lvl-btn').forEach((btn) => {
      const active = Number(btn.dataset.level) === item.level;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    const terminal = document.getElementById('vault-terminal');
    if (!terminal) return;

    const diff = pick(item, 'difficulty');
    const objs = pick(item, 'objectives');

    terminal.replaceChildren(
      el('div', { className: 'vt-bar' }, [
        el('span', { text: `x64dbg://arilsonbc/${item.repo}.exe (${item.releaseTag})` }),
        el('span', { text: `${t('cofreLevelPrefix')} ${item.level} • ${diff.toUpperCase()}` })
      ]),
      el('div', { className: 'vt-body' }, [
        el('h3', { text: pick(item, 'title') }),
        el('p', { text: pick(item, 'summary') }),
        el(
          'ul',
          { className: 'vt-checklist' },
          objs.map((obj) => el('li', { text: obj }))
        ),
        el('div', { className: 'vt-footer' }, [
          el('span', { className: 'vt-meta', text: `${t('cofreMechanic')}: ${pick(item, 'mechanic')}` }),
          el('a', {
            href: item.url,
            target: '_blank',
            rel: 'noopener noreferrer',
            className: 'pixel-btn pixel-btn-amber pixel-btn-sm',
            text: `${t('cofreOpenRepo')} ${item.repo} ↗`
          })
        ])
      ])
    );
  }

  function initCofre() {
    const container = document.querySelector('.vault-levels');
    if (!container) return;

    container.replaceChildren(
      ...data.cofreLevels.map((item) => {
        const btn = el(
          'button',
          {
            type: 'button',
            role: 'tab',
            className: 'vault-lvl-btn',
            'data-level': String(item.level),
            'aria-selected': String(item.level === state.activeCofreLevel)
          },
          [
            el('span', { className: 'lvl-kicker', text: `${t('cofreLevelPrefix')} ${item.level} • ${pick(item, 'difficulty')}` }),
            el('span', { className: 'lvl-name', text: item.repo })
          ]
        );
        btn.addEventListener('click', () => renderCofreLevel(item.level));
        return btn;
      })
    );

    renderCofreLevel(state.activeCofreLevel);
  }

  // =========================================================================
  // 7. Seção Radar Open Source
  // =========================================================================
  function initRadar() {
    const grid = document.getElementById('radar-grid');
    if (!grid) return;

    grid.replaceChildren(
      ...data.radar.map((group) =>
        el('article', { className: 'radar-card' }, [
          el('div', { className: 'radar-card-head' }, [
            el('span', { className: 'radar-icon', 'aria-hidden': 'true', text: group.icon }),
            el('h3', { text: pick(group, 'title') })
          ]),
          el('p', { text: pick(group, 'desc') }),
          el(
            'div',
            { className: 'radar-tags' },
            group.items.map((item) =>
              el('a', {
                href: item.url,
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'radar-link',
                text: `${item.name} ↗`
              })
            )
          )
        ])
      )
    );
  }

  // =========================================================================
  // 8. Paleta de Comandos (Ctrl+K)
  // =========================================================================
  const cmdPalette = document.getElementById('cmd-palette');
  const cmdInput = document.getElementById('cmd-input');
  const cmdList = document.getElementById('cmd-list');

  function buildCommandItems() {
    const actions = [
      {
        group: t('cmdGroupActions'),
        title: `${t('soundBtn')}: ${state.soundOn ? t('off') : t('on')}`,
        sub: state.lang === 'en' ? 'Procedural Web Audio window rain' : 'Chuva procedural via Web Audio API',
        tag: 'AUDIO',
        keywords: 'som audio rain chuva volume mute',
        run: () => studioApi && studioApi.toggleSound()
      },
      {
        group: t('cmdGroupActions'),
        title: `${t('rainBtn')}: ${state.ambientOn ? t('off') : t('on')}`,
        sub: state.lang === 'en' ? 'Toggle rain canvas & fairy lights' : 'Alternar chuva visual e luzes do topo',
        tag: 'FX',
        keywords: 'chuva rain visual lights',
        run: () => toggleAmbientState()
      },
      {
        group: t('cmdGroupActions'),
        title: `${t('stageCrtLabel')}: ${state.scanlinesOn ? t('off') : t('on')}`,
        sub: state.lang === 'en' ? 'Toggle retro CRT scanlines on stage' : 'Alternar scanlines CRT no estúdio',
        tag: 'CRT',
        keywords: 'crt scanlines retro monitor',
        run: () => studioApi && studioApi.toggleScanlines()
      },
      {
        group: t('cmdGroupActions'),
        title: `${t('stageVideoLabel')}: ${state.videoPlaying ? t('pause') : t('on')}`,
        sub: 'quarto-loop.mp4',
        tag: 'VIDEO',
        keywords: 'video play pause loop quarto',
        run: () => studioApi && studioApi.toggleVideo()
      },
      {
        group: t('cmdGroupActions'),
        title: state.lang === 'pt' ? 'Switch language to English (EN)' : 'Mudar idioma para Português (PT-BR)',
        sub: 'PT-BR ↔ EN',
        tag: 'LANG',
        keywords: 'lang language idioma english portugues pt en',
        run: () => toggleLanguage()
      }
    ];

    const projectItems = data.projects.filter(p => state.filter === 'new' ? isNew(p) : !p.fork || state.filter === 'fork').map((proj) => ({
      group: t('cmdGroupProjects'),
      title: proj.title,
      sub: `${proj.stack.slice(0, 3).join(' • ')}${proj.releaseTag ? ` • ${proj.releaseTag}` : ''}`,
      tag: proj.repoName,
      keywords: `${proj.title} ${proj.repoName} ${proj.stack.join(' ')} ${pick(proj, 'categoryLabel')}`,
      run: () => {
        const sec = document.getElementById('projetos');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        openProjectModal(proj);
      }
    }));

    const cofreItems = data.cofreLevels.map((lvl) => ({
      group: t('cmdGroupCofre'),
      title: pick(lvl, 'title'),
      sub: pick(lvl, 'mechanic'),
      tag: `LVL ${lvl.level}`,
      keywords: `cofre crackme ${lvl.repo} ${lvl.level} ghidra x64dbg`,
      run: () => {
        renderCofreLevel(lvl.level);
        const sec = document.getElementById('cofre');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }));

    const sectionItems = [
      { id: '#estudio', title: t('navStudio'), tag: '#estudio', keywords: 'estudio studio home' },
      { id: '#projetos', title: t('navProjects'), tag: '#projetos', keywords: 'projetos projects' },
      { id: '#cofre', title: t('navCofre'), tag: '#cofre', keywords: 'cofre crackme reversa' },
      { id: '#radar', title: t('navRadar'), tag: '#radar', keywords: 'radar forks open source' }
    ].map((sec) => ({
      group: t('cmdGroupSections'),
      title: sec.title,
      sub: sec.tag,
      tag: 'GOTO',
      keywords: sec.keywords,
      run: () => {
        const node = document.querySelector(sec.id);
        if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }));

    return [...actions, ...projectItems, ...cofreItems, ...sectionItems];
  }

  let visibleCommands = [];

  function renderPaletteList() {
    if (!cmdList || !cmdInput) return;
    const q = cmdInput.value.trim().toLowerCase();
    const all = buildCommandItems();
    visibleCommands = q
      ? all.filter((item) =>
          `${item.title} ${item.sub} ${item.tag} ${item.keywords}`.toLowerCase().includes(q)
        )
      : all;

    if (state.paletteIndex >= visibleCommands.length) state.paletteIndex = 0;
    cmdList.replaceChildren();

    if (!visibleCommands.length) {
      cmdList.appendChild(el('div', { className: 'palette-empty', text: t('cmdEmpty') }));
      return;
    }

    let lastGroup = '';
    visibleCommands.forEach((item, idx) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        cmdList.appendChild(el('div', { className: 'palette-group-title', text: item.group }));
      }
      const btn = el(
        'button',
        {
          type: 'button',
          role: 'option',
          className: `palette-item${idx === state.paletteIndex ? ' is-active' : ''}`,
          'aria-selected': String(idx === state.paletteIndex)
        },
        [
          el('div', { className: 'palette-item-main' }, [
            el('span', { className: 'palette-item-title', text: item.title }),
            el('span', { className: 'palette-item-sub', text: item.sub })
          ]),
          el('span', { className: 'palette-item-tag', text: item.tag })
        ]
      );
      btn.addEventListener('mouseenter', () => {
        state.paletteIndex = idx;
        cmdList.querySelectorAll('.palette-item').forEach((n, i) => {
          n.classList.toggle('is-active', i === idx);
        });
      });
      btn.addEventListener('click', () => executeCommand(item));
      cmdList.appendChild(btn);
    });
  }

  function openPalette() {
    if (!cmdPalette || !cmdInput) return;
    closeProjectModal();
    state.lastFocusedElement = document.activeElement;
    state.paletteOpen = true;
    state.paletteIndex = 0;
    cmdInput.value = '';
    cmdPalette.hidden = false;
    document.body.style.overflow = 'hidden';
    renderPaletteList();
    cmdInput.focus();
  }

  function closePalette() {
    if (!cmdPalette || cmdPalette.hidden) return;
    state.paletteOpen = false;
    cmdPalette.hidden = true;
    document.body.style.overflow = '';
    if (state.lastFocusedElement && typeof state.lastFocusedElement.focus === 'function') {
      state.lastFocusedElement.focus();
    }
  }

  function executeCommand(item) {
    closePalette();
    if (item && typeof item.run === 'function') {
      item.run();
    }
  }

  if (cmdInput) {
    cmdInput.addEventListener('input', () => {
      state.paletteIndex = 0;
      renderPaletteList();
    });
    cmdInput.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (visibleCommands.length) {
          state.paletteIndex = (state.paletteIndex + 1) % visibleCommands.length;
          renderPaletteList();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (visibleCommands.length) {
          state.paletteIndex = (state.paletteIndex - 1 + visibleCommands.length) % visibleCommands.length;
          renderPaletteList();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (visibleCommands[state.paletteIndex]) {
          executeCommand(visibleCommands[state.paletteIndex]);
        }
      }
    });
  }

  if (cmdPalette) {
    cmdPalette.addEventListener('click', (e) => {
      if (e.target === cmdPalette) closePalette();
    });
  }

  const openPaletteTop = document.getElementById('open-palette-top');
  const openPaletteHero = document.getElementById('open-palette-hero');
  if (openPaletteTop) openPaletteTop.addEventListener('click', openPalette);
  if (openPaletteHero) openPaletteHero.addEventListener('click', openPalette);

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (state.paletteOpen) closePalette();
      else openPalette();
      return;
    }
    if (e.key === 'Escape') {
      closePalette();
      closeProjectModal();
    }
  });

  // =========================================================================
  // 9. Chuva Visual, Troca de Idioma (PT/EN) & Cache de Stats
  // =========================================================================
  const rainController = initRain();
  const toggleAmbientBtn = document.getElementById('toggle-ambient');

  function syncAmbientBtn() {
    if (!toggleAmbientBtn) return;
    toggleAmbientBtn.setAttribute('aria-pressed', String(state.ambientOn));
    const label = toggleAmbientBtn.querySelector('.btn-label');
    if (label) label.textContent = `${t('rainBtn')}: ${state.ambientOn ? t('on') : t('off')}`;
  }

  function toggleAmbientState() {
    state.ambientOn = !state.ambientOn;
    document.body.classList.toggle('ambient-on', state.ambientOn);
    syncAmbientBtn();
    if (rainController) rainController.syncAmbient();
  }

  if (toggleAmbientBtn) toggleAmbientBtn.addEventListener('click', toggleAmbientState);

  function applyLanguage() {
    document.documentElement.lang = state.lang === 'en' ? 'en' : 'pt-BR';
    document.title = t('pageTitle');

    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      if (key) node.textContent = t(key);
    });

    const heroLead = document.getElementById('hero-lead');
    if (heroLead) heroLead.innerHTML = t('heroLeadHtml');

    const cofreLead = document.getElementById('cofre-lead');
    if (cofreLead) cofreLead.innerHTML = t('cofreLeadHtml');

    const syncBadge = document.getElementById('gh-sync-badge');
    if (syncBadge) {
      syncBadge.textContent = `${data.profile.publicRepos} ${t('heroSyncSuffix')} ${data.profile.since}`;
    }

    const searchInput = document.getElementById('project-search');
    if (searchInput) searchInput.placeholder = t('searchPlaceholder');

    if (cmdInput) cmdInput.placeholder = t('cmdPlaceholder');

    const langLabel = document.getElementById('lang-label');
    if (langLabel) langLabel.textContent = state.lang.toUpperCase();

    syncAmbientBtn();
    if (studioApi) {
      studioApi.renderHotspots();
      studioApi.renderEasterEggs();
      studioApi.syncControlLabels();
    }
    renderProjects();
    initCofre();
    initRadar();
  }

  function toggleLanguage() {
    state.lang = state.lang === 'pt' ? 'en' : 'pt';
    try {
      localStorage.setItem('arilsonbc_lang', state.lang);
    } catch {
      // Ignora caso storage esteja bloqueado
    }
    applyLanguage();
  }

  const toggleLangBtn = document.getElementById('toggle-lang');
  if (toggleLangBtn) toggleLangBtn.addEventListener('click', toggleLanguage);

  const curated = new Map(data.projects.map(p => [p.repoName.toLowerCase(), p]));
  let snapshot = {};
  let lastCatalog = '';
  function applyCatalog(stats) {
      const signature = JSON.stringify(stats.repos);
      if (signature === lastCatalog) return;
      if (stats.profile) {
        if (typeof stats.profile.publicRepos === 'number') {
          data.profile.publicRepos = stats.profile.publicRepos;
        }
        if (typeof stats.profile.originalRepos === 'number') {
          data.profile.originalRepos = stats.profile.originalRepos;
          const elOrig = document.getElementById('metric-original');
          if (elOrig) elOrig.textContent = String(stats.profile.originalRepos);
        }
        if (typeof stats.profile.forkRepos === 'number') {
          data.profile.forkRepos = stats.profile.forkRepos;
          const elForks = document.getElementById('metric-forks');
          if (elForks) elForks.textContent = String(stats.profile.forkRepos);
        }
      }
      if (stats.repos && typeof stats.repos === 'object') {
        if (stats.catalogVersion === 1) {
          data.projects = Object.entries(stats.repos).map(([name, r]) => {
            const custom = curated.get(name.toLowerCase());
            const pages = r.pages && name !== 'arilsonbc.github.io' ? 'https://arilsonbc.github.io/' + encodeURIComponent(name) + '/' : '';
            const published = siteUrl(r.homepage) || pages;
            const base = {
              repoName: name, title: name, fork: r.fork,
              githubUrl: 'https://github.com/arilsonbc/' + encodeURIComponent(name),
              category: r.fork ? 'fork' : 'other',
              categoryLabel: r.fork ? 'Fork' : 'Original',
              categoryLabelEn: r.fork ? 'Fork' : 'Original',
              summary: r.description || 'Veja os arquivos do projeto no GitHub.',
              summaryEn: r.description || 'Browse the project files on GitHub.',
              stack: [r.language, ...r.topics.slice(0, 3)].filter(Boolean),
              languages: {},
              highlights: ['Publicado em ' + formatDateLocale(r.created), 'Repositório público de @arilsonbc'],
              highlightsEn: ['Published in ' + formatDateLocale(r.created), 'Public repository of @arilsonbc']
            };
            const project = custom && custom !== pengu && !r.fork ? {...base, ...custom, repoName: name} : base;
            project.created = r.created;
            if (published) project.liveUrl = published;
            return project;
          });
          const duplicate = data.projects.find(p => !p.fork && (p.repoName.toLowerCase() === 'pengugg' || siteUrl(p.liveUrl) === pengu.liveUrl));
          if (duplicate) duplicate.liveUrl = pengu.liveUrl;
          else data.projects.unshift(pengu);
          data.projects.sort((a,b) => (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0)
            || a.repoName.localeCompare(b.repoName));
        }
        data.projects.forEach((proj) => {
          const remote = stats.repos[proj.repoName];
          if (!remote) return;
          if (typeof remote.stars === 'number') proj.stars = remote.stars;
          if (remote.updated) proj.updated = remote.updated;
          if (remote.releaseTag) {
            proj.releaseTag = remote.releaseTag;
            proj.releaseUrl = `https://github.com/arilsonbc/${proj.repoName}/releases/tag/${remote.releaseTag}`;
          }
        });
      }
      renderProjects();
      lastCatalog = signature;
  }

  async function readSnapshot() {
    try {
      const res = await fetch('./stats-cache.json', {cache:'no-cache', signal:AbortSignal.timeout(5000)});
      if (res.ok) {
        const saved = await res.json();
        if (saved.catalogVersion === 1) {
          snapshot = saved.repos;
          if (!receivedLive) applyCatalog(saved);
        }
      }
    } catch { /* O catálogo inicial continua disponível. */ }
  }

  let receivedLive = false, busy = false, timer, lastCheck = 0, retryAfter = 0;
  let checks = 0;
  async function refreshCatalog() {
    if (busy || document.hidden || !navigator.onLine) return;
    clearTimeout(timer);
    const wait = Math.max(retryAfter, lastCheck + 2000) - Date.now();
    if (wait > 0) {
      timer = setTimeout(refreshCatalog, wait);
      return;
    }
    busy = true;
    lastCheck = Date.now();
    let delay = ++checks <= 6 ? 10000 : 75000;
    try {
      const repos = Object.create(null);
      for (let page = 1; ; page++) {
        const res = await fetch(
          'https://api.github.com/users/arilsonbc/repos?type=owner&sort=created&per_page=100&page=' + page,
          {cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(10000)}
        );
        const remaining = Number(res.headers.get('X-RateLimit-Remaining') ?? 60);
        const reset = Number(res.headers.get('X-RateLimit-Reset')) * 1000;
        if (remaining <= 3 || res.status === 429 || res.status === 403) {
          retryAfter = Math.max(reset + 2000, Date.now() + 60000);
        } else if (remaining < 45 || page > 1) {
          delay = Math.max(delay, Math.ceil((reset - Date.now()) * page / (remaining - 3)));
        }
        if (!res.ok) throw new Error('GitHub ' + res.status);
        const batch = await res.json();
        for (const r of batch) {
          if (r.private !== false || r.owner.login.toLowerCase() !== 'arilsonbc') continue;
          repos[r.name] = {
            fork:r.fork, homepage:r.homepage || '', pages:r.has_pages,
            description:r.description || '', language:r.language, topics:r.topics || [],
            created:r.created_at, updated:(r.pushed_at || '').slice(0,10),
            stars:r.stargazers_count
          };
        }
        if (batch.length < 100) break;
      }
      await snapshotReady;
      const list = Object.values(repos);
      if (!list.length) return;
      for (const [name, repo] of Object.entries(repos)) repo.releaseTag = snapshot[name]?.releaseTag || null;
      if (repos['cofre-expert']) {
        repos['cofre-expert'].stars = ['facil','medio','dificil','expert'].reduce(
          (sum, key) => sum + (repos['cofre-' + key]?.stars || 0), 0);
      }
      const forkRepos = list.filter(r => r.fork).length;
      applyCatalog({catalogVersion:1, repos, profile:{
        publicRepos:list.length, originalRepos:list.length - forkRepos, forkRepos
      }});
      receivedLive = true;
    } catch {
      delay = 90000;
      if (!receivedLive) await snapshotReady;
    } finally {
      busy = false;
      if (!document.hidden) timer = setTimeout(refreshCatalog, Math.max(delay, retryAfter - Date.now()));
    }
  }

  // Inicialização
  initStudioStage();
  initFilters();
  applyLanguage();
  const snapshotReady = readSnapshot();
  if (location.protocol.startsWith('http')) {
    refreshCatalog();
    document.addEventListener('visibilitychange', refreshCatalog);
    window.addEventListener('focus', refreshCatalog);
    window.addEventListener('online', refreshCatalog);
  }
})();
