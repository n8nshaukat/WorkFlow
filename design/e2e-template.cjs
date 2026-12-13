// Blank template: build, check tabs, fill the Tasks tab, import it back. Needs jsdom + xlsx-js-style on NODE_PATH.
const {JSDOM,VirtualConsole}=require('jsdom'); const fs=require('fs'); const X=require('xlsx-js-style');
const ROOT='h:/My Drive/Claude Projects/WorkFlow/'; const errors=[]; const vc=new VirtualConsole(); vc.on('jsdomError',e=>errors.push((e.detail&&e.detail.stack||e.message).split('\n')[0]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 let html=fs.readFileSync(ROOT+'app/index.html','utf8'); html=html.split('\n').filter(l=>!/googleapis|cdn\./.test(l)).join('\n');
 const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc}); const w=dom.window,g=n=>w.eval(n); w.XLSX=X;
 for(const f of ['data.js','app.js','mapper.js','import.js','import-map.js']){ const el=w.document.createElement('script'); el.textContent=fs.readFileSync(ROOT+'app/'+f,'utf8'); w.document.body.appendChild(el); }
 await sleep(300);
 const wb=w.eval('buildWorkbook(true)'); console.log('tabs:',wb.SheetNames.join(', '));
 const bytes=X.write(wb,{bookType:'xlsx',type:'buffer',cellStyles:true}); if(process.env.OUT) fs.writeFileSync(process.env.OUT,bytes);
 const rb=X.read(bytes,{type:'buffer'});
 const rows=n=>X.utils.sheet_to_json(rb.Sheets[n],{header:1,raw:true,defval:''});
 console.log('Tasks rows (header only):',rows('Tasks').length,'| Example rows:',rows('Example').length,'| lanes header:',rows('Tracking lanes')[0].join('|'));
 const imp=async()=>{ w.eval('openImportModal()'); w.readTabular=async()=>({wb:rb,sheets:rb.SheetNames.map(n=>({name:n,aoa:rows(n)}))});
   const inp=w.document.getElementById('importExcelFile'); Object.defineProperty(inp,'files',{value:[{name:'t.xlsx'}],configurable:true}); inp.dispatchEvent(new w.Event('change')); await sleep(60); };
 await imp(); console.log('empty template -> sheet picked:',g('mapState.src.sheets[mapState.sheetIdx].name'),'| staged:',g('stagedRows.length'));
 // user fills in the Tasks tab
 const d=g("D('2027-06-01')")+25569;
 const filled=[rows('Tasks')[0],['','','Dig trench','Task',d,d+3,'','Upcoming','','Digger x2','',''],['','','Lay pipe','Task',d+4,'',3,'Upcoming','','','Dig trench',''],['','','Done','Milestone',d+7,d+7,0,'','','','Lay pipe','']];
 rb.Sheets['Tasks']=X.utils.aoa_to_sheet(filled);
 await imp(); console.log('filled Tasks -> picked:',g('mapState.src.sheets[mapState.sheetIdx].name'),'| staged:',g('stagedRows.length'));
 w.document.getElementById('importConfirm').click(); await sleep(30);
 console.log(JSON.stringify(JSON.parse(g('JSON.stringify(project().tasks.filter(t=>!t.group).map(t=>[t.name,iso(t.start),iso(t.end),!!t.milestone,(t.preds||[]).length]))'))));
 console.log('import-modal template link present:',!!w.document.querySelector('#importModalScrim a[onclick*=doDownloadTemplate]'),'| errors:',errors.length?errors:'none'); process.exit(0);
})();
