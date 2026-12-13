// Load demo data via the real button flow and check it renders without errors.
const {JSDOM,VirtualConsole}=require('jsdom'); const fs=require('fs');
const ROOT='h:/My Drive/Claude Projects/WorkFlow/'; const errors=[]; const vc=new VirtualConsole();
vc.on('jsdomError',e=>errors.push((e.detail&&e.detail.stack||e.message).split('\n')[0]));
(async()=>{
 let html=fs.readFileSync(ROOT+'app/index.html','utf8'); html=html.split('\n').filter(l=>!/googleapis|cdn\./.test(l)).join('\n');
 const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc}); const w=dom.window;
 for(const f of ['data.js','app.js','mapper.js','import.js','import-map.js']){ const el=w.document.createElement('script'); el.textContent=fs.readFileSync(ROOT+'app/'+f,'utf8'); w.document.body.appendChild(el); }
 await new Promise(r=>setTimeout(r,300));
 const b=w.document.getElementById('loadDemoBtn'); b.click(); b.click();
 for(const t of ['gantt','resources','network','dashboard','guide']) w.eval(`switchTab('${t}')`);
 console.log('projects:',w.eval('PROJECTS.map(p=>p.name+":"+p.tasks.length).join(" | ")'),'| banner:',w.document.getElementById('pobBanner').className,'| errors:',errors.length?errors:'none'); process.exit(0);
})();
