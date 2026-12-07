(function(){
 'use strict';
 const key='aatrox.pbx.builder.appearance.v1',cookie='aatrox_pbx_builder_theme',root=document.documentElement;
 const valid=v=>v==='light'||v==='dark';
 function read(){
  try{const match=document.cookie.split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='));const value=match?.slice(cookie.length+1);if(valid(value))return value}catch{}
  try{const value=localStorage.getItem(key);if(valid(value))return value}catch{}
  return 'light';
 }
 let theme=read(),button;
 function apply(value){
  theme=valid(value)?value:'light';root.dataset.pbxTheme=theme;
  if(button){button.setAttribute('aria-pressed',String(theme==='dark'));button.querySelector('span').textContent=theme==='dark'?'Light mode':'Dark mode';button.querySelector('svg').innerHTML=theme==='dark'?'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>':'<path d="M20.9 13.35A9 9 0 0 1 10.65 3.1 9 9 0 1 0 20.9 13.35Z"/>'}
 }
 function save(value){
  try{localStorage.setItem(key,value)}catch{}
  try{document.cookie=cookie+'='+value+'; Path=/; Max-Age=31536000; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'')}catch{}
  apply(value);
 }
 apply(theme);
 function mount(){
  if(button)return;
  button=document.createElement('button');button.type='button';button.className='pbx-appearance-toggle';button.setAttribute('aria-label','Dark mode');
  button.innerHTML='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"></svg><span></span>';
  const rail=document.querySelector('.pbx-rail-bottom')||document.querySelector('.pbx-live-rail'),host=rail||document.querySelector('.app-header-actions')||document.querySelector('.app-header')||document.body;
  host.append(button);button.addEventListener('click',()=>save(theme==='dark'?'light':'dark'));apply(read());
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
 window.addEventListener('storage',e=>{if(e.key===key)apply(read())});
 window.addEventListener('focus',()=>apply(read()));
})();
