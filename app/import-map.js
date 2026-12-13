/* ---------- Excel / CSV import through the mapping engine (mapper.js) ----------
   Replaces the old "first sheet, fixed header names" reader. Flow: read file -> find the
   header row -> suggest a column mapping (header names AND values) -> show what the Gantt
   can be built from (task name + any 2 of Start/Finish/Duration) -> stage rows into the same
   review table + commit used by every other import path. Design reference: design/ folder. */
let mapState=null;
const mapEsc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

/* One reader for xlsx/xls (SheetJS) and csv/txt (parsed as text so dd/mm vs mm/dd is never
   silently decided by the spreadsheet library). Returns every sheet as an array of rows. */
async function readTabular(file){
  if(/\.(csv|txt|tsv)$/i.test(file.name)){
    return {wb:null, sheets:[{name:file.name, aoa:Mapper.parseCSV(await file.text())}]};
  }
  if(typeof XLSX==='undefined') throw new Error('xlsx-lib');
  const wb=XLSX.read(new Uint8Array(await file.arrayBuffer()), {type:'array'});
  return {wb, sheets:wb.SheetNames.map(n=>({name:n, aoa:XLSX.utils.sheet_to_json(wb.Sheets[n], {header:1, raw:true, defval:''})}))};
}
function pickTaskSheet(sheets){
  for(let i=0;i<sheets.length;i++){
    try{ const a=Mapper.analyseRows(sheets[i].aoa);
      if(['msproject','primavera','generic'].includes(a.kind.type) && a.mapping.name!=null) return i; }catch(e){}
  }
  return 0;
}
const mapSig=headers=>headers.map(Mapper.norm).join('|');
function mapSavedGet(sig){ try{ const v=localStorage.getItem('workflow_map:'+sig); return v?JSON.parse(v):null; }catch(e){ return null; } }
function mapRemember(){
  if(!mapState||!mapState.remember||mapState.nonTask) return;
  try{ localStorage.setItem('workflow_map:'+mapState.sig, JSON.stringify(mapState.colField)); }catch(e){}
}
function mapReset(){ mapState=null; renderMapPanel(); }
const mapISOToDay=s=>{ const m=String(s||'').match(/^(\d{4})-(\d{2})-(\d{2})/); return m?D(m[1]+'-'+m[2]+'-'+m[3]):null; };

function mapActivateSheet(){
  const sh=mapState.src.sheets[mapState.sheetIdx];
  const a=Mapper.analyseRows(sh.aoa);
  mapState.a=a; mapState.sig=mapSig(a.table.headers);
  mapState.series=a.kind.type==='series'?Mapper.seriesDefaults(a.table):null;
  mapState.forceTasks=false;
  const saved=mapSavedGet(mapState.sig);
  const cf={};
  if(saved){ Object.assign(cf,saved); mapState.usedSaved=true; }
  else{ Object.entries(a.mapping).forEach(([f,ci])=>cf[ci]=f); mapState.usedSaved=false; }
  // every other non-blank column is kept as an opt-in extra (never silently dropped)
  a.table.headers.forEach((h,ci)=>{ if(h && cf[ci]==null) cf[ci]='extra'; });
  mapState.colField=cf;
  const rd=Mapper.readiness(mapMapping());
  mapState.mapOpen=!(rd.gantt==='ready' && !Object.values(a.conf).includes('guess'));
  mapRestage();
}
function mapMapping(){ const m={}; Object.entries(mapState.colField).forEach(([ci,f])=>{ if(f && f!=='extra') m[f]=+ci; }); return m; }

