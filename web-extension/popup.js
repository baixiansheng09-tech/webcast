const $ = id => document.getElementById(id);
const extensionAPI = globalThis.browser || globalThis.chrome;
let tabId;
const fmt = n => { n = Math.max(0,Math.floor(Number(n)||0)); return `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`; };
async function send(type,data={}) { try { return await extensionAPI.tabs.sendMessage(tabId,{type,...data}); } catch { return {}; } }
async function refresh() {
  const result=await send('scan'), select=$('videos'), previous=Number(select.value), list=result.videos||[];
  select.replaceChildren();
  list.forEach((v,i)=>{const o=new Option(`${v.title}${v.duration?` · ${fmt(v.duration)}`:''}`,String(i));select.add(o);});
  if(!list.length){select.add(new Option('当前网页没有 HTML 视频',''));$('toggle').disabled=true;return;}
  $('toggle').disabled=false;
  const index=result.selected>=0?result.selected:Math.min(previous||0,list.length-1); select.value=String(index);
  const v=list[index]; $('toggle').textContent=v.paused?'播放':'暂停'; $('current').textContent=fmt(v.currentTime); $('duration').textContent=fmt(v.duration);
  $('seek').value=v.duration?String(Math.round(v.currentTime/v.duration*1000)):'0';
  if(v.rate) $('rate').value=String(v.rate);
}
(async()=>{
  const [tab]=await extensionAPI.tabs.query({active:true,currentWindow:true});
  if(!tab||!tab.id||!/^https?:/.test(tab.url||'')){ $('host').textContent='此页面不可控制'; $('videos').replaceChildren(new Option('请打开普通网页','')); return; }
  tabId=tab.id; $('host').textContent=new URL(tab.url).hostname;
  try{await extensionAPI.scripting.executeScript({target:{tabId},files:['content.js']});}catch{}
  await refresh();
  setInterval(refresh,1000);
})();
$('search').addEventListener('submit',async e=>{e.preventDefault();const q=$('query').value.trim();if(!q)return;const url=/^https?:\/\//i.test(q)?q:/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(q)?`https://${q}`:`https://duckduckgo.com/?q=${encodeURIComponent(q)}`;await extensionAPI.tabs.update(tabId,{url});window.close();});
$('videos').addEventListener('change',async()=>{await send('select',{index:Number($('videos').value)});await refresh();});
$('toggle').addEventListener('click',async()=>{await send('toggle');await refresh();});
$('back').addEventListener('click',()=>send('seek',{seconds:-10})); $('forward').addEventListener('click',()=>send('seek',{seconds:10}));
$('seek').addEventListener('change',()=>send('seekTo',{fraction:Number($('seek').value)/1000})); $('rate').addEventListener('change',()=>send('rate',{rate:Number($('rate').value)}));
