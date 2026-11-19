/* WebCast V1.0 — app-shell / 交互引擎
   对应 PRD 06–09 与技术设计文档 3.3 / 3.6 / 3.10：首页、浏览、接管播放、
   倍速面板、手势分区、进度记忆、收藏历史、设置与异常降级。 */
(function (global) {
  'use strict';
  const D = global.WebCastDefaults;
  const S = global.WebCastStore;
  const C = global.WebCastConfig;
  const Sniffer = global.WebCastSniffer;
  const P = global.WebCastPlayer;
  const $ = function (id) { return document.getElementById(id); };

  const THEMES = {
    ocean: 'radial-gradient(360px 190px at 28% 22%,rgba(146,67,55,.5),transparent 72%),radial-gradient(300px 200px at 82% 82%,rgba(38,45,78,.6),transparent 75%),linear-gradient(160deg,#1a1420,#0d0e14 70%)',
    lecture: 'radial-gradient(340px 190px at 70% 20%,rgba(76,88,145,.45),transparent 72%),linear-gradient(150deg,#171b2c,#0c0e16 72%)',
    city: 'radial-gradient(340px 190px at 25% 70%,rgba(52,112,120,.45),transparent 72%),linear-gradient(150deg,#16222a,#0c1013 72%)',
    protected: 'radial-gradient(360px 190px at 30% 25%,rgba(120,60,60,.4),transparent 72%),linear-gradient(160deg,#20141a,#0b0b10 72%)',
    article: 'linear-gradient(160deg,#191920,#0e0e12 75%)'
  };

  let currentPage = null, sniffResult = null, currentScreen = 'home';
  let navStack = [], navIndex = -1, rescanTimers = [], continueHidden = false;
  let autoHideTimer = 0, toastTimer = 0, hudTimer = 0, resumeTimer = 0;
  let editingSites = false, sitesDragIndex = -1;
  let videoFilter = 'all', videoListExpanded = false;
  const tap = { count: 0, side: null, timer: 0, combo: 0, lastComboTs: 0 };
  let gesture = null, seekbarDrag = null, backLongTimer = 0;

  /* ============================ 基础工具 ============================ */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    return h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0')
      : String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }
  function toast(text, ms) {
    const t = $('toast'); t.textContent = text; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, ms || 2200);
  }
  function showModal(title, bodyHtml, actions) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = bodyHtml;
    const box = $('modalActions'); box.innerHTML = '';
    (actions || [{ label: '知道了' }]).forEach(function (a) {
      const b = document.createElement('button');
      b.className = a.kind === 'red' ? 'btn-red' : a.kind === 'ghostRed' ? 'btn-red ghost' : 'btn-ghost';
      b.textContent = a.label;
      b.onclick = function () { if (!a.onClick || a.onClick() !== false) closeModal(); };
      box.appendChild(b);
    });
    $('modalMask').hidden = false; $('modal').hidden = false;
  }
  function closeModal() { $('modalMask').hidden = true; $('modal').hidden = true; }
  function openSheet(maskId, sheetId) { $(maskId).hidden = false; $(sheetId).hidden = false; }
  function closeSheet(maskId, sheetId) { $(maskId).hidden = true; $(sheetId).hidden = true; }
  function closeAllSheets() {
    closeSheet('rateMask', 'rateSheet'); closeSheet('moreMask', 'moreSheet');
    closeSheet('historyMask', 'historySheet'); closeSheet('sitesMask', 'sitesSheet');
  }
  function showHud(text) {
    const h = $('gestureHud'); h.textContent = text; h.hidden = false;
    h.style.animation = 'none'; void h.offsetWidth; h.style.animation = '';
    clearTimeout(hudTimer); hudTimer = setTimeout(function () { h.hidden = true; }, 850);
  }

  /* ============================ 路由 ============================ */
  function showScreen(name) {
    currentScreen = name;
    ['home', 'favorites', 'settings', 'browser', 'player'].forEach(function (n) {
      const el = $('screen-' + n); if (el) el.classList.toggle('active', n === name);
    });
    resetAutoHide();
  }
  function syncTabs(tab) {
    document.querySelectorAll('.tabbar .tab').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === tab);
    });
  }
  function openTab(tab) { syncTabs(tab); showScreen(tab); renderFavorites(); renderSettings(); }

  /* ============================ 演示页解析 ============================ */
  function resolvePage(raw) {
    const norm = D.normalizeUrl(raw);
    if (!norm.ok) return { error: norm.reason };
    let hit = Object.values(D.DEMO_PAGES).find(function (p) { return p.url === norm.display; });
    if (!hit) {
      const site = S.getSites().find(function (s) { return s.url && D.normalizeUrl(s.url).display === norm.display; });
      if (site && D.DEMO_PAGES[site.demo]) hit = D.DEMO_PAGES[site.demo];
    }
    if (hit) return { page: hit, norm: norm };
    const base = D.DEMO_PAGES.ep1024;
    const custom = Object.assign({}, base, {
      url: norm.display, host: norm.host, custom: true,
      candidates: base.candidates.map(function (c) {
        return Object.assign({}, c, { url: c.url.replace('m.example.com', norm.host) });
      })
    });
    return { page: custom, norm: norm, mapped: true };
  }
  function openByInput(raw) {
    const query = String(raw || '').trim();
    if (!query) { const e = $('urlError'); e.textContent = '请输入网址或搜索内容'; e.hidden = false; return; }
    const norm = D.normalizeUrl(query);
    if (!norm.ok) {
      const target = 'https://duckduckgo.com/?q=' + encodeURIComponent(query);
      global.open(target, '_blank', 'noopener,noreferrer');
      return;
    }
    const demo = Object.values(D.DEMO_PAGES).find(function (page) { return page.url === norm.display; });
    if (!demo) {
      global.open(norm.url, '_blank', 'noopener,noreferrer');
      return;
    }
    $('urlError').hidden = true;
    openBrowser(demo);
  }

  function openRealBrowser(raw) {
    const value = String(raw || '').trim();
    if (!value) return;
    const normalized = D.normalizeUrl(value);
    const target = normalized.ok ? normalized.url : 'https://duckduckgo.com/?q=' + encodeURIComponent(value);
    const opened = global.open(target, '_blank', 'noopener,noreferrer');
    if (!opened) toast('浏览器拦截了新窗口，请允许此站点打开标签页');
  }

  /* ============================ 首页渲染 ============================ */
  function renderSites() {
    const grid = $('siteGrid'); grid.innerHTML = '';
    const sites = S.getSites();
    sites.forEach(function (site, i) {
      const b = document.createElement('button');
      b.className = 'site-tile' + (site.isAdd ? ' add-tile' : '');
      b.style.background = site.color || 'transparent';
      b.setAttribute('draggable', editingSites && !site.isAdd ? 'true' : 'false');
      b.innerHTML = esc(site.name) + (!site.isAdd ? '<span class="tile-remove">×</span>' : '');
      b.onclick = function (e) {
        if (e.target.classList.contains('tile-remove')) {
          e.stopPropagation(); const list = S.getSites(); list.splice(i, 1); S.setSites(list);
          renderSites(); renderSitesEditor(); return;
        }
        if (site.isAdd) { openSitesEditor(); return; }
        openByInput(site.url || D.DEMO_PAGES.ep1024.url);
      };
      b.querySelector('.tile-remove') && b.querySelector('.tile-remove').addEventListener('click', function (e) {
        e.stopPropagation(); const list = S.getSites(); list.splice(i, 1); S.setSites(list);
        renderSites(); renderSitesEditor();
      });
      b.addEventListener('dragstart', function (e) { sitesDragIndex = i; e.dataTransfer.effectAllowed = 'move'; });
      b.addEventListener('dragover', function (e) { e.preventDefault(); b.classList.add('drag-over'); });
      b.addEventListener('dragleave', function () { b.classList.remove('drag-over'); });
      b.addEventListener('drop', function (e) {
        e.preventDefault(); b.classList.remove('drag-over');
        if (sitesDragIndex < 0 || sitesDragIndex === i) return;
        const list = S.getSites(); const moved = list.splice(sitesDragIndex, 1)[0]; list.splice(i, 0, moved);
        S.setSites(list); sitesDragIndex = -1; renderSites(); renderSitesEditor();
      });
      grid.appendChild(b);
    });
    grid.classList.toggle('editing', editingSites);
    $('editSitesBtn').textContent = editingSites ? '完成' : '编辑';
  }
  function renderContinue() {
    const wrap = $('continueWrap');
    const item = continueHidden ? null : S.getContinueItem();
    if (!item) {
      wrap.innerHTML = '<div class="empty-card">还没有观看记录，打开一个网页开始吧</div>';
      return;
    }
    const pct = Math.min(100, Math.round(item.positionMs / item.durationMs * 100));
    const card = document.createElement('div');
    card.className = 'continue-card';
    card.innerHTML = '<div class="continue-thumb"></div><div class="continue-info">' +
      '<div class="continue-title">' + esc(item.title) + ' · 网页播放</div>' +
      '<div class="continue-time">' + fmt(item.positionMs) + ' / ' + fmt(item.durationMs) + '</div>' +
      '<div class="mini-progress"><i style="width:' + pct + '%"></i></div></div><div class="continue-play">▶</div>';
    card.onclick = function () {
      const page = D.DEMO_PAGES[item.demoId] || D.DEMO_PAGES.ep1024;
      openBrowser(page);
      toast('已找到上次进度，接管后自动续播');
    };
    wrap.innerHTML = ''; wrap.appendChild(card);
  }

  /* ============================ 02 浏览页 ============================ */
  function openBrowser(page) {
    closeAllSheets();
    currentPage = page; sniffResult = null;
    videoFilter = 'all'; videoListExpanded = false;
    Sniffer.newSession();
    clearRescanTimers();
    showScreen('browser');
    const searchInput = $('browserSearchInput');
    if (searchInput) searchInput.value = page.url;
    $('webviewInner').innerHTML = '';
    $('takeoverSlot').innerHTML = '';
    $('webviewLoading').classList.remove('hide');
    $('webviewLoading').hidden = false;
    renderNavButtons();
    if (navIndex < 0 || navStack[navIndex] !== page.url) {
      navStack = navStack.slice(0, navIndex + 1); navStack.push(page.url); navIndex = navStack.length - 1;
    }
    S.recordVisit(page); S.recordEvent('page_open', 'na');
    const delay = S.getSettings().offlineMode ? 260 : 460;
    setTimeout(function () {
      if (currentPage !== page) return;
      try {
        renderWebview(page);
        $('webviewLoading').classList.add('hide');
        setTimeout(function () { $('webviewLoading').hidden = true; }, 320);
        runSniff(page);
      } catch (error) {
        console.error('[WebCast] 浏览页渲染失败', error);
        $('webviewLoading').textContent = '页面加载失败，请刷新重试';
      }
    }, delay);
  }
  function clearRescanTimers() { rescanTimers.forEach(clearTimeout); rescanTimers = []; }

  function renderWebview(page) {
    const heroBg = THEMES[page.theme] || THEMES.ocean;
    const videoHtml = page.media
      ? '<video id="pageVideo" src="' + esc(page.media) + '" autoplay loop muted playsinline></video>' : '';
    const playBtn = page.hasVideo
      ? '<button class="hero-play" id="heroPlay"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5Z"/></svg></button>'
      : '<div class="hero-play" style="border-style:dashed;color:#7c7d86;font-size:11px">图文页</div>';
    const chips = (page.chips || []).map(function (c, i) {
      return '<span class="page-chip' + (page.drm || !page.hasVideo ? ' red' : '') + '">' + esc(c) + '</span>';
    }).join('');
    $('webviewInner').innerHTML =
      '<div class="page-hero' + (page.media ? ' video-hero' : '') + '" style="background:' + heroBg + '">' +
      videoHtml + playBtn + '</div>' +
      '<div class="page-body">' +
      '<h3 class="page-title">' + esc(page.title) + '</h3>' +
      '<div class="page-meta"><span>' + esc(page.host) + '</span><span>·</span>' +
      (page.durationMs ? '<span>' + fmt(page.durationMs) + '</span><span>·</span>' : '') +
      '<span class="sniff-badge" id="sniffBadge"><i></i>正在嗅探媒体源…</span></div>' +
      '<p class="page-desc">' + esc(page.desc) + '</p>' +
      '<div class="page-chips">' + chips + '</div></div>';
    const hp = $('heroPlay');
    if (hp) hp.onclick = function () {
      const v = $('pageVideo');
      if (page.drm) { toast('受版权保护内容，仅在网页内播放'); return; }
      if (!v) { toast('网页内播放（演示）'); return; }
      if (v.paused) { v.play(); toast('网页内播放'); } else { v.pause(); toast('已暂停网页内播放'); }
    };
  }
  function updateSniffBadge(result) {
    const b = $('sniffBadge'); if (!b) return;
    const map = {
      Detected: ['已嗅探到视频', false], NotDetected: ['未发现可接管媒体', true],
      DrBlocked: ['该内容受版权保护', true], WebmFallback: ['WebM 降级网页播放', true]
    };
    const m = map[result.status] || map.NotDetected;
    b.className = 'sniff-badge' + (m[1] ? ' warn' : '');
    b.innerHTML = '<i></i>' + m[0];
  }
  function runSniff(page) {
    sniffResult = Sniffer.scan(page);
    updateSniffBadge(sniffResult);
    renderTakeover(sniffResult);
    if (sniffResult.status === 'NotDetected') {
      // MutationObserver + 首屏后 1s / 3s 静默重扫，不做任何弹窗打扰
      [1000, 3000].forEach(function (d) {
        rescanTimers.push(setTimeout(function () {
          if (currentPage === page && sniffResult && sniffResult.status === 'NotDetected') {
            Sniffer.rescan(); sniffResult = Sniffer.scan(page); updateSniffBadge(sniffResult);
          }
        }, d));
      });
    }
  }
  const VIDEO_KIND_LABEL = { page: '页面内', embed: '内嵌', direct: '直链', mse: 'MSE' };
  const VIDEO_FILTERS = [['all', '全部'], ['page', '页面内'], ['embed', '内嵌'], ['direct', '直链'], ['mse', 'MSE']];

  function videoFormat(c) {
    const s = String(c.mimeType || '') + ' ' + String(c.url || '');
    if (/mpegurl|\.m3u8/i.test(s)) return 'HLS';
    if (/webm/i.test(s)) return 'WebM';
    if (/dash|\.mpd/i.test(s)) return 'DASH';
    return 'MP4';
  }

  // 视频清单：把嗅探到的全部候选（页面内 / 内嵌 iframe / 直链 / MSE）列出来供选择
  function renderTakeover(result) {
    const slot = $('takeoverSlot'); slot.innerHTML = '';
    if (!result) return;
    if (result.status === 'NotDetected') {
      const empty = document.createElement('div');
      empty.className = 'video-empty';
      empty.textContent = '未发现可播放的视频 · 页面内没有 video / m3u8 / mp4 资源';
      slot.appendChild(empty);
      return;
    }

    const all = result.candidates || [];
    const canPlay = result.status === 'Detected';
    const shown = all.filter(function (c) { return videoFilter === 'all' || c.kind === videoFilter; });
    const visible = videoListExpanded ? shown : shown.slice(0, 3);

    const panel = document.createElement('div'); panel.className = 'video-panel';
    const head = document.createElement('div'); head.className = 'video-panel-head';
    head.innerHTML = '<span class="video-panel-title">视频清单</span><span class="video-panel-count">共 ' +
      all.length + ' 个' + (canPlay ? '' : ' · 当前不可接管') + (currentPage && currentPage.custom ? ' · 示例数据' : '') + '</span>';
    panel.appendChild(head);

    const filters = document.createElement('div'); filters.className = 'video-filters';
    VIDEO_FILTERS.forEach(function (f) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'vfilter' + (videoFilter === f[0] ? ' active' : '');
      b.textContent = f[1];
      b.onclick = function () { videoFilter = f[0]; videoListExpanded = false; renderTakeover(result); };
      filters.appendChild(b);
    });
    panel.appendChild(filters);

    const list = document.createElement('div'); list.className = 'video-list';
    if (!visible.length) {
      const e = document.createElement('div'); e.className = 'video-empty small'; e.textContent = '该来源下没有视频';
      list.appendChild(e);
    }
    visible.forEach(function (c) {
      const locked = !!c.locked || !canPlay;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'video-row' + (locked ? ' locked' : '');
      row.innerHTML = '<span class="video-row-main">' +
        '<span class="video-row-title">' + esc(c.title || '未命名视频') + '</span>' +
        '<span class="video-row-meta">' + videoFormat(c) + ' · ' + esc(c.quality || '未知') + ' · ' +
        (VIDEO_KIND_LABEL[c.kind] || '其他') + '</span></span>' +
        '<span class="video-row-state">' + (c.locked ? '不可接管' : (canPlay ? '可播放' : '需网页内播放')) + '</span>';
      row.onclick = function () {
        if (c.locked) { toast(c.lockReason || '该视频受版权保护，仅支持网页内播放'); return; }
        if (!canPlay) { toast(result.reason || '当前环境无法接管该视频'); return; }
        openPlayer(c);
      };
      list.appendChild(row);
    });
    panel.appendChild(list);

    if (shown.length > 3) {
      const more = document.createElement('button');
      more.type = 'button'; more.className = 'video-more';
      more.textContent = videoListExpanded ? '收起' : '展开全部（' + shown.length + '）';
      more.onclick = function () { videoListExpanded = !videoListExpanded; renderTakeover(result); };
      panel.appendChild(more);
    }
    slot.appendChild(panel);
  }
  function renderNavButtons() {
    $('navBackBtn').classList.toggle('disabled', navIndex <= 0);
    $('navForwardBtn').classList.toggle('disabled', navIndex >= navStack.length - 1);
    $('navFavBtn').classList.toggle('faved', !!(currentPage && S.isFavorite(currentPage.url)));
  }
  function navigate(delta) {
    const next = navIndex + delta;
    if (next < 0 || next >= navStack.length) { toast(delta < 0 ? '已经是第一页' : '没有下一页'); return; }
    navIndex = next;
    const r = resolvePage(navStack[next]);
    if (r.page) openBrowser(r.page);
  }

  /* ============================ 03 播放页 ============================ */
  // video 为空时回落到嗅探结果里的默认候选，兼容演示深链
  function openPlayer(video) {
    if (!currentPage || !sniffResult || sniffResult.status !== 'Detected') {
      toast('当前页面没有可接管的媒体源'); return;
    }
    const picked = video || sniffResult.defaultCandidate;
    if (!picked || picked.locked) { toast('该视频源不可接管'); return; }
    // 用选中项覆盖页面级字段：标题、时长、演示媒体都跟随具体视频
    const playPage = Object.assign({}, currentPage, {
      media: picked.playbackMedia || currentPage.media,
      durationMs: picked.durationMs || currentPage.durationMs,
      title: picked.title || currentPage.title,
      candidates: [picked]
    });
    Sniffer.pauseAllVideos();
    const pv = $('pageVideo'); if (pv) pv.pause();
    P.prepare(playPage);
    closeAllSheets();
    showScreen('player');
    $('networkError').hidden = true; $('buffering').hidden = true;
    updatePlayerUI(); renderRateGrid(); updateRateLabels();
    applyLayout();
    if (P.state.hasResume) showResumeToast();
    P.play();
    resetAutoHide();
    S.recordEvent('takeover_success', 'na');
    if (S.getSettings().offlineMode) P.pause();
  }
  function playNativeSelection(item) {
    const media = item && item.url;
    if (!media || !/^https?:\/\//i.test(media)) { toast('该网页视频暂不支持接管，请在原网页播放'); return; }
    const host = (function () { try { return new URL(item.pageURL).host; } catch (e) { return '网页视频'; } })();
    currentPage = { id: 'web-' + host, host: host, url: item.pageURL, title: item.title || '网页视频',
      durationMs: Math.max(0, Number(item.duration) * 1000), media: media, defaultRate: 1, defaultPositionMs: 0 };
    sniffResult = { status: 'Detected', candidates: [{ title: currentPage.title, url: media, playbackMedia: media }], defaultCandidate: { title: currentPage.title, url: media, playbackMedia: media } };
    openPlayer(sniffResult.defaultCandidate);
  }
  function exitPlayer() {
    P.stop(true);
    clearTimeout(resumeTimer); $('resumeToast').hidden = true;
    $('gestureHud').hidden = true; $('seekHud').hidden = true; $('levelHud').hidden = true;
    closeAllSheets();
    document.querySelector('.stage').classList.remove('landscape');
    $('device').classList.remove('landscape');
    $('frameHint').textContent = '390 × 844';
    showScreen('browser');
    renderContinue();
    const pv = $('pageVideo'); if (pv) { const p = pv.play(); if (p && p.catch) p.catch(function () {}); }
  }
  function showResumeToast() {
    const t = $('resumeToast');
    t.innerHTML = '<span>继续上次 ' + fmt(P.state.resumePositionMs) + ' / ' + fmt(P.state.durationMs) + '</span>' +
      '<button id="resumeJump">跳到此处</button>';
    t.hidden = false;
    $('resumeJump').onclick = function () { P.seekTo(P.state.resumePositionMs); t.hidden = true; resetAutoHide(); };
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(function () { t.hidden = true; }, 5000);
  }
  function updatePlayerUI() {
    const s = P.snapshot();
    $('timeNow').textContent = fmt(s.positionMs);
    $('timeTotal').textContent = fmt(s.durationMs);
    const pct = s.durationMs ? (s.positionMs / s.durationMs * 100) : 0;
    $('seekbarFill').style.width = pct + '%';
    $('seekbarKnob').style.left = pct + '%';
    $('playerTitle').textContent = (P.state.page && P.state.page.title) || (currentPage ? currentPage.title : '');
    $('playIcon').hidden = s.playing; $('pauseIcon').hidden = !s.playing;
  }
  function updateRateLabels() {
    const r = P.state.tempRate || P.state.rate;
    const label = (Math.round(r * 100) / 100) + '×';
    $('rateBadge').textContent = label;
    $('sheetCurrentRate').textContent = label;
    $('menuRate').textContent = label;
    renderRateGrid();
  }
  function renderRateGrid() {
    const grid = $('rateGrid'); if (!grid) return;
    grid.innerHTML = '';
    D.RATE_STEPS.forEach(function (r) {
      const b = document.createElement('button');
      b.className = 'rate-chip' + (Math.abs(P.state.rate - r) < 0.001 ? ' active' : '');
      b.textContent = r + '×';
      b.onclick = function () {
        P.setRate(r); updateRateLabels(); toast('播放速度 ' + r + '×'); resetAutoHide();
      };
      grid.appendChild(b);
    });
  }
  function updatePlayIcon() { updatePlayerUI(); }
  function resetAutoHide() {
    if (currentScreen !== 'player') return;
    const c = $('playerControls'); c.classList.remove('hidden');
    clearTimeout(autoHideTimer);
    autoHideTimer = setTimeout(function () { c.classList.add('hidden'); }, 3000);
  }
  function toggleControls() {
    const c = $('playerControls');
    if (c.classList.contains('hidden')) { resetAutoHide(); }
    else { clearTimeout(autoHideTimer); c.classList.add('hidden'); }
  }
  function applyLayout() {
    const s = P.snapshot();
    const stage = document.querySelector('.stage');
    stage.classList.toggle('landscape', s.landscape);
    $('device').classList.toggle('landscape', s.landscape);
    $('frameHint').textContent = s.landscape ? '844 × 390 · 横屏铺满' : '390 × 844';
    $('playerTint').style.opacity = String(0.55 + (1 - s.brightness) * 0.75);
    const v = $('demoVideo');
    if (v) v.style.filter = 'saturate(.72) brightness(' + (0.35 + s.brightness * 0.65).toFixed(2) + ')';
    $('fullscreenBtn').style.color = s.landscape ? '#FF3B30' : '';
  }
  function showNetworkError() {
    if (currentScreen !== 'player') return;
    $('networkError').hidden = false; $('playerControls').classList.remove('hidden');
  }
  function hideNetworkError() { $('networkError').hidden = true; }

  /* ============================ 手势引擎 ============================ */
  function bindGestures() {
    const surface = $('playerSurface');
    surface.addEventListener('pointerdown', function (e) {
      if (currentScreen !== 'player') return;
      if (e.target.closest('button, .seekbar, .seek-bubble, .player-controls, .network-error, .resume-toast')) return;
      const rect = surface.getBoundingClientRect();
      gesture = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false, dir: null, long: false,
        startPos: P.state.positionMs, startVol: P.state.volume, startBright: P.state.brightness,
        rect: rect, rightHalf: e.clientX > rect.left + rect.width / 2 };
      gesture.longTimer = setTimeout(function () {
        if (gesture && !gesture.moved) {
          gesture.long = true; P.setTempRate(2); showHud('2× 加速中');
          S.recordEvent('temp_rate_2x', 'na'); resetAutoHide();
        }
      }, 520);
    });
    window.addEventListener('pointermove', function (e) {
      if (!gesture) return;
      const g = gesture, dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.moved && Math.hypot(dx, dy) > 11) {
        g.moved = true; clearTimeout(g.longTimer);
        g.dir = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
        $('gestureHud').hidden = true;
      }
      if (!g.moved) return;
      if (g.dir === 'h') {
        const ratio = dx / (g.rect.width / 4); // 四分之一屏长 = 全片
        const target = Math.max(0, Math.min(P.state.durationMs, g.startPos + ratio * P.state.durationMs));
        g.dragTarget = target;
        $('seekHud').hidden = false;
        $('seekHudTime').textContent = fmt(target);
        const delta = Math.round((target - g.startPos) / 1000);
        $('seekHudDelta').textContent = (delta >= 0 ? '+' : '') + delta + 's';
      } else {
        const val = Math.max(0, Math.min(1, (g.rightHalf ? g.startVol : g.startBright) - dy / g.rect.height));
        g.dragLevel = val;
        $('levelHud').hidden = false;
        $('levelHudIcon').textContent = g.rightHalf ? '♪' : '☀';
        $('levelHudVal').textContent = Math.round(val * 100) + '%';
        $('levelHudBar').style.width = Math.round(val * 100) + '%';
        if (g.rightHalf) P.setVolume(val); else P.setBrightness(val);
      }
    });
    window.addEventListener('pointerup', function () {
      if (!gesture) return;
      const g = gesture; gesture = null;
      clearTimeout(g.longTimer);
      if (g.long) { P.setTempRate(null); $('gestureHud').hidden = true; resetAutoHide(); return; }
      if (g.moved) {
        if (g.dir === 'h' && g.dragTarget != null) P.seekTo(g.dragTarget);
        $('seekHud').hidden = true; $('levelHud').hidden = true;
        resetAutoHide(); return;
      }
      // 双击分区识别：300ms 内连续双击累加至 20 / 30 秒
      const rect = g.rect, side = g.x < rect.left + rect.width / 2 ? 'left' : 'right';
      const now = Date.now();
      if (tap.count > 0 && now - tap.lastTs < 300 && tap.side === side) tap.count += 1;
      else { tap.count = 1; tap.side = side; }
      tap.lastTs = now;
      clearTimeout(tap.timer);
      tap.timer = setTimeout(function () {
        if (tap.count >= 2) {
          tap.combo = (Date.now() - tap.lastComboTs < 900) ? Math.min(3, tap.combo + 1) : 1;
          tap.lastComboTs = Date.now();
          const step = P.seekStep(), amount = step * tap.combo;
          const sign = tap.side === 'left' ? -1 : 1;
          showHud((sign > 0 ? '+' : '-') + Math.round(amount / 1000) + 's');
          P.seekBy(sign * amount);
          S.recordEvent('double_seek', String(tap.combo));
        } else toggleControls();
        tap.count = 0;
      }, 300);
      resetAutoHide();
    });

    // 进度条：拖动与点击定位，拖动时显示时间气泡与目标时间
    const bar = $('seekbar');
    function seekFromEvent(e) {
      const r = bar.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      return { pct: pct, ms: pct * P.state.durationMs };
    }
    bar.addEventListener('pointerdown', function (e) {
      e.stopPropagation(); if (currentScreen !== 'player') return;
      const v = seekFromEvent(e);
      seekbarDrag = { ms: v.ms };
      $('seekBubble').hidden = false;
      $('seekBubble').style.left = (v.pct * 100) + '%';
      $('seekBubble').textContent = fmt(v.ms);
      resetAutoHide();
    });
    window.addEventListener('pointermove', function (e) {
      if (!seekbarDrag) return;
      const v = seekFromEvent(e); seekbarDrag.ms = v.ms;
      $('seekBubble').style.left = (v.pct * 100) + '%';
      $('seekBubble').textContent = fmt(v.ms);
      $('seekbarFill').style.width = (v.pct * 100) + '%';
      $('seekbarKnob').style.left = (v.pct * 100) + '%';
      $('timeNow').textContent = fmt(v.ms);
    });
    window.addEventListener('pointerup', function () {
      if (!seekbarDrag) return;
      P.seekTo(seekbarDrag.ms); seekbarDrag = null;
      $('seekBubble').hidden = true; resetAutoHide();
    });
  }

  /* ============================ 收藏 / 历史 / 设置 ============================ */
  function renderFavorites() {
    const box = $('favList'); if (!box) return;
    const list = S.getFavorites();
    if (!list.length) {
      box.innerHTML = '<div class="empty-state"><span class="es-icon">☆</span>还没有收藏<br>在浏览页点击底部 ☆ 即可收藏当前页面</div>';
      return;
    }
    const sort = S.getSettings().favSort;
    const sorted = list.slice().sort(function (a, b) {
      return sort === 'name' ? String(a.title).localeCompare(String(b.title), 'zh') : b.createdAt - a.createdAt;
    });
    const groups = {};
    sorted.forEach(function (f) { (groups[f.groupId || '默认分组'] = groups[f.groupId || '默认分组'] || []).push(f); });
    let html = '';
    Object.keys(groups).forEach(function (g) {
      html += '<div class="group-label">' + esc(g) + ' · ' + groups[g].length + '</div>';
      groups[g].forEach(function (f) {
        html += '<div class="list-row" data-open="' + esc(f.urlKey) + '"><div class="lr-thumb"></div>' +
          '<div class="lr-main"><div class="lr-title">' + esc(f.title) + '</div>' +
          '<div class="lr-sub">' + esc(f.host) + ' · ' + new Date(f.createdAt).toLocaleDateString('zh-CN') + '</div></div>' +
          '<button class="lr-del" data-del="' + esc(f.id) + '">×</button></div>';
      });
    });
    box.innerHTML = html;
    box.querySelectorAll('[data-del]').forEach(function (b) {
      b.onclick = function (e) { e.stopPropagation(); S.removeFavorite(b.getAttribute('data-del')); renderFavorites(); toast('已移除收藏'); };
    });
    box.querySelectorAll('[data-open]').forEach(function (r) {
      r.onclick = function () { const p = resolvePage(r.getAttribute('data-open')); if (p.page) openBrowser(p.page); };
    });
  }
  function renderHistory() {
    const box = $('historyBody'); if (!box) return;
    const list = S.getHistory();
    if (!list.length) { box.innerHTML = '<div class="empty-state">暂无浏览历史</div>'; return; }
    const groups = {};
    list.forEach(function (h) { (groups[h.dayBucket] = groups[h.dayBucket] || []).push(h); });
    let html = '';
    Object.keys(groups).forEach(function (d) {
      html += '<div class="group-label">' + esc(d) + '</div>';
      groups[d].forEach(function (h) {
        html += '<div class="list-row" data-open="' + esc(h.urlKey) + '"><div class="lr-thumb"></div>' +
          '<div class="lr-main"><div class="lr-title">' + esc(h.title) + '</div>' +
          '<div class="lr-sub">' + esc(h.urlKey) + '</div></div>' +
          '<button class="lr-del" data-del="' + esc(h.id) + '">×</button></div>';
      });
    });
    box.innerHTML = html;
    box.querySelectorAll('[data-del]').forEach(function (b) {
      b.onclick = function (e) { e.stopPropagation(); S.removeHistory(b.getAttribute('data-del')); renderHistory(); };
    });
    box.querySelectorAll('[data-open]').forEach(function (r) {
      r.onclick = function () { closeSheet('historyMask', 'historySheet'); const p = resolvePage(r.getAttribute('data-open')); if (p.page) openBrowser(p.page); };
    });
  }
  function renderSitesEditor() {
    const box = $('sitesBody'); if (!box) return;
    const sites = S.getSites();
    let html = '';
    sites.filter(function (s) { return !s.isAdd; }).forEach(function (s, i) {
      html += '<div class="list-row" draggable="true" data-index="' + i + '"><div class="lr-thumb" style="background:' + esc(s.color) + '"></div>' +
        '<div class="lr-main"><div class="lr-title">' + esc(s.name) + '</div><div class="lr-sub">' + esc(s.url) + '</div></div>' +
        '<button class="lr-del" data-del="' + i + '">×</button></div>';
    });
    box.innerHTML = html || '<div class="empty-state">还没有站点</div>';
    box.querySelectorAll('[data-del]').forEach(function (b) {
      b.onclick = function (e) { e.stopPropagation(); const list = S.getSites(); list.splice(Number(b.getAttribute('data-del')), 1); S.setSites(list); renderSites(); renderSitesEditor(); };
    });
    let dragFrom = -1;
    box.querySelectorAll('[data-index]').forEach(function (row) {
      row.addEventListener('dragstart', function (e) { dragFrom = Number(row.getAttribute('data-index')); e.dataTransfer.effectAllowed = 'move'; });
      row.addEventListener('dragover', function (e) { e.preventDefault(); row.classList.add('drag-over'); });
      row.addEventListener('dragleave', function () { row.classList.remove('drag-over'); });
      row.addEventListener('drop', function (e) {
        e.preventDefault(); row.classList.remove('drag-over');
        const to = Number(row.getAttribute('data-index'));
        if (dragFrom < 0 || dragFrom === to) return;
        const list = S.getSites(); const moved = list.splice(dragFrom, 1)[0]; list.splice(to, 0, moved);
        S.setSites(list); dragFrom = -1; renderSites(); renderSitesEditor();
      });
    });
  }
  function openSitesEditor() { renderSitesEditor(); openSheet('sitesMask', 'sitesSheet'); }
  function renderSettings() {
    const st = S.getSettings();
    document.querySelectorAll('[data-switch]').forEach(function (b) {
      b.classList.toggle('on', !!st[b.getAttribute('data-switch')]);
    });
    $('uaToggle').textContent = st.ua === 'desktop' ? '桌面' : '移动';
    $('uaDesc').textContent = st.ua === 'desktop' ? '桌面 UA · 应对站点拒绝移动端访问' : '移动 UA · 应对站点拒绝移动端访问';
    $('menuUa').textContent = st.ua === 'desktop' ? '桌面' : '移动';
    $('platformToggle').textContent = st.platform === 'android' ? 'Android' : 'iOS';
    $('historyDesc').textContent = '按天聚合 · 保留最近 200 条 · 当前 ' + S.getHistory().length + ' 条';
    $('configStatus').textContent = C.state.online ? C.state.config.configVersion + ' · 远程配置' : C.state.source;
    $('rulesStatus').textContent = C.state.rules.version + '（' + (C.state.online ? '远程' : '内置') + '）';
  }
  function updateBackendBadge() {
    const b = $('backendBadge');
    b.textContent = C.state.online ? '后端：在线 · /v1/config' : '后端：离线降级';
    b.className = 'badge ' + (C.state.online ? 'badge-online' : 'badge-offline');
    renderSettings();
  }

  /* ============================ 菜单 / 弹窗 ============================ */
  function openBrowserMenu() {
    if (!currentPage) return;
    const ua = S.getSettings().ua;
    showModal('浏览菜单',
      '<p><strong>' + esc(currentPage.url) + '</strong></p>' +
      '<p>会话 ID：' + esc(Sniffer.sessionId) + '</p>' +
      '<p>候选数：' + (sniffResult ? sniffResult.candidates.length : 0) + ' · 嗅探态：' + (sniffResult ? esc(sniffResult.status) : 'Scanning') + '</p>',
      [
        { label: '重新嗅探', onClick: function () { Sniffer.rescan(); if (currentPage) runSniff(currentPage); toast('已强制重扫'); } },
        { label: '切换为' + (ua === 'desktop' ? '移动' : '桌面') + ' UA', onClick: function () {
          S.setSetting('ua', ua === 'desktop' ? 'mobile' : 'desktop'); renderSettings(); toast('UA 已切换'); } },
        { label: '用系统浏览器打开', onClick: function () { toast('已在系统浏览器打开（演示）：' + currentPage.url); } },
        { label: '取消', kind: 'ghost' }
      ]);
  }
  function showCompliance() {
    showModal('使用须知与合规声明', C.getCompliance().contentMd,
      [{ label: '同意并继续', kind: 'red', onClick: function () { S.acceptCompliance(); toast('已记录，可在设置中随时查看'); } }]);
  }
  function showQrScanner() {
    const items = [
      { key: 'ep1024', label: '《深海》第 12 集', sub: 'm.example.com/ep/1024' },
      { key: 'class88', label: '现代物理学导论', sub: 'm.example.com/class/88' },
      { key: 'clip7', label: '城市漫游 · 4K', sub: 'm.example.com/clip/7' }
    ];
    let html = '<p>演示环境不调用摄像头。选择一个模拟扫码结果，或手动粘贴网址：</p>';
    items.forEach(function (i) { html += '<button class="aside-link" style="width:100%;color:#eee;background:#25252c;border-color:#3a3a42" data-qr="' + i.key + '">' + esc(i.label) + '<span>' + esc(i.sub) + '</span></button>'; });
    html += '<input class="modal-input" id="qrInput" placeholder="粘贴扫码得到的网址">';
    showModal('扫码打开', html, [
      { label: '打开输入地址', kind: 'red', onClick: function () {
        const v = $('qrInput') && $('qrInput').value.trim();
        if (v) { closeModal(); openByInput(v); } else toast('请先输入网址'); return false;
      } },
      { label: '取消' }
    ]);
    $('modalBody').querySelectorAll('[data-qr]').forEach(function (b) {
      b.onclick = function () { closeModal(); openBrowser(D.DEMO_PAGES[b.getAttribute('data-qr')]); };
    });
  }
  function showAddSite() {
    showModal('添加常用站点',
      '<p>名称与网址将保存在本地，可拖拽排序。</p>' +
      '<input class="modal-input" id="newSiteName" placeholder="站点名称，例如 哔哩哔哩">' +
      '<input class="modal-input" id="newSiteUrl" placeholder="网址，例如 m.example.com/ep/1024">',
      [
        { label: '添加', kind: 'red', onClick: function () {
          const name = ($('newSiteName').value || '').trim(), url = ($('newSiteUrl').value || '').trim();
          if (!name || !url) { toast('请填写名称与网址'); return false; }
          const norm = D.normalizeUrl(url);
          if (!norm.ok) { toast(norm.reason); return false; }
          const list = S.getSites();
          const addIndex = list.findIndex(function (s) { return s.isAdd; });
          const tile = { id: 's' + Date.now(), name: name, url: norm.display,
            demo: 'ep1024', color: '#243042', groupId: '自定义' };
          if (addIndex >= 0) list.splice(addIndex, 0, tile); else list.push(tile);
          S.setSites(list); renderSites(); renderSitesEditor(); toast('已添加站点');
        } },
        { label: '取消' }
      ]);
  }

  /* ============================ 事件绑定 ============================ */
  function bindEvents() {
    // 首页
    $('urlForm').addEventListener('submit', function (e) { e.preventDefault(); openByInput($('urlInput').value); });
    $('urlInput').addEventListener('input', function () { $('urlError').hidden = true; });
    $('pasteBtn').onclick = async function () {
      try {
        const text = await navigator.clipboard.readText();
        if (text) { $('urlInput').value = text.trim(); toast('已粘贴'); }
        else toast('剪贴板为空，请手动输入');
      } catch (e) { toast('剪贴板不可用，请直接输入网址'); }
    };
    $('scanBtn').onclick = showQrScanner;
    $('editSitesBtn').onclick = function () { editingSites = !editingSites; renderSites(); if (editingSites) openSitesEditor(); };
    $('clearContinueBtn').onclick = function () { continueHidden = !continueHidden; renderContinue(); };
    $('closeSitesBtn').onclick = function () { closeSheet('sitesMask', 'sitesSheet'); editingSites = false; renderSites(); };
    $('sitesMask').onclick = function () { closeSheet('sitesMask', 'sitesSheet'); editingSites = false; renderSites(); };
    $('addSiteBtn').onclick = showAddSite;
    document.querySelectorAll('.tabbar .tab').forEach(function (b) {
      b.onclick = function () { openTab(b.getAttribute('data-tab')); };
    });
    document.querySelectorAll('.aside-link[data-demo]').forEach(function (b) {
      b.onclick = function () { const p = D.DEMO_PAGES[b.getAttribute('data-demo')]; if (p) openBrowser(p); };
    });

    // 浏览页
    $('browserBackBtn').onclick = function () { openTab('home'); renderContinue(); };
    $('browserSearchForm').onsubmit = function (e) {
      e.preventDefault();
      openRealBrowser($('browserSearchInput').value);
    };
    $('browserMoreBtn').onclick = openBrowserMenu;
    $('navMenuBtn').onclick = openBrowserMenu;
    $('navBackBtn').onclick = function () { navigate(-1); };
    $('navBackBtn').addEventListener('pointerdown', function () {
      backLongTimer = setTimeout(function () { renderHistory(); openSheet('historyMask', 'historySheet'); }, 620);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
      $('navBackBtn').addEventListener(ev, function () { clearTimeout(backLongTimer); });
    });
    $('navForwardBtn').onclick = function () { navigate(1); };
    $('navReloadBtn').onclick = function () {
      if (!currentPage) return;
      Sniffer.rescan(); clearRescanTimers();
      $('webviewLoading').hidden = false; $('webviewLoading').classList.remove('hide');
      $('takeoverSlot').innerHTML = '';
      setTimeout(function () { if (currentPage) { $('webviewLoading').classList.add('hide'); runSniff(currentPage); } }, 320);
      toast('已刷新并强制重扫');
    };
    $('navFavBtn').onclick = function () {
      if (!currentPage) return;
      const added = S.toggleFavorite(currentPage);
      renderNavButtons(); renderFavorites(); toast(added ? '已收藏当前页面' : '已取消收藏');
    };
    $('historyMask').onclick = function () { closeSheet('historyMask', 'historySheet'); };
    $('historyBtn').onclick = function () { renderHistory(); openSheet('historyMask', 'historySheet'); };
    $('clearHistoryBtn').onclick = function () { S.clearHistory(); renderHistory(); renderSettings(); toast('浏览历史已清空'); };

    // 播放页控制
    $('playerBackBtn').onclick = exitPlayer;
    $('playPauseBtn').onclick = function () { P.toggle(); resetAutoHide(); };
    $('seekBackBtn').onclick = function () { const s = P.seekStep(); P.seekBy(-s); showHud('-' + s / 1000 + 's'); resetAutoHide(); };
    $('seekFwdBtn').onclick = function () { const s = P.seekStep(); P.seekBy(s); showHud('+' + s / 1000 + 's'); resetAutoHide(); };
    $('rateBadge').onclick = function () { openSheet('rateMask', 'rateSheet'); updateRateLabels(); };
    $('rateMask').onclick = function () { closeSheet('rateMask', 'rateSheet'); };
    $('playerMoreBtn').onclick = function () { openSheet('moreMask', 'moreSheet'); $('menuMute').textContent = P.state.muted ? '开' : '关'; };
    $('moreMask').onclick = function () { closeSheet('moreMask', 'moreSheet'); };
    $('pipBtn').onclick = function () { P.enterPip(true); toast('画中画（演示态）'); resetAutoHide(); };
    $('fullscreenBtn').onclick = function () {
      if (P.state.rotationLocked) { toast('旋转已锁定，保持竖屏铺满'); return; }
      P.enterFullscreen();
      // Android Chrome 可锁定屏幕方向；iOS Safari 不支持，静默降级为 CSS 横屏布局
      try {
        const so = window.screen && window.screen.orientation;
        if (so && typeof so.lock === 'function' && typeof so.unlock === 'function') {
          const r = P.state.landscape ? so.lock('landscape') : so.unlock();
          if (r && typeof r.catch === 'function') r.catch(function () {});
        }
      } catch (e) { /* 不支持方向锁定时忽略 */ }
      const onDevice = window.matchMedia && window.matchMedia('(pointer:coarse)').matches;
      toast(P.state.landscape
        ? (onDevice ? '横屏铺满 · 请横置手机' : '已切换横屏铺满')
        : '已返回竖屏');
      resetAutoHide();
    };
    $('retryBtn').onclick = function () {
      if (S.getSettings().offlineMode) { toast('仍处于模拟断网状态，请在设置中关闭'); return; }
      hideNetworkError(); P.retry();
    };
    document.querySelectorAll('#moreSheet .menu-item').forEach(function (b) {
      b.onclick = function () {
        const action = b.getAttribute('data-menu');
        closeSheet('moreMask', 'moreSheet');
        if (action === 'rate') { openSheet('rateMask', 'rateSheet'); updateRateLabels(); }
        else if (action === 'mute') { P.setMuted(!P.state.muted); toast(P.state.muted ? '已静音' : '已取消静音'); $('menuMute').textContent = P.state.muted ? '开' : '关'; }
        else if (action === 'pip') { P.enterPip(true); toast('画中画（演示态）'); }
        else if (action === 'browser') toast('已在系统浏览器打开（演示）：' + (currentPage ? currentPage.url : ''));
        else if (action === 'ua') {
          const next = S.getSettings().ua === 'desktop' ? 'mobile' : 'desktop';
          S.setSetting('ua', next); renderSettings(); toast('UA 已切换为' + (next === 'desktop' ? '桌面' : '移动'));
        } else if (action === 'clearProgress') {
          if (currentPage) { S.clearProgress(currentPage); P.seekTo(0); toast('本片进度已清除'); }
        }
        resetAutoHide();
      };
    });

    // 设置页
    document.querySelectorAll('[data-switch]').forEach(function (b) {
      b.onclick = function () {
        const key = b.getAttribute('data-switch');
        const val = !S.getSettings()[key];
        S.setSetting(key, val); renderSettings();
        if (key === 'rotationLocked') P.setRotationLocked(val);
        if (key === 'telemetry') { if (val) C.flushTelemetry(); toast(val ? '已开启匿名聚合统计' : '已关闭匿名聚合统计'); }
        if (key === 'offlineMode') {
          if (currentScreen === 'player') {
            if (val) { P.pause(); showNetworkError(); } else { hideNetworkError(); P.play(); }
          }
          toast(val ? '已模拟断网，核心播放使用本地媒体不中断' : '已恢复网络，配置重新拉取');
          if (!val) C.init().then(updateBackendBadge);
        }
        if (key === 'followSystem') toast(val ? '深色模式将跟随系统' : '已固定为深色界面');
      };
    });
    $('uaToggle').onclick = function () {
      const next = S.getSettings().ua === 'desktop' ? 'mobile' : 'desktop';
      S.setSetting('ua', next); renderSettings(); toast('UA 已切换为' + (next === 'desktop' ? '桌面' : '移动'));
    };
    $('platformToggle').onclick = function () {
      const next = S.getSettings().platform === 'ios' ? 'android' : 'ios';
      S.setSetting('platform', next); renderSettings();
      toast('已切换为 ' + (next === 'android' ? 'Android（ExoPlayer 支持 WebM）' : 'iOS（WebM 降级网页播放）'));
      if (currentScreen === 'browser' && currentPage) runSniff(currentPage);
    };
    $('favSortBtn').onclick = function () {
      const next = S.getSettings().favSort === 'name' ? 'time' : 'name';
      S.setSetting('favSort', next); renderFavorites(); toast(next === 'name' ? '按名称排序' : '按时间排序');
    };
    $('complianceBtn').onclick = showCompliance;
    $('clearAllBtn').onclick = function () {
      showModal('清除全部本地数据',
        '<p>将清空浏览历史、收藏、播放进度、站点偏好与远端配置缓存，<strong>内置默认规则会保留</strong>。此操作不可撤销。</p>',
        [
          { label: '确认清除', kind: 'ghostRed', onClick: function () {
            S.clearAll(); renderSites(); renderContinue(); renderFavorites(); renderSettings(); renderNavButtons();
            toast('本地数据已清除'); C.init().then(updateBackendBadge);
          } },
          { label: '取消' }
        ]);
    };
    $('modalMask').onclick = closeModal;

    // 键盘（桌面预览时便于体验）
    window.addEventListener('keydown', function (e) {
      if (currentScreen !== 'player' || !$('modal').hidden) return;
      if (e.key === 'ArrowLeft') { const s = P.seekStep(); P.seekBy(-s); showHud('-' + s / 1000 + 's'); resetAutoHide(); }
      else if (e.key === 'ArrowRight') { const s = P.seekStep(); P.seekBy(s); showHud('+' + s / 1000 + 's'); resetAutoHide(); }
      else if (e.key === ' ') { e.preventDefault(); P.toggle(); resetAutoHide(); }
      else if (e.key === 'Escape') { closeAllSheets(); exitPlayer(); }
    });

    // 桥接：接管前暂停网页内 video / 退出后恢复
    global.addEventListener('webcast:bridge', function (e) {
      const call = e.detail && e.detail.call;
      const v = $('pageVideo'); if (!v) return;
      if (call === 'pauseAllVideos()') v.pause();
      if (call === 'restorePlayback()') { const p = v.play(); if (p && p.catch) p.catch(function () {}); }
    });
    global.addEventListener('webcast:config', updateBackendBadge);
    global.addEventListener('webcast:change', function () { renderContinue(); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && currentScreen === 'player') P.flush();
    });
  }

  function bindPlayerEvents() {
    P.attach($('demoVideo'));
    P.on('tick', updatePlayerUI);
    P.on('seek', updatePlayerUI);
    P.on('state', function (s) { updatePlayIcon(); if (s.error === 'offline') showNetworkError(); else hideNetworkError(); });
    P.on('rate', updateRateLabels);
    P.on('level', applyLayout);
    P.on('layout', applyLayout);
    P.on('offline', showNetworkError);
    P.on('firstFrame', function (d) { S.recordEvent('takeover_start', d.costMs < 400 ? 'lt400ms' : 'gte400ms'); });
    P.on('prepared', updatePlayerUI);
  }

  /* ============================ 启动 ============================ */
  async function init() {
    bindEvents();
    bindPlayerEvents();
    bindGestures();
    renderSites(); renderContinue(); renderFavorites(); renderSettings(); renderRateGrid();
    renderNavButtons();
    updateRateLabels();
    await C.init();
    updateBackendBadge();
    const params = new URLSearchParams(location.search);
    if (params.has('preview')) S.acceptCompliance();
    if (!params.has('preview') && !S.isComplianceAccepted()) setTimeout(showCompliance, 350);
    // 演示直达：?demo=ep1024&screen=player 可一步进入播放页（便于回归与截图）
    if (params.get('demo') && D.DEMO_PAGES[params.get('demo')]) {
      const p = D.DEMO_PAGES[params.get('demo')];
      openBrowser(p);
      if (params.get('screen') === 'player') setTimeout(function () { openPlayer(); }, 1000);
      if (params.get('screen') === 'rate') setTimeout(function () { openPlayer(); setTimeout(function () { openSheet('rateMask', 'rateSheet'); updateRateLabels(); }, 400); }, 1000);
    }
    setInterval(function () { C.flushTelemetry(); }, 30000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  global.WebCastApp = { openBrowser: openBrowser, openPlayer: openPlayer, resolvePage: resolvePage,
    get page() { return currentPage; }, get sniff() { return sniffResult; } };
})(window);
