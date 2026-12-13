// Manual lane entry test (jsdom). NODE_PATH must contain jsdom.
const {JSDOM,VirtualConsole}=require('jsdom'); const fs=require('fs');
const ROOT='h:/My Drive/Claude Projects/WorkFlow/'; const errors=[]; const vc=new VirtualConsole();
vc.on('jsdomError',e=>errors.push((e.detail&&e.detail.stack||e.message).split('\n')[0]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 let html=fs.readFileSync(ROOT+'app/index.html','utf8');
 html=html.split('\n').filter(l=>!/googleapis|cdn\./.test(l)).join('\n');
 const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc}); const w=dom.window,g=n=>w.eval(n);
 for(const f of ['data.js','app.js','mapper.js','import.js','import-map.js']){ const el=w.document.createElement('script'); el.textContent=fs.readFileSync(ROOT+'app/'+f,'utf8'); w.document.body.appendChild(el); }
 await sleep(300); const $=s=>w.document.querySelector(s), $$=s=>[...w.document.querySelectorAll(s)];
 w.eval("switchTab('resources')");
 console.log('empty project: manager shown:',!!$('.lane-mgr'));
 $$('.lane-mgr button').find(b=>b.textContent==='+ New lane').click();
 console.log('lanes:',g('LANES.length'));
 const row=$('.lane-entry'), ins=row.querySelectorAll('input');
 ins[0].value='2027-05-03'; ins[1].value='2027-05-07'; ins[2].value='12';
 [...row.querySelectorAll('button')].find(b=>b.textContent==='Set value').click();
 console.log('days set:',g('Object.keys(PROJECTS[0].series[LANES[0].id]).length'));
 const row2=$('.lane-entry'), i2=row2.querySelectorAll('input'); i2[3].value='2027-05-05'; i2[4].value='10';
 [...row2.querySelectorAll('button')].find(b=>b.textContent==='Change limit from date').click();
 console.log('limit steps:',g('JSON.stringify(LANES[0].steps)'),'| breaches (12 > 10 from 05-05):',g('laneBreaches(PROJECTS[0],LANES[0]).over.length'));
 const row3=$('.lane-entry'), i3=row3.querySelectorAll('input'); i3[0].value='2027-05-03'; i3[1].value='2027-05-04';
 [...row3.querySelectorAll('button')].find(b=>b.textContent==='Clear dates').click();
 console.log('after clear:',g('Object.keys(PROJECTS[0].series[LANES[0].id]).length'),'| errors:',errors.length?errors:'none');
 process.exit(0);
})();
