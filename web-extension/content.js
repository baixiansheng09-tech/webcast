(() => {
  if (window.__webcastVideoControllerInstalled) return;
  window.__webcastVideoControllerInstalled = true;
  const extensionAPI = globalThis.browser || globalThis.chrome;
  let videos = [];
  let selectedVideo = null;
  const scan = () => {
    videos = Array.from(document.querySelectorAll('video'));
    if (!videos.includes(selectedVideo)) selectedVideo = videos[0] || null;
    return videos.map((v, i) => ({ index:i, title:v.getAttribute('aria-label') || v.title || document.title || `视频 ${i+1}`, duration:Number.isFinite(v.duration)?v.duration:0, currentTime:Number.isFinite(v.currentTime)?v.currentTime:0, paused:v.paused, rate:v.playbackRate, source:v.currentSrc || v.src || '' }));
  };
  extensionAPI.runtime.onMessage.addListener((m, _s, reply) => {
    const current = scan();
    if (m.type === 'scan') { reply({videos:current, selected:videos.indexOf(selectedVideo)}); return; }
    if (m.type === 'select') { selectedVideo = videos[Math.max(0, Math.min(videos.length-1, Number(m.index)||0))] || null; reply({ok:!!selectedVideo}); return; }
    const v = selectedVideo; if (!v) { reply({ok:false,error:'没有可控制的视频'}); return; }
    if (m.type === 'toggle') v.paused ? v.play().catch(()=>{}) : v.pause();
    if (m.type === 'seek') v.currentTime = Math.max(0, Math.min(Number.isFinite(v.duration)?v.duration:Infinity, v.currentTime + Number(m.seconds || 0)));
    if (m.type === 'seekTo' && Number.isFinite(v.duration)) v.currentTime = v.duration * Math.max(0,Math.min(1,Number(m.fraction)||0));
    if (m.type === 'rate') v.playbackRate = Math.max(0.25,Math.min(4,Number(m.rate)||1));
    reply({ok:true, video:scan().find(x => videos.indexOf(v) === x.index)});
  });
  document.addEventListener('loadedmetadata', scan, true);
  document.addEventListener('durationchange', scan, true);
  document.addEventListener('play', scan, true);
  document.addEventListener('emptied', scan, true);
  scan();
})();
