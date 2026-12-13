// Regression test for the app importer (design/ folder). Needs jsdom (and xlsx@0.18.5 for the xlsx one) installed somewhere:
//   NODE_PATH=<folder containing node_modules> node design/e2e-xlsx.cjs
const {JSDOM}=require('jsdom'); const fs=require('fs'); const XLSX=require('xlsx');
const ROOT='h:/My Drive/Claude Projects/WorkFlow/'; const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const d=(y,m,dd,h=0)=>new Date(Date.UTC(y,m-1,dd,h));
// Workbook: sheet1 = POB table (first sheet, wrong one), sheet2 = tasks with title rows + real date cells (one with 15:30 time), sheet3 = roster
const wb=XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Effective Date','POB'],[d(2027,3,16,1),42],[d(2027,3,17,10),48],[d(2027,3,18,7),55]],{cellDates:true}),'POB by date');
XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([
  ['Master plan - demo'],[],['Activity','Planned Start','Planned Finish','Duration','Owner'],
  ['Survey',d(2027,3,12),d(2027,3,16),'3d','Alice'],['Foundations',d(2027,3,17,15.5),d(2027,3,30),'10d','Bob'],['Handover',d(2027,4,21),d(2027,4,21),0,'Alice']],{cellDates:true}),'Plan');
XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Resource','Capacity','Shift'],['Alice',2,'Day'],['Bob',4,'Night']]),'Resources');
const buf=XLSX.write(wb,{type:'buffer',bookType:'xlsx',cellDates:true});
(async()=>{
 const html=fs.readFileSync(ROOT+'app/index.html','utf8').replace(/<link[^>]*googleapis[^>]*>/,'').replace(/<script src="https:\/\/cdnjs[^>]*><\/script>/,'');
 const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'dangerously',pretendToBeVisual:true}); const w=dom.window; w.XLSX=XLSX;
 for(const f of ['data.js','app.js','mapper.js','import.js','import-map.js']){ const el=w.document.createElement('script'); el.textContent=fs.readFileSync(ROOT+'app/'+f,'utf8'); w.document.body.appendChild(el); }
 await sleep(300); const g=n=>w.eval(n);
 w.eval('openImportModal()');
 const file={name:'plan.xlsx',arrayBuffer:async()=>buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength)};
 const inp=w.document.getElementById('importExcelFile'); Object.defineProperty(inp,'files',{value:[file],configurable:true});
 inp.dispatchEvent(new w.Event('change')); await sleep(150);
 console.log('sheets:',g('mapState.src.sheets.map(s=>s.name).join(", ")'),'| auto-picked:',g('mapState.src.sheets[mapState.sheetIdx].name'),'| type:',g('mapState.a.kind.type'),'| header row',g('mapState.a.table.headerRow'));
 console.log('mapping:',g('JSON.stringify(Object.fromEntries(Object.entries(mapMapping()).map(([k,ci])=>[k,mapState.a.table.headers[ci]])))'));
 console.log('staged:',g('stagedRows.map(r=>r.name+" "+iso(r.start)+"->"+iso(r.end-1)+(r.milestone?" (milestone)":"")).join(" | ")'));
 console.log('resource roster auto-found on sheet 3:',g('Object.keys(resourceCandidates).join(",")'));
 console.log('panel mentions it:',/Also found a resource list/.test(w.document.getElementById('importMapPanel').innerHTML));
 // user picks the POB sheet instead -> tracking data message, nothing to import
 w.eval('mapSetSheet(0)'); console.log('POB sheet selected -> type',g('mapState.a.kind.type'),'| staged',g('stagedRows.length'));
 process.exit(0);
})();
