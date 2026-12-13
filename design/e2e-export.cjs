// Export -> real xlsx bytes -> read back -> import through the real importer. Needs jsdom + xlsx-js-style on NODE_PATH.
const {JSDOM,VirtualConsole}=require('jsdom'); const fs=require('fs'); const XLSXlib=require('xlsx-js-style');
const ROOT='h:/My Drive/Claude Projects/WorkFlow/'; const F=require(ROOT+'design/fixtures.js');
const errors=[]; const vc=new VirtualConsole(); vc.on('jsdomError',e=>errors.push((e.detail&&e.detail.stack||e.message).split('\n')[0])); vc.on('error',m=>errors.push(String(m)));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const html=fs.readFileSync(ROOT+'app/index.html','utf8').replace(/<link[^>]*googleapis[^>]*>/,'').replace(/<script src="https:\/\/cdn[^>]*><\/script>/,'');
 const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc});
 const w=dom.window, g=n=>w.eval(n); w.XLSX=XLSXlib;
 for(const f of ['data.js','app.js','mapper.js','import.js','import-map.js']){ const el=w.document.createElement('script'); el.textContent=fs.readFileSync(ROOT+'app/'+f,'utf8'); w.document.body.appendChild(el); }
 await sleep(300);
 const fx=id=>F.find(f=>f.id===id);
 async function csvImport(f,after){ w.eval('openImportModal()'); w.readTabular=async()=>({wb:null,sheets:[{name:f.filename,aoa:w.Mapper.parseCSV(f.text)}]});
   const inp=w.document.getElementById('importExcelFile'); Object.defineProperty(inp,'files',{value:[{name:f.filename}],configurable:true}); inp.dispatchEvent(new w.Event('change')); await sleep(40); await after(); await sleep(20); }
 await csvImport(fx('msproject'),()=>w.document.getElementById('importConfirm').click());
 await csvImport(fx('beds'),()=>w.eval('mapSerImport()'));
 w.eval("PROJECTS[0].series[LANES[0].id][PROJECTS[0].series[LANES[0].id].__x]=0"); // no-op guard
 const before=JSON.parse(g('JSON.stringify(PROJECTS[0].tasks.filter(t=>!t.group).map(t=>[t.name,iso(t.start),iso(t.end),!!t.milestone]))'));
 const wb=w.eval('buildWorkbook()');
 console.log('sheets:',wb.SheetNames.join(', '));
 const bytes=XLSXlib.write(wb,{bookType:'xlsx',type:'buffer',cellStyles:true});
 fs.writeFileSync(process.env.OUT||'export-test.xlsx',bytes);
 const rb=XLSXlib.read(bytes,{type:'buffer'});
 const t=XLSXlib.utils.sheet_to_json(rb.Sheets['Tasks'],{header:1,raw:true,defval:''});
 console.log('Tasks header:',t[0].join('|'),'| first row start (serial):',t[1][4]);
 // round-trip through the importer
 w.eval('PROJECTS[0].tasks=[]; openImportModal()');
 w.readTabular=async()=>({wb:rb,sheets:rb.SheetNames.map(n=>({name:n,aoa:XLSXlib.utils.sheet_to_json(rb.Sheets[n],{header:1,raw:true,defval:''})}))});
 const inp=w.document.getElementById('importExcelFile'); Object.defineProperty(inp,'files',{value:[{name:'x.xlsx'}],configurable:true}); inp.dispatchEvent(new w.Event('change')); await sleep(60);
 console.log('importer picked sheet:',g('mapState.src.sheets[mapState.sheetIdx].name'),'| kind',g('mapState.a.kind.type'));
 w.document.getElementById('importConfirm').click(); await sleep(30);
 const after=JSON.parse(g('JSON.stringify(PROJECTS[0].tasks.filter(t=>!t.group).map(t=>[t.name,iso(t.start),iso(t.end),!!t.milestone]))'));
 const same=JSON.stringify(before)===JSON.stringify(after);
 console.log('tasks before/after round trip:',before.length,after.length,'identical:',same); if(!same){ console.log(before.slice(0,3),after.slice(0,3)); }
 const ln=rb.Sheets['Tracking lanes']; console.log('lanes sheet header:',XLSXlib.utils.sheet_to_json(ln,{header:1})[0].join('|'));
 console.log('header style present:',!!(XLSXlib.read(bytes,{type:'buffer',cellStyles:true}).Sheets['Tasks'].A1.s));
 console.log('page errors:',errors.length?errors.slice(0,4):'none'); process.exit(0);
})();
