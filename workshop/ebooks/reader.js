const slug=document.getElementById('reader').dataset.slug,page=document.getElementById('page'),label=document.getElementById('pageLabel'),bar=document.getElementById('progBar');
let screens=[],i=0,font=18,zoom=1;const key='reader-'+slug;
function store(v){try{localStorage.setItem(key,JSON.stringify(v))}catch(e){}}
function load(){try{return JSON.parse(localStorage.getItem(key))}catch(e){return null}}
function show(){page.textContent=i>=screens.length?'End of sample':screens[i];label.textContent='Sample page '+Math.min(i+1,screens.length)+' of '+screens.length;bar.style.width=((Math.min(i+1,screens.length))/screens.length*100)+'%';page.style.fontSize=(font*zoom)+'px';page.scrollTop=0;store({i,font,theme:document.getElementById('reader').className})}
fetch('/workshop/ebooks/data/samples/'+slug+'.json').then(r=>r.json()).then(d=>{screens=d.screens;const s=load();if(s&&s.i>0){document.getElementById('resumeBox').hidden=false;document.getElementById('resume').onclick=()=>{i=s.i;document.getElementById('resumeBox').hidden=true;show()};document.getElementById('restart').onclick=()=>{i=0;document.getElementById('resumeBox').hidden=true;show()}}if(s&&s.theme)document.getElementById('reader').className=s.theme;show()});
document.getElementById('next').onclick=()=>{if(i<screens.length)i++;show()};
document.getElementById('prev').onclick=()=>{if(i>0)i--;show()};
addEventListener('keydown',e=>{if(e.key==='ArrowRight')document.getElementById('next').click();if(e.key==='ArrowLeft')document.getElementById('prev').click();if(e.key==='Escape')location.href='/workshop/ebooks/'+slug+'/'});
let x0=null;page.addEventListener('touchstart',e=>x0=e.touches[0].clientX,{passive:true});page.addEventListener('touchend',e=>{if(x0===null)return;const dx=e.changedTouches[0].clientX-x0;if(dx<-50)document.getElementById('next').click();if(dx>50)document.getElementById('prev').click();x0=null},{passive:true});
document.querySelectorAll('[data-theme]').forEach(b=>b.onclick=()=>{document.getElementById('reader').className=b.dataset.theme==='light'?'':b.dataset.theme;show()});
document.getElementById('fontUp').onclick=()=>{font=Math.min(26,font+2);show()};document.getElementById('fontDown').onclick=()=>{font=Math.max(14,font-2);show()};
document.getElementById('zoomIn').onclick=()=>{zoom=Math.min(1.6,zoom+.1);show()};document.getElementById('zoomOut').onclick=()=>{zoom=Math.max(.8,zoom-.1);show()};
document.getElementById('bookmark').onclick=()=>{store({i,font,bookmark:i});label.textContent+=' · Bookmarked'};
document.getElementById('drawerBtn').onclick=()=>document.getElementById('drawer').hidden=false;
document.getElementById('drawerClose').onclick=()=>document.getElementById('drawer').hidden=true;
