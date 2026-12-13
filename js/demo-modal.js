/* Book a demo popup: desktop hairline-scrollbar guard. If the sheet overflows by 3px or less (subpixel rounding), hide the scrollbar; larger overflow still scrolls. Phone unchanged. */
(function(){
var modal=document.getElementById('demoModal');if(!modal)return;var sheet=modal.querySelector('.modal');if(!sheet)return;
function guard(){sheet.style.overflowY='';if(innerWidth<=640||modal.hidden)return;var d=sheet.scrollHeight-sheet.clientHeight;if(d<=0){sheet.scrollTop=99;d=sheet.scrollTop;sheet.scrollTop=0}if(d>0&&d<=3)sheet.style.overflowY='hidden'}
if(window.MutationObserver)new MutationObserver(function(){if(!modal.hidden)requestAnimationFrame(guard)}).observe(modal,{attributes:true,attributeFilter:['hidden','class']});
addEventListener('resize',function(){setTimeout(guard,0)});
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(guard);
})();
