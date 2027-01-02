const q=document.getElementById('q'),tiles=[...document.querySelectorAll('.bookTile')],count=document.getElementById('count'),none=document.getElementById('none');
let seg='All';
function apply(push=true){let n=0;const term=q.value.trim().toLowerCase();
tiles.forEach(t=>{const okSeg=seg==='All'||t.dataset.cat===seg||t.dataset.level===seg;const ok=!term||t.dataset.search.includes(term);t.hidden=!(okSeg&&ok);if(!t.hidden)n++});
count.textContent=n+' ebook'+(n===1?'':'s');none.hidden=n!==0;
const u=new URL(location);term?u.searchParams.set('q',q.value):u.searchParams.delete('q');seg!=='All'?u.searchParams.set('filter',seg):u.searchParams.delete('filter');history.replaceState(null,'',u);
sessionStorage.setItem('ebooks-scroll',scrollY)}
document.querySelectorAll('[data-seg]').forEach(b=>b.onclick=()=>{seg=b.dataset.seg;document.querySelectorAll('[data-seg]').forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-pressed',x===b)});apply()});
q.addEventListener('input',apply);
function clear(){q.value='';document.querySelector('[data-seg="All"]').click()}
document.getElementById('clear').onclick=clear;document.getElementById('clear2').onclick=clear;
const p=new URLSearchParams(location.search);if(p.get('q'))q.value=p.get('q');if(p.get('filter')){const b=document.querySelector(`[data-seg="${p.get('filter')}"]`);if(b)b.click()}else apply();
const saved=+sessionStorage.getItem('ebooks-scroll');if(saved)requestAnimationFrame(()=>scrollTo(0,saved));
addEventListener('scroll',()=>sessionStorage.setItem('ebooks-scroll',scrollY),{passive:true});
