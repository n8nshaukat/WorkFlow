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
 await run(fx('msproject'),click);
 console.log('MSP:',T().filter(t=>!t.g).map(t=>t.n+' '+t.s+'->'+t.e+(t.m?' (milestone)':'')+' '+(t.p!=null?t.p+'%':'')+' '+(t.st||'')).join(' | '));
 await run(fx('nsd'),click);
 console.log('NSD (end exclusive):',T().map(t=>t.n+' '+t.s+'->'+t.e).join(' | '));
 await run(fx('n'),()=>{ w.eval("mapSet('unscheduledOk',true)"); click(); });
 console.log('Names-only + unscheduled ok:',T().length,'tasks on dates',T().map(t=>t.s).join(','));
 await run(fx('pob'),()=>{ w.eval('mapForceTasks()'); });
 console.log('POB forced as tasks -> staged',g('stagedRows.length'),'| mapping',g('JSON.stringify(mapMapping())'));
 await run(fx('nd_pred'),()=>{ w.eval("mapSet('projectStart','2027-09-01')"); click(); });
 console.log('Duration+preds from 2027-09-01:',T().map(t=>t.n+' '+t.s).join(' | '));
 await run(fx('messy'),()=>{ w.eval("mapSetField(3,'notes')"); click(); });
 await run(fx('messy'));
 console.log('Saved mapping reused:',g('mapState.usedSaved'),'| Owner column ->',g("mapState.colField[3]"));
 console.log('page errors:',errors.length?errors.slice(0,4):'none');
 process.exit(0);
})();
