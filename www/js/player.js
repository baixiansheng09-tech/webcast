/* WebCast V1.0 — player-core（统一 PlayerProtocol）
   对应技术设计文档 3.5：prepare / play / pause / seek / setRate / setMuted /
   enterFullscreen / enterPip、单一状态流、首帧回调、5 秒进度写入、退出 flush。
   画面使用内置本地演示媒体（<video> loop），播放时间由虚拟时钟驱动，
   以便真实还原 45:30 长视频的 seek、倍速与进度记忆交互，且完全离线可用。 */
(function (global) {
  'use strict';
  const D = global.WebCastDefaults;
  const S = global.WebCastStore;
  const Sniffer = global.WebCastSniffer;

  const listeners = {};
  function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
  function emit(evt, data) { (listeners[evt] || []).forEach(function (fn) { try { fn(data); } catch (e) {} }); }

  const state = {
    idle: true, playing: false, buffering: false,
    positionMs: 0, durationMs: 0, rate: 1.0, tempRate: null,
    muted: false, volume: 0.6, brightness: 0.6,
    landscape: false, rotationLocked: false, pip: false,
    page: null, siteKey: '', startedAt: 0, firstFrameAt: 0,
    error: null
  };

  let video = null, rafId = 0, lastTs = 0, progressTimer = 0, firstFrameTimer = 0;
  let hasFirstFrame = false;

  function effectiveRate() { return state.tempRate || state.rate; }
  function clampPos(ms) { return Math.max(0, Math.min(state.durationMs, ms)); }

  function tick(ts) {
    if (!lastTs) lastTs = ts;
    const delta = Math.min(120, ts - lastTs);
    lastTs = ts;
    if (state.playing && !state.buffering && !state.idle) {
      state.positionMs = clampPos(state.positionMs + delta * effectiveRate());
      if (state.positionMs >= state.durationMs) {
        state.playing = false;
        emit('ended');
      }
      emit('tick', snapshot());
    }
    rafId = requestAnimationFrame(tick);
  }

  function snapshot() {
    return { positionMs: state.positionMs, durationMs: state.durationMs, rate: state.rate,
      tempRate: state.tempRate, playing: state.playing, buffering: state.buffering,
      muted: state.muted, volume: state.volume, brightness: state.brightness,
      landscape: state.landscape, pip: state.pip, error: state.error };
  }

  function writeProgress(force) {
    if (!state.page) return;
    S.saveProgress(state.page, state.positionMs, state.durationMs, state.rate);
    if (force) emit('flush', snapshot());
  }

  function syncVideoPlayback() {
    if (!video) return;
    const r = Math.max(0.25, Math.min(4, effectiveRate()));
    try { video.playbackRate = r; } catch (e) {}
    video.muted = state.muted;
    video.volume = Math.max(0, Math.min(1, state.volume));
    if (state.playing && !state.buffering) {
      const p = video.play();
      if (p && p.catch) p.catch(function () {});
    } else video.pause();
  }

  function prepare(page, opts) {
    const options = opts || {};
    stop(false);
    state.page = page;
    state.siteKey = page.host;
    state.durationMs = page.durationMs || 0;
    state.idle = false;
    state.error = null;
    const pref = S.getPref(page.host);
    const saved = options.resume === false ? null : S.getProgress(page);
    state.positionMs = clampPos(saved ? saved.positionMs : (page.defaultPositionMs || 0));
    state.rate = saved && saved.rate ? saved.rate : (pref.rate || page.defaultRate || 1.0);
    state.volume = pref.volume !== undefined ? pref.volume : 0.6;
    state.muted = !!pref.muted;
    state.rotationLocked = pref.rotationLocked || S.getSettings().rotationLocked;
    state.landscape = false; state.pip = false; state.tempRate = null;
    state.hasResume = !!(saved && saved.positionMs > 0 && saved.positionMs < state.durationMs - 30000);
    state.resumePositionMs = state.positionMs;
    state.startedAt = performance.now();
    state.firstFrameAt = 0; hasFirstFrame = false;

    if (video) {
      video.src = page.media || '';
      video.load();
      if (video.duration && isFinite(video.duration)) {
        try { video.currentTime = (state.positionMs / 1000) % video.duration; } catch (e) {}
      }
    }
    syncVideoPlayback();
    if (!rafId) { lastTs = 0; rafId = requestAnimationFrame(tick); }
    clearInterval(progressTimer);
    progressTimer = setInterval(function () { if (state.playing) writeProgress(false); }, 5000);
    clearTimeout(firstFrameTimer);
    // 预创建播放器 + 预构建媒体源：首帧只做渲染，预算内出画面
    firstFrameTimer = setTimeout(markFirstFrame, 220);
    emit('prepared', snapshot());
    return snapshot();
  }

  function markFirstFrame() {
    if (hasFirstFrame) return;
    hasFirstFrame = true;
    state.firstFrameAt = performance.now();
    const cost = Math.round(state.firstFrameAt - state.startedAt);
    S.recordEvent('first_frame', cost < 400 ? 'lt400ms' : cost < 1000 ? 'lt1s' : 'gte1s');
    emit('firstFrame', { costMs: cost });
  }

  function play() {
    if (state.idle) return;
    if (S.getSettings().offlineMode) { pause(); state.error = 'offline'; emit('offline', snapshot()); return; }
    state.playing = true; state.buffering = false; state.error = null;
    syncVideoPlayback(); emit('state', snapshot());
  }
  function pause() { state.playing = false; syncVideoPlayback(); emit('state', snapshot()); }
  function toggle() { state.playing ? pause() : play(); }

  function seekTo(ms, opts) {
    const next = clampPos(ms);
    const delta = next - state.positionMs;
    state.positionMs = next;
    if (video && video.duration && isFinite(video.duration)) {
      try { video.currentTime = (next / 1000) % video.duration; } catch (e) {}
    }
    emit('seek', Object.assign({ deltaMs: delta }, snapshot()));
    emit('tick', snapshot());
    if (!opts || !opts.silent) writeProgress(false);
  }
  function seekBy(ms) { seekTo(state.positionMs + ms); return Math.round(ms / 1000); }
  function seekStep() { return D.seekStepFor(state.durationMs).stepMs; }

  function setRate(rate) {
    if (D.RATE_STEPS.indexOf(rate) < 0) return;
    state.rate = rate;
    S.setPref(state.siteKey, { rate: rate });
    syncVideoPlayback();
    S.recordEvent('rate_change', String(rate) + 'x');
    emit('rate', snapshot());
  }
  function setTempRate(rate) {
    state.tempRate = rate;
    syncVideoPlayback();
    emit('rate', snapshot());
  }
  function setVolume(v) {
    state.volume = Math.max(0, Math.min(1, v));
    S.setPref(state.siteKey, { volume: state.volume });
    syncVideoPlayback(); emit('level', snapshot());
  }
  function setBrightness(v) {
    state.brightness = Math.max(0.15, Math.min(1, v));
    emit('level', snapshot());
  }
  function setMuted(v) {
    state.muted = !!v; S.setPref(state.siteKey, { muted: state.muted });
    syncVideoPlayback(); emit('level', snapshot());
  }
  function setBuffering(v) {
    state.buffering = !!v; syncVideoPlayback(); emit('state', snapshot());
  }
  function enterFullscreen(v) {
    state.landscape = v === undefined ? !state.landscape : !!v;
    emit('layout', snapshot());
  }
  function setRotationLocked(v) {
    state.rotationLocked = !!v;
    S.setPref(state.siteKey, { rotationLocked: state.rotationLocked });
    S.setSetting('rotationLocked', state.rotationLocked);
    emit('layout', snapshot());
  }
  function enterPip(v) {
    state.pip = v === undefined ? !state.pip : !!v;
    emit('layout', snapshot());
  }

  function retry() {
    if (S.getSettings().offlineMode) { emit('offline', snapshot()); return; }
    state.error = null; state.buffering = true;
    emit('state', snapshot());
    setTimeout(function () { state.buffering = false; play(); }, 420);
  }

  function stop(flush) {
    clearInterval(progressTimer); progressTimer = 0;
    clearTimeout(firstFrameTimer); firstFrameTimer = 0;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    lastTs = 0;
    if (flush !== false && state.page) writeProgress(true);
    if (video) { try { video.pause(); } catch (e) {} }
    state.playing = false; state.idle = true; state.tempRate = null;
    Sniffer.restorePlayback();
    emit('stopped', snapshot());
  }

  function attach(el) {
    video = el;
    if (!video) return;
    video.addEventListener('loadeddata', markFirstFrame);
    video.addEventListener('error', function () { markFirstFrame(); }); // 媒体缺失时仍走虚拟时钟
  }

  global.WebCastPlayer = {
    on: on, attach: attach, prepare: prepare, play: play, pause: pause, toggle: toggle,
    seekTo: seekTo, seekBy: seekBy, seekStep: seekStep, setRate: setRate, setTempRate: setTempRate,
    setVolume: setVolume, setBrightness: setBrightness, setMuted: setMuted, setBuffering: setBuffering,
    enterFullscreen: enterFullscreen, setRotationLocked: setRotationLocked, enterPip: enterPip,
    retry: retry, stop: stop, flush: function () { writeProgress(true); },
    get state() { return state; }, snapshot: snapshot
  };
})(window);
