/* Book a demo popup: desktop hairline-scrollbar guard. If the sheet overflows by 3px or less (subpixel rounding), hide the scrollbar; larger overflow still scrolls. Phone unchanged. */
(function(){
var modal=document.getElementById('demoModal');if(!modal)return;var sheet=modal.querySelector('.modal');if(!sheet)return;
function guard(){sheet.style.overflowY='';if(innerWidth<=640||modal.hidden)return;var d=sheet.scrollHeight-sheet.clientHeight;if(d<=0){sheet.scrollTop=99;d=sheet.scrollTop;sheet.scrollTop=0}if(d>0&&d<=3)sheet.style.overflowY='hidden'}
if(window.MutationObserver)new MutationObserver(function(){if(!modal.hidden)requestAnimationFrame(guard)}).observe(modal,{attributes:true,attributeFilter:['hidden','class']});
addEventListener('resize',function(){setTimeout(guard,0)});
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(guard);
})();

/* Theme: each Book a demo trigger picks the dark or light sheet from where it sits. data-theme="dark|light" on the trigger (or an ancestor) wins; the site header is always dark; otherwise the nearest ancestor with a visible background decides (dark band, data-nav-dark or data-gut=dark gives dark; light or none gives light). Runs in the capture phase, before each page's own open handler. */
(function(){
var modal=document.getElementById('demoModal');if(!modal)return;
var body=document.getElementById('demoBody'),h=modal.querySelector('.modal__head h3'),p=modal.querySelector('.modal__head p');
var pristine=body?body.innerHTML:'',ht=h?h.textContent:'',pt=p?p.textContent:'';
function dark(el){if(el.closest('#nav,.nav,.nav-sheet'))return true;for(var n=el.parentElement;n&&n.nodeType===1;n=n.parentElement){
 var t=n.getAttribute('data-theme');if(t)return t!=='light';
 if(n.id==='nav'||n.classList.contains('nav')||n.classList.contains('nav-sheet'))return true;
 if(n.hasAttribute('data-nav-dark')||n.getAttribute('data-gut')==='dark'||n.classList.contains('on-dark'))return true;
 var m=getComputedStyle(n).backgroundColor.match(/rgba?\(([^)]+)\)/);
 if(m){var v=m[1].split(',').map(parseFloat),a=v.length>3?v[3]:1;if(a>=.5)return (.2126*v[0]+.7152*v[1]+.0722*v[2])/255<.45}
}return false}
document.addEventListener('click',function(e){var t=e.target&&e.target.closest&&e.target.closest('[data-open-demo]');if(!t)return;
 if(modal.dataset.mode==='sample'){delete modal.dataset.mode;if(body)body.innerHTML=pristine;if(h)h.textContent=ht;if(p)p.textContent=pt}
 var own=t.getAttribute('data-theme');modal.classList.toggle('is-light',own?own==='light':!dark(t))},true);
})();
