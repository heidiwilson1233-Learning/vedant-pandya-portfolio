/* Audit fixes 2027-01-02: shared layer over static export. Generator: tools/apply_audit_fixes.py */
(function(){
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const CAT=window.__CATALOG__||[];
/* dedupe nav/footer Ebooks, menu behaviour */
$$('header,footer,nav').forEach(n=>{let seen=false;$$('a',n).forEach(a=>{if(a.textContent.trim()==='Ebooks'){if(seen)a.remove();seen=true}})});
$$('button').forEach(b=>{if(/menu/i.test(b.getAttribute('aria-label')||b.textContent)){b.setAttribute('aria-expanded','false');
 b.addEventListener('click',()=>{const nav=$('header nav')||$('nav');if(nav){const open=nav.classList.toggle('audit-open');b.setAttribute('aria-expanded',open)}});
 b.addEventListener('keydown',e=>{if(e.key==='Escape'){const nav=$('header nav');nav&&nav.classList.remove('audit-open');b.setAttribute('aria-expanded','false');b.focus()}})}});
/* Home copy + Admin out of learner footer */
if(location.pathname.replace(/\/$/,'')==='/workshop'){$$('h1').forEach(h=>{if(/workshop|course|build|learn/i.test(h.textContent))h.textContent='Build a report, dashboard or AI workflow in a live workshop.'});
 $$('footer a').forEach(a=>{if(a.textContent.trim()==='Admin')a.remove()});}
/* Courses catalogue toolbar */
if(/\/workshop\/courses\/?$/.test(location.pathname)){
 const tiles=$$('.courseTile');const prem=new Set(CAT.filter(i=>i.kind==='premium').map(i=>i.slug));
 tiles.forEach(t=>{const a=$('a[href*="/courses/"]',t);const slug=a?a.getAttribute('href').split('/courses/')[1].replace(/\//g,''):'';t.dataset.kind=prem.has(slug)?'premium':'course';t.dataset.search=t.textContent.toLowerCase()});
 const bar=document.createElement('div');bar.className='audit-bar';bar.innerHTML=`<label>Find a course or program <input id="cq" type="search" placeholder="Search courses"></label>
 <div role="group" aria-label="Type">${['All','Courses','Premium programs'].map((x,i)=>`<button type="button" data-k="${['all','course','premium'][i]}" aria-pressed="${i===0}">${x}</button>`).join('')}</div>
 <span id="ccount" role="status"></span><button type="button" id="cclear">Clear filters</button><p id="cnone" hidden>No courses match. <button type="button" onclick="document.getElementById('cclear').click()">Reset</button></p>`;
 const first=tiles[0];first&&first.closest('section,main,div').before(bar);
 let kind='all';const apply=()=>{const q=$('#cq').value.toLowerCase();let n=0;tiles.forEach(t=>{const ok=(kind==='all'||t.dataset.kind===kind)&&(!q||t.dataset.search.includes(q));t.hidden=!ok;if(ok)n++});
  $('#ccount').textContent=n+' results';$('#cnone').hidden=n!==0;const u=new URL(location);q?u.searchParams.set('q',q):u.searchParams.delete('q');kind!=='all'?u.searchParams.set('type',kind):u.searchParams.delete('type');history.replaceState(null,'',u)};
 bar.addEventListener('input',apply);$$('[data-k]',bar).forEach(b=>b.onclick=()=>{kind=b.dataset.k;$$('[data-k]',bar).forEach(x=>x.setAttribute('aria-pressed',x===b));apply()});
 $('#cclear').onclick=()=>{$('#cq').value='';kind='all';apply()};
 const p=new URLSearchParams(location.search);if(p.get('q'))$('#cq').value=p.get('q');if(p.get('type'))kind=p.get('type');apply();
}
/* Ebooks: separate topic/level, one filtered collection */
if(/\/workshop\/ebooks\/?$/.test(location.pathname)){
 const tiles=$$('.bookTile');tiles.forEach(t=>t.style.display='');
 const bar=document.createElement('div');bar.className='audit-bar';
 bar.innerHTML=`<label>Topic <select id="etopic"><option>All</option><option>AI Engineering</option><option>Business</option></select></label>
 <label>Level <select id="elevel"><option>All</option><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></label>`;
 const q=$('#q');q&&q.closest('div,section').after(bar);
 const apply=()=>{const term=(q?q.value:'').trim().toLowerCase(),top=$('#etopic').value,lev=$('#elevel').value;let n=0;
  tiles.forEach(t=>{const ok=(top==='All'||t.dataset.cat===top)&&(lev==='All'||t.dataset.level===lev)&&(!term||(t.dataset.search||t.textContent.toLowerCase()).includes(term));t.hidden=!ok;if(ok)n++});
  const c=$('#count');if(c)c.textContent=n+' ebook'+(n===1?'':'s');const none=$('#none');if(none)none.hidden=n!==0};
 bar.addEventListener('change',apply);q&&q.addEventListener('input',()=>setTimeout(apply,0));
 const p=new URLSearchParams(location.search);if(p.get('filter')){const f=p.get('filter');if(['AI Engineering','Business'].includes(f))$('#etopic').value=f;else $('#elevel').value=f}
 setTimeout(apply,50);
}
/* Reader: emphasis, aria labels */
if(location.pathname.includes('/sample')){
 $$('button').forEach(b=>{const t=b.textContent.trim();if(t==='+'||t==='−'||t==='-')b.setAttribute('aria-label',(t==='+'?'Increase':'Decrease')+' size')});
 $$('main p,main li').forEach(p=>{if(p.textContent.includes('*'))p.innerHTML=p.innerHTML.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/\*([^*]+)\*/g,'<em>$1</em>')});
}
/* Enroll */
if(/\/workshop\/enroll\/?$/.test(location.pathname)){
 const setup=()=>{
  const sel=$$('select').find(s=>[...s.options].some(o=>o.value.includes('/workshop/')));if(!sel||sel.dataset.audit)return false;sel.dataset.audit=1;
  const p=new URLSearchParams(location.search);
  let wanted=p.get('offering')||p.get('course')||'';
  if(!wanted&&p.get('workshop')){const lv=(p.get('level')||'Beginner').toLowerCase();wanted=CAT.find(i=>i.slug===p.get('workshop')&&((i.level||'').toLowerCase()===lv))?.id||p.get('workshop')}
  sel.innerHTML='<option value="">Choose a workshop, course or program</option>'+CAT.map(i=>`<option value="${i.id}">${i.title}${i.hours?' · '+i.hours+' hours':''}${i.fee?' · ₹'+i.fee.toLocaleString('en-IN'):''}</option>`).join('');
  const box=document.createElement('div');box.className='audit-summary';box.setAttribute('role','status');sel.closest('label,div').before(box);
  const show=()=>{const i=CAT.find(x=>x.id===sel.value);
   if(!i){box.innerHTML='<strong>Choose an offering</strong><br>Select a workshop, course or premium program to continue.';return}
   box.innerHTML=`<strong>${i.title}</strong>${i.level?' · '+i.level:''}${i.hours?' · '+i.hours+' hours':''}${i.fee?' · ₹'+i.fee.toLocaleString('en-IN'):''}<br>Join the waitlist — no seat is reserved and no payment is taken. We will email dates and next steps.`;
   const u=new URL(location);u.searchParams.set('offering',i.id);history.replaceState(null,'',u)};
  if(wanted&&CAT.some(i=>i.id===wanted))sel.value=wanted;
  else if(wanted){box.innerHTML='<strong>That offering is unavailable.</strong><br>Please choose another offering below — you have not been registered for anything else.'}
  sel.addEventListener('change',show);if(sel.value)show();
  /* timezone normalise */
  $$('select option').forEach(o=>{if(o.value==='Asia/Calcutta'||o.textContent.includes('Asia/Calcutta')){o.value='Asia/Kolkata';o.textContent='India · IST (UTC+05:30)'}});
  /* schedule retry */
  const scan=()=>{$$('p,div,span').forEach(e=>{if(e.children.length===0&&/Schedule unavailable/.test(e.textContent)&&!e.dataset.retry){e.dataset.retry=1;
   e.textContent='We couldn’t load the dates. Try again or join the waitlist for updates. No seat is reserved.';
   const b=document.createElement('button');b.type='button';b.textContent='Retry';b.onclick=()=>location.reload();e.after(b)}})};
  scan();setInterval(scan,1500);
  /* duplicate + honest preview submit for catalogue items */
  const form=$('form');let sending=false;
  /* Backend-plan contract: POST /workshop/api/registrations with retry key.
     Server derives fee/status; receipt shows the reference. Same key on
     retry, so double-click/timeout can never create a duplicate. */
  let retryKey='rk-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
  form&&form.addEventListener('submit',e=>{
   e.preventDefault();
   if(sending)return;
   if(!sel.value){box.innerHTML='<strong>Please choose an offering first.</strong>';sel.focus();return}
   const fd=new FormData(form);
   const selects=$$('select',form);
   const payload={fullName:fd.get('fullName'),email:fd.get('email'),website:fd.get('website')||'',
    consent:!!fd.get('consent'),offering:sel.value,
    country:selects[1]?selects[1].value:'IN',
    time_zone:selects[2]?selects[2].value:'Asia/Kolkata',
    session_id:selects[3]&&selects[3].value&&selects[3].value!=='wait'?selects[3].value:null,
    retry_key:retryKey,consent_version:'v1',source:'workshop_enroll'};
   const item=CAT.find(x=>x.id===sel.value);
   sending=true;box.innerHTML='<strong>Saving your registration…</strong>';
   fetch('/workshop/api/registrations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
   .then(r=>r.json().then(j=>({ok:r.ok,j})))
   .then(({ok,j})=>{
     sending=false;
     if(ok&&j.ok){
       retryKey='rk-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
       box.innerHTML='<strong>Registration received.</strong><br>'+(item?item.title:sel.value)+
        (j.reference?'<br>Reference: <strong>'+j.reference+'</strong>':'')+
        '<br>Status: '+j.status+(j.status==='waitlisted'?' — no seat is reserved and no payment is taken. We will email dates and next steps.':' — we will email once your seat is confirmed.');
       form.reset();sel.value=item?item.id:'';
     }else{
       box.innerHTML='<strong>'+(j.message||'Unable to save your registration. Please retry.')+'</strong>';
     }
   }).catch(()=>{sending=false;box.innerHTML='<strong>Network error — your details are kept. Press Register again to retry safely (no duplicate will be created).</strong>';});
  });
  return true};
 if(!setup()){const iv=setInterval(()=>{if(setup())clearInterval(iv)},300);setTimeout(()=>clearInterval(iv),8000)}
}

/* Public catalogue loader (backend v2): refresh availability/fee badges
   from /workshop/api/catalogue. Static content is the fallback — on any
   failure nothing is blanked, hidden or removed. */
(function(){
 if(typeof fetch!=='function')return;
 const feeText=o=>{
  if(!o)return '';
  if(o.fee_state==='free'||o.fee_minor===0||o.fee===0)return 'Free';
  const minor=(o.fee_minor!==null&&o.fee_minor!==undefined)?o.fee_minor
    :(o.fee!==null&&o.fee!==undefined?Math.round(o.fee*100):null);
  if(minor===null||minor===undefined||o.fee_state==='announced_later')return '';
  return '₹'+(minor/100).toLocaleString('en-IN')};
 const availText=o=>{
  if(!o)return '';
  const mode=String(o.enrolment_mode||o.availability||o.state||'').toLowerCase();
  if(mode==='waitlist'||mode==='waitlisted')return 'Waitlist open';
  if(mode==='open'||mode==='enrolling'||mode==='published')return 'Enrolling';
  if(mode==='closed')return 'Closed';
  if(mode==='full')return 'Full';
  if(mode==='coming_soon')return 'Coming soon';
  return ''};
 const setText=(el,text)=>{if(el&&text)el.textContent=text};
 fetch('/workshop/api/catalogue',{headers:{'Accept':'application/json'}})
 .then(r=>r.ok?r.json():null)
 .then(j=>{
  const items=j&&Array.isArray(j.offerings)?j.offerings:null;
  if(!items||!items.length)return; /* static fallback stays */
  window.__LIVE_CATALOGUE__=items;
  const byId={},bySlug={};
  items.forEach(o=>{if(o.id)byId[o.id]=o;if(o.slug)bySlug[o.slug]=o});
  /* Keep the embedded catalogue (enroll summary/select) fee-fresh. */
  CAT.forEach(c=>{const live=byId[c.id];if(!live)return;
   if(live.fee_minor!==null&&live.fee_minor!==undefined)c.fee=live.fee_minor/100;
   else if(live.fee!==null&&live.fee!==undefined)c.fee=live.fee;
   if(live.enrolment_mode)c.enrolment_mode=live.enrolment_mode});
  /* Any element explicitly tagged for an offering. */
  $$('[data-offering-id],[data-offering]').forEach(el=>{
   const o=byId[el.dataset.offeringId||el.dataset.offering];if(!o)return;
   setText($('[data-fee],[data-live-fee],.fee-badge,.price-badge',el),feeText(o));
   setText($('[data-availability],[data-live-availability],.availability-badge',el),availText(o));
   if(el.matches('[data-fee],[data-live-fee]'))setText(el,feeText(o));
   if(el.matches('[data-availability],[data-live-availability]'))setText(el,availText(o))});
  /* Course tiles: match by detail-link slug, update badges if present. */
  $$('.courseTile').forEach(t=>{
   const a=$('a[href*="/courses/"]',t);if(!a)return;
   const slug=a.getAttribute('href').split('/courses/')[1].replace(/\//g,'');
   const o=bySlug[slug]||CAT.map(c=>c.slug===slug?byId[c.id]:null).find(Boolean);
   if(!o)return;
   setText($('[data-fee],[data-live-fee],.fee-badge,.price-badge,.fee,.price',t),feeText(o));
   setText($('[data-availability],[data-live-availability],.availability-badge,.availability',t),availText(o))});
  /* Detail / enrol pages: current offering from URL. */
  const params=new URLSearchParams(location.search);
  let current=byId[params.get('offering')||'']||null;
  const detail=location.pathname.match(/\/workshop\/courses\/([^/]+)/);
  if(!current&&detail)current=bySlug[detail[1]]||null;
  if(current){
   $$('[data-fee],[data-live-fee],.fee-badge,.price-badge').forEach(el=>setText(el,feeText(current)));
   $$('[data-availability],[data-live-availability],.availability-badge').forEach(el=>setText(el,availText(current)))}
 })
 .catch(()=>{/* offline / API down: static badges remain, page untouched */});
})();
})();