function mapRestage(){
  const a=mapState.a, kind=a.kind.type;
  mapState.nonTask=(kind==='series'||kind==='roster') && !mapState.forceTasks;
  mapState.issues=[]; mapState.orders=null; mapState.working=mapState.working||'auto';
  stagedRows=[]; setExtraFieldDefs([]);
  const wb=mapState.src.wb;
  if(wb && wb.SheetNames.length>1){ const rs=findResourceSheetInWorkbook(wb, mapState.src.sheets[mapState.sheetIdx].name); if(rs) mapState.issues.push({level:'info',msg:'Also found a resource list in sheet "'+rs+'".'}); }
  if(mapState.nonTask){ resolveResources(); renderResMatchTable(); renderReviewTable(); mapStatus(); renderMapPanel(); return; }

  const mapping=mapMapping(), rd=Mapper.readiness(mapping);
  mapState.rd=rd;
  if(rd.name && (rd.gantt!=='blocked' || mapState.unscheduledOk)){
    const opts={ working: mapState.working==='auto'?null:mapState.working==='working' };
    if(rd.needsProjectStart) opts.projectStart=mapISOToDay(mapState.projectStart||iso(TODAY));
    if(mapState.order && mapState.order!=='auto') opts.dateOrder={order:mapState.order, ambiguous:false};
    const b=Mapper.build(a.table, mapping, opts);
    mapState.orders=b.orders; mapState.workingDetected=b.working; mapState.issues=mapState.issues.concat(b.issues.filter(i=>i.level==='info'||!i.row&&i.row!==0));
    const dated=b.tasks.filter(t=>t.start!=null);
    const placeholder=mapISOToDay(mapState.projectStart) ?? (dated.length?Math.min(...dated.map(t=>t.start)):TODAY);
    const extraCols=Object.entries(mapState.colField).filter(([,f])=>f==='extra').map(([ci])=>+ci);
    const rowsOut=[];
    b.tasks.forEach(t=>{
      const src=a.table.rows[t.row], flags=t.flags.slice();
      let start=t.start, end=t.end;
      if(start==null){ start=placeholder; end=placeholder; if(!t.group) flags.push('No dates in the source — placed on '+iso(placeholder)+' as a placeholder; drag it to schedule.'); }
      if(t.pred.some(p=>p.type!=='FS'||p.lag)) flags.push('Link type/lag ('+t.pred.map(p=>p.raw).join(', ')+') is simplified to a plain finish-to-start dependency.');
      const extra={}; extraCols.forEach(ci=>{ const v=src[ci]; if(v!==undefined && String(v).trim()!=='') extra[a.table.headers[ci]]=String(v); });
      const notes=mapping.notes!=null?String(src[mapping.notes]||'').trim():'';
      let status=mapping.status!=null?guessStatus(src[mapping.status]):'upcoming';
      if(t.pct===100) status='done'; else if(t.pct>0 && status==='upcoming') status='progress';
      rowsOut.push({include:true, name:t.name, start, end:end+1, milestone:!!t.milestone, isGroup:!!t.group, level:t.level,
        srcId:t.id, srcPreds:t.pred, pct:t.pct, phaseId:guessPhase(t.phase)||PHASES[0].id, status,
        notes, _baseNotes:notes, flags, _extra:extra, _resourceNamesRaw:t.resources});
    });
    // WBS groups from outline level: nearest preceding group with a lower level; the app allows one level only.
    const stack=[]; let flattened=0;
    rowsOut.forEach(r=>{
      while(stack.length && stack[stack.length-1].level>=r.level) stack.pop();
      if(r.isGroup){ if(stack.length) flattened++; r._parentRow=null; stack.push(r); }
      else r._parentRow=stack.length?stack[stack.length-1]:null;
    });
    if(flattened) mapState.issues.push({level:'info',msg:flattened+' nested group(s) were flattened to one level (WorkFlow supports a single level of grouping).'});
    stagedRows=rowsOut;
    setExtraFieldDefs(extraCols.map(ci=>({key:a.table.headers[ci], label:a.table.headers[ci]})));
  }
  resolveResources(); renderResMatchTable(); renderReviewTable(); mapStatus(); renderMapPanel();
}
function mapStatus(){
  const a=mapState.a, el=byId('importExcelStatus');
  if(mapState.nonTask){ el.textContent=a.kind.type==='series'?'This file looks like tracking data by date, not a task list — see below.':'This file looks like a resource list, not a task list — see below.'; return; }
  const flagged=stagedRows.filter(r=>r.flags&&r.flags.length).length;
  el.textContent=stagedRows.length
    ? `Read "${mapState.src.sheets[mapState.sheetIdx].name}": ${stagedRows.filter(r=>!r.isGroup).length} task(s)${stagedRows.some(r=>r.isGroup)?` in ${stagedRows.filter(r=>r.isGroup).length} group(s)`:''}. Check the mapping and the review list below, then import.`+(flagged?` ⚠ ${flagged} row(s) flagged.`:'')
    : 'Nothing to import yet — see what is missing below.';
}

