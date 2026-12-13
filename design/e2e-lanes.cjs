// Regression test for the app importer (design/ folder). Needs jsdom (and xlsx@0.18.5 for the xlsx one) installed somewhere:
//   NODE_PATH=<folder containing node_modules> node design/e2e-importer.cjs
const {JSDOM,VirtualConsole}=require('jsdom'); const fs=require('fs');
const ROOT='h:/My Drive/Claude Projects/WorkFlow/';
const F=require(ROOT+'design/fixtures.js');
const errors=[]; const vc=new VirtualConsole(); vc.on('jsdomError',e=>errors.push('jsdomError: '+(e.detail&&e.detail.stack||e.message).split('\n')[0])); vc.on('error',m=>errors.push('console.error: '+m));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const html=fs.readFileSync(ROOT+'app/index.html','utf8').replace(/<link[^>]*googleapis[^>]*>/,'').replace(/<script src="https:\/\/cdnjs[^>]*><\/script>/,'');
 const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc});
 const w=dom.window, g=n=>w.eval(n);
 for(const f of ['data.js','app.js','mapper.js','import.js','import-map.js']){ const el=w.document.createElement('script'); el.textContent=fs.readFileSync(ROOT+'app/'+f,'utf8'); w.document.body.appendChild(el); }
 await sleep(300);
 async function run(fx,fn){ w.eval('openImportModal()'); w.eval('PROJECTS[0].tasks=[]; state.projectId=PROJECTS[0].id;');
   w.readTabular=async()=>({wb:null,sheets:[{name:fx.filename,aoa:w.Mapper.parseCSV(fx.text)}]});
   const inp=w.document.getElementById('importExcelFile'); Object.defineProperty(inp,'files',{value:[{name:fx.filename}],configurable:true});
   inp.dispatchEvent(new w.Event('change')); await sleep(40); if(fn) await fn(); await sleep(20); }
 const T=()=>JSON.parse(g('JSON.stringify(PROJECTS[0].tasks.map(t=>({n:t.name,s:t.start!=null?iso(t.start):null,e:t.end!=null?iso(t.end):null,m:!!t.milestone,g:!!t.group,p:t.pct,st:t.status})))'));
 const click=()=>w.document.getElementById('importConfirm').click();
 const fx=id=>F.find(f=>f.id===id);

 // --- tracking lanes ---
 await run(fx('nsd'),click);   // gives the project a schedule so lane rows render
 const lanes=()=>JSON.parse(g('JSON.stringify(LANES)'));
 await run(fx('beds'),async()=>{ console.log('beds kind:',g('mapState.a.kind.type'),'| series cfg',g('JSON.stringify(mapState.series)')); w.eval('mapSerImport()'); });
 console.log('Lane after beds import:',JSON.stringify(lanes().map(l=>({n:l.name,u:l.unit,lim:l.limit,steps:(l.steps||[]).length}))));
 console.log('days stored:',g('Object.keys(PROJECTS[0].series[LANES[0].id]).length'),'| breaches:',g('laneBreaches(PROJECTS[0],LANES[0]).over.length'));
 await run(fx('pob'),async()=>{ w.eval("mapSerSet('limitMode','fixed'); mapSerSet('limit','4')"); w.eval('mapSerImport()'); });
 console.log('Lanes now:',lanes().map(l=>l.name+' lim='+l.limit).join(' | '));
 w.eval("const ds=Object.keys(PROJECTS[0].series[LANES[0].id]).map(Number); PROJECTS[0].tasks=[{id:'tx',name:'Span',phase:PHASES[0].id,start:Math.min(...ds),end:Math.max(...ds)+1,status:'upcoming',pct:0,preds:[],resources:[],history:[],notes:''}]; state.tab='gantt'; renderAll()");
 console.log('frozen lane rows:',w.document.querySelectorAll('#ganttFrozen .lane-row').length,'| banner:',(w.document.getElementById('pobBanner').textContent||'').slice(0,160));
 w.eval("switchTab('resources')");
 console.log('resource tab lane manager rows:',w.document.querySelectorAll('.lane-mgr-row').length,'| heat cells:',w.document.querySelectorAll('#resContent .heat-cell').length);
 const snap=JSON.parse(g('JSON.stringify(exportSnapshot())'));
 console.log('export has lanes:',snap.lanes.length,'series keys:',Object.keys(snap.projects[0].series||{}).length);
 w.eval('importSnapshot('+JSON.stringify(JSON.stringify(snap))+'?JSON.parse('+JSON.stringify(JSON.stringify(snap))+'):0)');
 console.log('after reimport lanes:',lanes().length);
 console.log('page errors:',errors.length?errors.slice(0,4):'none');
 process.exit(0);
})();