/* ---------- panel ---------- */
function renderMapPanel(){
  const el=byId('importMapPanel');
  if(!mapState){ el.style.display='none'; el.innerHTML=''; return; }
  el.style.display='block';
  const a=mapState.a, kind=a.kind.type, sheets=mapState.src.sheets;
  let h=`<div class="map-card"><div class="map-head"><span class="map-tag">${mapEsc(a.kind.label)}</span> <span class="dep-note">${mapEsc(mapState.fileName)}</span>`;
  if(sheets.length>1) h+=` <select class="map-sel" onchange="mapSetSheet(+this.value)">${sheets.map((s,i)=>`<option value="${i}"${i===mapState.sheetIdx?' selected':''}>Sheet: ${mapEsc(s.name)}</option>`).join('')}</select>`;
  h+=`</div><div class="dep-note">Header row found on row <b>${a.table.headerRow}</b>${a.table.skippedAbove?` (skipped ${a.table.skippedAbove} title/blank row${a.table.skippedAbove>1?'s':''} above it)`:''} · ${a.table.rows.length} data rows${mapState.usedSaved?' · <b>using the mapping you saved for this layout</b>':''}</div>`;

  if(mapState.nonTask){
    if(kind==='series'){
      h+=serPanelHtml(a);
    } else {
      const r=Mapper.buildRoster(a.table);
      h+=`<div class="map-verdict warn"><b>This looks like a resource list, not tasks</b> — ${r.length} resource(s) with capacity/shift.</div><button class="btn primary small" onclick="mapUseAsRoster()">Add these to the resource list</button> `;
    }
    h+=`<button class="btn ghost small" onclick="mapForceTasks()">Treat as a task list anyway</button></div>`;
    el.innerHTML=h; return;
  }

  const mapping=mapMapping(), rd=mapState.rd||Mapper.readiness(mapping);
  const used=Object.keys(mapping).length;
  const sel=ci=>{ const cur=mapState.colField[ci]||''; return `<select class="map-sel" onchange="mapSetField(${ci},this.value)"><option value="">— ignore —</option>${Mapper.FIELDS.map(f=>`<option value="${f.key}"${cur===f.key?' selected':''}>${mapEsc(f.label)}</option>`).join('')}<option value="extra"${cur==='extra'?' selected':''}>Keep as extra (opt-in note)</option></select>`; };
  h+=`<details class="map-details" ${mapState.mapOpen?'open':''} ontoggle="mapState.mapOpen=this.open"><summary>Map columns <span class="dep-note">— ${used} of ${a.table.headers.filter(Boolean).length} columns used${mapState.usedSaved?'':' (suggested automatically)'}</span></summary>
   <div class="map-scroll"><table class="map-table"><tr><th>Your column</th><th>Sample values</th><th>Maps to</th></tr>`
   +a.table.headers.map((hd,ci)=>{ if(!hd) return ''; const f=mapState.colField[ci], c=(a.mapping[f]===ci&&!mapState.usedSaved)?a.conf[f]:'';
      const samples=a.table.rows.slice(0,3).map(r=>mapEsc(String(r[ci]==null?'':r[ci]).slice(0,20))||'·').join(' | ');
      return `<tr><td><b>${mapEsc(hd)}</b></td><td class="dep-note">${samples}</td><td>${sel(ci)}${c==='guess'?' <span class="map-guess" title="Guessed from the values, not the header name — please check">guessed</span>':''}</td></tr>`; }).join('')
   +`</table></div></details>`;

  const chip=(k,l)=>`<span class="map-chip ${mapping[k]!=null?'on':''}">${mapping[k]!=null?'✓':'○'} ${l}</span>`;
  h+=`<div class="map-ready"><div class="dep-note">Gantt needs <b>Task name</b> + <b>any 2 of 3</b> timing inputs:</div>
   <div class="map-chips">${chip('name','Task name')}<span class="dep-note">+</span>${chip('start','Start')}${chip('end','Finish')}${chip('duration','Duration')}<span class="dep-note">(${rd.n} of 3)</span></div>
   <div class="map-verdict ${rd.gantt==='ready'?'ok':rd.gantt==='partial'?'warn':'bad'}">${{ready:'✓ ',partial:'△ ',blocked:'✕ '}[rd.gantt]}${mapEsc(rd.message)}</div>`;
  rd.derives.forEach(d=>{ h+=`<div class="dep-note">➜ ${mapEsc(d)}</div>`; });
  const ambiguous=mapState.orders&&['start','end'].some(k=>mapState.orders[k]&&mapState.orders[k].ambiguous);
  h+=`<div class="map-opts">`;
  if(rd.needsProjectStart) h+=`<label>Project start <input type="date" value="${mapEsc(mapState.projectStart||iso(TODAY))}" onchange="mapSet('projectStart',this.value)"></label>`;
  if(rd.gantt==='blocked'&&rd.name) h+=`<label><input type="checkbox" ${mapState.unscheduledOk?'checked':''} onchange="mapSet('unscheduledOk',this.checked)"> Import anyway as <b>unscheduled</b> tasks (placed on a placeholder date to drag later)</label>`;
  if(ambiguous) h+=`<label>Dates like 03/04/27 are ambiguous — read as <select class="map-sel" onchange="mapSet('order',this.value)"><option value="auto"${mapState.order==='auto'||!mapState.order?' selected':''}>day/month</option><option value="mdy"${mapState.order==='mdy'?' selected':''}>month/day</option></select></label>`;
  if(rd.dateInputs.includes('duration')) h+=`<label>Durations count <select class="map-sel" onchange="mapSet('working',this.value)"><option value="auto"${mapState.working==='auto'?' selected':''}>auto (${mapState.workingDetected?'working days Mon–Fri':'calendar days'})</option><option value="working"${mapState.working==='working'?' selected':''}>working days</option><option value="calendar"${mapState.working==='calendar'?' selected':''}>calendar days</option></select></label>`;
  h+=`<label><input type="checkbox" ${mapState.remember!==false?'checked':''} onchange="mapState.remember=this.checked"> Remember this mapping for files with these headers</label></div>`;
  h+=`<div class="dep-note">Optional inputs: ${rd.optional.map(o=>`${o.on?'✓':'○'} ${{pred:'Predecessors',resource:'Resources',pct:'Progress/status',level:'WBS/outline',phase:'Phase'}[o.key]}`).join(' · ')} <span class="dep-note">— none required${rd.optional.find(o=>o.key==='pred'&&!o.on)?'; without Predecessors there are no dependency arrows':''}.</span></div>`;
  mapState.issues.filter(i=>i.level==='info'||i.level==='warn').forEach(i=>{ h+=`<div class="dep-note">ℹ ${mapEsc(i.msg)}</div>`; });
  h+=`</div></div>`;
  el.innerHTML=h;
}

/* ---------- handlers ---------- */
function mapSetSheet(i){ mapState.sheetIdx=i; mapActivateSheet(); }
function mapSet(k,v){ mapState[k]=v; mapRestage(); }
function mapForceTasks(){ mapState.forceTasks=true; mapState.mapOpen=true; mapRestage(); }
function mapSetField(ci,f){
  if(f && f!=='extra') Object.keys(mapState.colField).forEach(k=>{ if(mapState.colField[k]===f) mapState.colField[k]='extra'; });
  if(f) mapState.colField[ci]=f; else delete mapState.colField[ci];
  mapState.usedSaved=false; mapRestage();
}
/* ---------- tracking lane import ---------- */
function serBuild(){ const s=mapState.series; return s&&s.valueCol!=null?Mapper.buildSeries(mapState.a.table,s):{points:[],ignored:0,over:0}; }
function serPanelHtml(a){
  const s=mapState.series, cols=Mapper.seriesColumns(a.table);
  if(!s||!cols.length) return `<div class="map-verdict bad">This looks like tracking data by date, but no numeric column was found to track.</div>`;
  const r=serBuild(), existing=LANES.find(l=>l.id===s.laneId);
  const colSel=(key,none)=>`<select class="map-sel" onchange="mapSerSet('${key}',this.value===''?null:+this.value)">${none?'<option value="">— none —</option>':''}${cols.map(c=>`<option value="${c.ci}"${s[key]===c.ci?' selected':''}>${mapEsc(c.header)}</option>`).join('')}</select>`;
  let h=`<div class="map-verdict ok"><b>Tracking data by date</b> — imports into a <b>tracking lane</b> (a value per day with an optional limit that warns, never blocks). It was <b>not</b> read as a resource list.</div><div class="map-opts">
   <label>Lane <select class="map-sel" onchange="mapSerSet('laneId',this.value||null)"><option value="">＋ New lane</option>${LANES.map(l=>`<option value="${mapEsc(l.id)}"${s.laneId===l.id?' selected':''}>${mapEsc(l.name)}</option>`).join('')}</select></label>
   <label>Value column ${colSel('valueCol',false)}</label>`;
  if(!existing) h+=`<label>Name <input type="text" value="${mapEsc(s.name)}" onchange="mapSerSet('name',this.value)" style="width:110px"></label><label>Unit <input type="text" value="${mapEsc(s.unit)}" onchange="mapSerSet('unit',this.value)" style="width:70px"></label>`;
  h+=`<label>Limit <select class="map-sel" onchange="mapSerSet('limitMode',this.value)"><option value="none"${s.limitMode==='none'?' selected':''}>no limit</option><option value="fixed"${s.limitMode==='fixed'?' selected':''}>one fixed number</option><option value="column"${s.limitMode==='column'?' selected':''}>from a column (can change over time)</option></select></label>`;
  if(s.limitMode==='fixed') h+=`<label>Limit value <input type="number" value="${mapEsc(s.limit)}" onchange="mapSerSet('limit',this.value)" style="width:80px"></label>`;
  if(s.limitMode==='column') h+=`<label>Limit column ${colSel('capCol',true)}</label>`;
  h+=`</div><div class="dep-note">${r.points.length} day(s) of data${r.ignored?` · ${r.ignored} non-data row(s) ignored`:''}${s.limitMode!=='none'?` · <b>${r.over}</b> day(s) over the limit (a warning, not a block)`:''}.${existing?' Values on the same dates will be overwritten; other dates are kept.':''}</div>
   <button class="btn primary small" ${r.points.length?'':'disabled'} onclick="mapSerImport()">Import ${r.points.length} day(s) into ${existing?mapEsc(existing.name):'a new lane'}</button> `;
  return h;
}
function mapSerSet(k,v){
  const s=mapState.series; s[k]=v;
  if(k==='laneId'){ const l=LANES.find(x=>x.id===v); if(l){ s.name=l.name; s.unit=l.unit; } }
  if(k==='valueCol'){ const sg=Mapper.suggestSeries(mapState.a.table.headers[v]); if(!LANES.find(x=>x.id===s.laneId)){ s.name=sg.name; s.unit=sg.unit; } }
  if(k==='limitMode' && v==='column' && s.capCol==null){ const c=Mapper.seriesColumns(mapState.a.table).find(c=>c.ci!==s.valueCol); if(c) s.capCol=c.ci; }
  renderMapPanel();
}
function mapSerImport(){
  const s=mapState.series, r=serBuild(); if(!r.points.length) return;
  const proj=project();
  const lane=applyLanePoints(proj,{id:s.laneId,name:(s.name||'Tracked value').trim(),unit:s.unit,fixedLimit:(s.limitMode==='fixed'&&s.limit!==''&&!isNaN(Number(s.limit)))?Number(s.limit):null},r.points);
  closeImportModal && closeImportModal();
  renderAll(); showToast(`✓ ${r.points.length} day(s) imported into lane "${lane.name}"${r.over?` — ⚠ ${r.over} over the limit`:''}.`);
}
function mapUseAsRoster(){
  const r=Mapper.buildRoster(mapState.a.table);
  mergeResourceCandidates(r); resolveResources(); renderResMatchTable();
  showToast(`✓ Found ${r.length} resource${r.length===1?'':'s'} in "${mapState.fileName}" — review them below.`);
}

byId('importExcelFile').addEventListener('change', async e=>{
  const f=e.target.files[0]; if(!f) return;
  try{
    const src=await readTabular(f);
    if(!src.sheets.length || src.sheets.every(s=>!s.aoa.length)) throw new Error('empty');
    mapState={fileName:f.name, src, sheetIdx:pickTaskSheet(src.sheets), working:'auto', order:'auto', projectStart:null, unscheduledOk:false, remember:true};
    mapActivateSheet();
  } catch(err){
    mapState=null; renderMapPanel(); stagedRows=[]; renderReviewTable();
    byId('importExcelStatus').textContent = err.message==='xlsx-lib' ? 'Spreadsheet reader failed to load — check your connection and reload the page.' : 'Could not read that file as a spreadsheet or CSV.';
  }
  e.target.value='';
});
