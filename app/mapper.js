/* WorkFlow import mapping engine (design prototype).
   Pure functions, no DOM: used by the mockup page and by test-mapper.js (node).
   Goal: take ANY tabular source, find the header, guess a column->field mapping,
   say what the Gantt can/can't do with it, and derive the missing pieces. */
(function(root){
'use strict';

const FIELDS=[
 {key:'name',     label:'Task name',      syn:['task name','activity name','task','activity','name','description','work item','item','title']},
 {key:'id',       label:'ID / Activity ID',syn:['activity id','task id','id','wbs code','wbs','code','no','#','ref']},
 {key:'start',    label:'Start',          kind:'date', syn:['start date','planned start','early start','baseline start','start','begin']},
 {key:'end',      label:'Finish',         kind:'date', syn:['finish date','planned finish','early finish','baseline finish','finish','end date','end','due date','due']},
 {key:'duration', label:'Duration',       kind:'dur',  syn:['original duration','duration','remaining duration','dur','days','length']},
 {key:'pred',     label:'Predecessors',   syn:['predecessors','predecessor','depends on','dependencies','dependency','preds','prerequisite']},
 {key:'resource', label:'Resource',       syn:['resource names','resource name','resource id','resources','resource','assigned to','owner','responsible','crew','team']},
 {key:'pct',      label:'% complete',     syn:['% complete','activity % complete','percent complete','pct complete','progress','% done']},
 {key:'status',   label:'Status',         syn:['status','state']},
 {key:'phase',    label:'Phase',          syn:['phase','stage','category','area']},
 {key:'level',    label:'Outline level',  syn:['outline level','level','indent']},
 {key:'notes',    label:'Notes',          syn:['notes','comments','comment','remarks','note']}
];
const FIELD_BY_KEY=Object.fromEntries(FIELDS.map(f=>[f.key,f]));
const EXTRA_HEAD=['effective date','date','pob','personnel on board','on board','capacity','cap','shift','headcount','qty','quantity'];

function norm(h){ return String(h==null?'':h).toLowerCase().replace(/[^a-z0-9%#]+/g,' ').trim(); }
function headerScore(h,syn){
  if(h===syn) return 1;
  if(syn.length<=3) return 0;
  return (' '+h+' ').includes(' '+syn+' ') ? 0.8 : 0;
}

/* ---------- CSV ---------- */
function parseCSV(text){
  text=String(text).replace(/^﻿/,'');
  const first=text.split(/\r?\n/).find(l=>l.trim())||'';
  const delim=[',',';','\t'].map(d=>[d,(first.match(new RegExp(d==='\t'?'\t':'\\'+d,'g'))||[]).length]).sort((a,b)=>b[1]-a[1])[0][0];
  const rows=[]; let row=[], cell='', q=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(q){ if(c==='"'){ if(text[i+1]==='"'){cell+='"';i++;} else q=false; } else cell+=c; }
    else if(c==='"') q=true;
    else if(c===delim){ row.push(cell); cell=''; }
    else if(c==='\n'||c==='\r'){ if(c==='\r'&&text[i+1]==='\n') i++; row.push(cell); rows.push(row); row=[]; cell=''; }
    else cell+=c;
  }
  if(cell!==''||row.length){ row.push(cell); rows.push(row); }
  return rows;
}

/* ---------- dates / durations / predecessors ---------- */
const MON={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
function dayNum(y,m,d){ if(y<100) y+=2000; const t=Date.UTC(y,m-1,d); const dt=new Date(t);
  return (dt.getUTCMonth()===m-1&&dt.getUTCDate()===d)? Math.round(t/86400000) : null; }
function isoOf(n){ return new Date(n*86400000).toISOString().slice(0,10); }
/* returns {n} or {a,b,y} (ambiguous numeric) or null */
function rawDate(v){
  if(v==null) return null;
  if(typeof v==='number' && v>20000 && v<80000) return {n:Math.floor(v)-25569};
  let s=String(v).trim(); if(!s) return null;
  s=s.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i,'');
  let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if(m){ const n=dayNum(+m[1],+m[2],+m[3]); return n==null?null:{n}; }
  m=s.match(/^(\d{1,2})[-\s\/]([A-Za-z]{3})[a-z]*[-\s\/,]*(\d{2,4})/);
  if(m&&MON[m[2].toLowerCase()]){ const n=dayNum(+m[3],MON[m[2].toLowerCase()],+m[1]); return n==null?null:{n}; }
  m=s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/); if(m) return {a:+m[1],b:+m[2],y:+m[3]};
  return null;
}
/* decide dd/mm vs mm/dd for a whole column */
function detectOrder(values){
  let dmy=false,mdy=false;
  values.forEach(v=>{ const r=rawDate(v); if(r&&r.a!=null){ if(r.a>12) dmy=true; if(r.b>12) mdy=true; } });
  if(dmy&&!mdy) return {order:'dmy',ambiguous:false};
  if(mdy&&!dmy) return {order:'mdy',ambiguous:false};
  if(!dmy&&!mdy) return {order:'dmy',ambiguous:values.some(v=>{const r=rawDate(v);return r&&r.a!=null;})};
  return {order:'dmy',ambiguous:true,conflict:true};
}
function parseDate(v,order){
  const r=rawDate(v); if(!r) return null;
  if(r.n!=null) return r.n;
  return order==='mdy'? dayNum(r.y,r.a,r.b) : dayNum(r.y,r.b,r.a);
}
function isWork(n){ const w=new Date(n*86400000).getUTCDay(); return w!==0&&w!==6; }
function workdaysBetween(s,e){ let c=0; for(let n=s;n<=e;n++) if(isWork(n)) c++; return c; }
function addWorkdays(s,d){ /* last day of a d-working-day task starting on/after s */
  let n=s; while(!isWork(n)) n++; let left=Math.max(d,1)-1; while(left>0){ n++; if(isWork(n)) left--; } return n; }
function parseDuration(v){
  if(v==null||v==='') return null;
  if(typeof v==='number') return v;
  const m=String(v).trim().match(/^(\d+(?:\.\d+)?)\s*(d|day|days|w|wk|wks|week|weeks|h|hr|hrs|hour|hours|mo|month|months)?$/i);
  if(!m) return null; const x=parseFloat(m[1]); const u=(m[2]||'d').toLowerCase();
  if(/^w/.test(u)) return x*7; if(/^h/.test(u)) return Math.ceil(x/8); if(/^mo/.test(u)) return x*30; return x;
}
function parsePreds(v){
  return String(v==null?'':v).split(/[,;]+/).map(t=>t.trim()).filter(Boolean).map(t=>{
    const m=t.match(/^([A-Za-z0-9._\- ]+?)\s*(FS|SS|FF|SF)?\s*([+-]\s*\d+\s*(?:d|day|days|w|wk|wks|week|weeks)?)?$/i);
    if(!m) return {ref:t,type:'FS',lag:0,raw:t};
    let lag=0; if(m[3]){ const k=m[3].replace(/\s/g,''); lag=parseInt(k,10)*(/^[+-]\d+w/i.test(k)?7:1); }
    return {ref:m[1].trim(),type:(m[2]||'FS').toUpperCase(),lag,raw:t};
  });
}
function splitResources(v){
  return String(v==null?'':v).split(/[,;\/]+|\band\b/i).map(s=>s.replace(/\[[^\]]*\]/g,'').trim()).filter(Boolean);
}

/* ---------- header row + automatic mapping ---------- */
function findHeaderRow(rows){
  let best=0,bestScore=-1;
  for(let i=0;i<Math.min(20,rows.length);i++){
    const cells=rows[i].map(norm).filter(Boolean); if(cells.length<2) continue;
    let sc=0; cells.forEach(c=>{
      if(FIELDS.some(f=>f.syn.some(s=>headerScore(c,s)===1))||EXTRA_HEAD.includes(c)) sc++; });
    if(sc>bestScore){ bestScore=sc; best=i; }
  }
  return bestScore>=2?best:0;
}
function colValues(rows,ci){ return rows.map(r=>r[ci]).filter(v=>v!=null&&String(v).trim()!==''); }
function fracParse(vals,fn){ if(!vals.length) return 0; return vals.filter(v=>fn(v)!=null).length/vals.length; }

function autoMap(headers,rows){
  const mapping={}, conf={}, usedCols=new Set();
  const cands=[];
  headers.forEach((h,ci)=>{ const nh=norm(h); if(!nh) return;
    FIELDS.forEach(f=>f.syn.forEach(s=>{ const sc=headerScore(nh,s); if(sc>0) cands.push({f:f.key,ci,sc}); })); });
  cands.sort((a,b)=>b.sc-a.sc);
  cands.forEach(c=>{
    if(mapping[c.f]!=null||usedCols.has(c.ci)) return;
    const vals=colValues(rows,c.ci), kind=FIELD_BY_KEY[c.f].kind;
    if(kind==='date'&&fracParse(vals,v=>parseDate(v,'dmy'))<0.6) return;
    if(kind==='dur'&&fracParse(vals,parseDuration)<0.6) return;
    mapping[c.f]=c.ci; conf[c.f]='auto'; usedCols.add(c.ci);
  });
  // content-based guesses for dates still missing
  const dateCols=headers.map((h,ci)=>ci).filter(ci=>!usedCols.has(ci)&&colValues(rows,ci).length&&fracParse(colValues(rows,ci),v=>parseDate(v,'dmy'))>=0.7);
  ['start','end'].forEach(k=>{ if(mapping[k]==null&&dateCols.length){ const ci=dateCols.shift(); mapping[k]=ci; conf[k]='guess'; usedCols.add(ci);} });
  if(mapping.name==null){
    const ci=headers.map((h,i)=>i).find(i=>!usedCols.has(i)&&colValues(rows,i).length&&fracParse(colValues(rows,i),v=>isNaN(Number(v))?1:null)>0.8&&fracParse(colValues(rows,i),v=>parseDate(v,'dmy'))<0.3);
    if(ci!=null){ mapping.name=ci; conf.name='guess'; usedCols.add(ci); }
  }
  return {mapping,conf};
}

/* ---------- what kind of file is this? ---------- */
function classify(headers,rows){
  const h=headers.map(norm), has=s=>h.includes(s);
  const body=rows;
  const col0=colValues(body,0);
  if(has('activity id')&&(has('original duration')||has('activity name'))) return {type:'primavera',label:'Primavera P6 export'};
  if(has('task name')&&(has('resource names')||has('% complete')||has('outline level')||has('predecessors'))) return {type:'msproject',label:'MS Project export'};
  const nameLike=h.some(x=>FIELD_BY_KEY.name.syn.some(s=>headerScore(x,s)===1));
  const dateFirst=col0.length>2&&fracParse(col0,v=>parseDate(v,'dmy'))>=0.6;
  if(!nameLike&&dateFirst&&headers.length>=2) return {type:'series',label:'Tracking data by date (headcount, beds, hours…)'};
  const capCol=h.some(x=>['capacity','cap','headcount','qty','quantity'].includes(x));
  const resCol=h.some(x=>['resource','name','role','crew','discipline'].includes(x));
  const anyDate=headers.some((_,ci)=>fracParse(colValues(body,ci),v=>parseDate(v,'dmy'))>=0.7);
  if(resCol&&capCol&&!anyDate) return {type:'roster',label:'Resource roster'};
  if(nameLike) return {type:'generic',label:'Task list (generic spreadsheet)'};
  return {type:'unknown',label:'Unrecognised layout'};
}

/* ---------- readiness: what can be produced from the mapped inputs ---------- */
function readiness(mapping){
  const has=k=>mapping[k]!=null;
  const dateInputs=['start','end','duration'].filter(has);
  const n=dateInputs.length;
  const out={name:has('name'),dateInputs,n,gantt:'blocked',message:'',derives:[],needsProjectStart:false,optional:[]};
  if(!out.name){ out.message='No task-name column. Pick the column that names each task.'; }
  else if(n>=2){ out.gantt='ready';
    if(!has('duration')) out.derives.push('Duration will be calculated from Start and Finish.');
    if(!has('end')) out.derives.push('Finish will be calculated from Start + Duration.');
    if(!has('start')) out.derives.push('Start will be calculated back from Finish − Duration.');
    out.message='Two of the three timing inputs are present — the Gantt can be fully produced.'; }
  else if(n===1&&(has('start')||has('end'))){ out.gantt='partial';
    out.message='Only one date. Tasks will appear as 1-day bars/milestones on that date — add Duration or the other date for real lengths.'; }
  else if(n===1&&has('duration')&&has('pred')){ out.gantt='partial'; out.needsProjectStart=true;
    out.message='Only Duration, but Predecessors are mapped: tasks can be sequenced from a project start date you choose.'; }
  else if(n===1){ out.gantt='blocked'; out.message='A Duration alone cannot be placed on a timeline. Add a Start or Finish date (or Predecessors + a project start date).'; }
  else { out.gantt='blocked'; out.message='No dates or durations mapped. Tasks can still be imported as an unscheduled list and dragged onto the timeline later.'; }
  out.optional=[
    {key:'pred',on:has('pred'),unlocks:'Dependency arrows, Network view, critical path',missing:'No arrows or critical path until links are added'},
    {key:'resource',on:has('resource'),unlocks:'Resource table + utilisation heatmap (built from the names)',missing:'Resources tab stays empty — optional'},
    {key:'pct',on:has('pct')||has('status'),unlocks:'Progress, status colours, Dashboard % complete',missing:'Everything starts as Not started'},
    {key:'level',on:has('level')||has('id'),unlocks:'WBS groups / summary rows',missing:'Flat task list (groups can be made later)'},
    {key:'phase',on:has('phase'),unlocks:'Phase lanes and colours',missing:'Tasks go in one default phase'}
  ];
  return out;
}

/* ---------- build tasks from rows + mapping ---------- */
function build(table,mapping,opts){
  opts=opts||{};
  const rows=table.rows, g=(r,k)=>mapping[k]!=null?r[mapping[k]]:undefined;
  const orders={}; ['start','end'].forEach(k=>{ if(mapping[k]!=null) orders[k]=opts.dateOrder||detectOrder(colValues(rows,mapping[k])); });
  const issues=[], tasks=[]; let wkMatch=0, wkTotal=0;
  if(orders.start&&orders.start.ambiguous) issues.push({level:'warn',msg:'Start dates like 03/04/27 could be day/month or month/day — read as day/month. Change in "Date format" if wrong.'});
  rows.forEach((r,i)=>{
    const name=String(g(r,'name')==null?'':g(r,'name')).trim();
    const othersEmpty=r.every((c,ci)=>ci===mapping.name||!String(c).trim());
    if(name&&othersEmpty&&/^[*#]|^notes?\s*:|^source\s*:/i.test(name)){ issues.push({level:'info',row:i,msg:'Ignored a footer/note line: "'+name.slice(0,50)+'"'}); return; }
    if(!name){ if(r.some(c=>String(c).trim())) issues.push({level:'info',row:i,msg:'Skipped a row with no task name: "'+String(r.find(c=>String(c).trim())).slice(0,50)+'"'}); return; }
    const t={row:i,id:String(g(r,'id')==null||g(r,'id')===''?i+1:g(r,'id')).trim(),name,flags:[],derived:{}};
    let s=mapping.start!=null?parseDate(g(r,'start'),orders.start.order):null;
    let e=mapping.end!=null?parseDate(g(r,'end'),orders.end.order):null;
    const rawS=mapping.start!=null&&String(g(r,'start')||'').trim(), rawE=mapping.end!=null&&String(g(r,'end')||'').trim();
    if(rawS&&s==null) t.flags.push('Start "'+rawS+'" not recognised as a date');
    if(rawE&&e==null) t.flags.push('Finish "'+rawE+'" not recognised as a date');
    let d=mapping.duration!=null?parseDuration(g(r,'duration')):null;
    if(s!=null&&e!=null&&e<s){ [s,e]=[e,s]; t.flags.push('Finish was before Start — swapped'); }
    if(s!=null&&e!=null){ const calc=e-s+1; if(d==null){ d=calc; t.derived.duration=true; } else if(d>0&&d!==calc&&mapping.duration!=null){ wkTotal++; if(workdaysBetween(s,e)===d) wkMatch++; else t.flags.push('Duration ('+d+'d) differs from Start→Finish ('+calc+'d) — dates kept'); } }
    else if(s!=null&&d!=null){ t._needEnd=true; }
    else if(e!=null&&d!=null){ t._needStart=true; }
    else if(s!=null){ e=s; d=d==null?1:d; t.derived.end=true; t.flags.push('Only a start date — shown as a 1-day bar'); }
    else if(e!=null){ s=e; d=d==null?1:d; t.derived.start=true; t.flags.push('Only a finish date — shown as a 1-day bar'); }
    t.dur=d; t.start=s; t.end=e; t.milestone=(d===0);
    t.pred=mapping.pred!=null?parsePreds(g(r,'pred')):[];
    t.resources=mapping.resource!=null?splitResources(g(r,'resource')):[];
    const pct=mapping.pct!=null?parseFloat(String(g(r,'pct')).replace('%','')):NaN; t.pct=isNaN(pct)?null:Math.max(0,Math.min(100,pct));
    t.phase=mapping.phase!=null?String(g(r,'phase')||'').trim():'';
    t.level=mapping.level!=null?parseInt(g(r,'level'),10)||1:1;
    tasks.push(t);
  });
  // calendar vs working-day durations: auto-detected from rows that had Start, Finish and Duration
  const working = opts.working!=null ? !!opts.working : (wkTotal>0 && wkMatch/wkTotal>=0.7);
  const endFrom=(st,d)=> working? addWorkdays(st,d) : st+Math.max(d,1)-1;
  const startFrom=(en,d)=>{ if(!working) return en-Math.max(d,1)+1; let n=en,left=Math.max(d,1)-1; while(left>0){ n--; if(isWork(n)) left--; } return n; };
  tasks.forEach(t=>{ if(t._needEnd){ t.end=endFrom(t.start,t.dur); t.derived.end=true; } if(t._needStart){ t.start=startFrom(t.end,t.dur); t.derived.start=true; } if(t.dur===0&&t.start!=null) t.end=t.start; });
  if(wkTotal>0) issues.push({level:'info',msg: working
    ? 'Durations look like working days (Mon–Fri): '+wkMatch+' of '+wkTotal+' rows match. Bars use the file\'s own dates; missing dates are calculated skipping weekends.'
    : 'Durations do not match Mon–Fri working days — treated as calendar days.'});
  // group detection from outline level
  tasks.forEach((t,i)=>{ const nx=tasks[i+1]; if(mapping.level!=null&&nx&&nx.level>t.level) t.group=true; });
  // resolve predecessor references
  const byId=new Map(tasks.map(t=>[t.id.toLowerCase(),t])), byName=new Map(tasks.map(t=>[t.name.toLowerCase(),t]));
  tasks.forEach(t=>t.pred.forEach(p=>{ const hit=byId.get(String(p.ref).toLowerCase())||byName.get(String(p.ref).toLowerCase());
    if(hit) p.to=hit.id; else t.flags.push('Predecessor "'+p.raw+'" not found'); }));
  // sequence unscheduled tasks from predecessors (forward pass, FS only)
  if(opts.projectStart!=null){ let changed=true,guard=0;
    while(changed&&guard++<tasks.length+2){ changed=false;
      tasks.forEach(t=>{ if(t.start!=null||t.dur==null) return;
        const ps=t.pred.map(p=>({p,t:p.to&&tasks.find(x=>x.id===p.to)}));
        if(ps.some(x=>x.t&&x.t.start==null)) return;
        let st=opts.projectStart; ps.forEach(x=>{ if(x.t) st=Math.max(st,x.t.end+1+x.p.lag); });
        t.start=working?(()=>{let n=st;while(!isWork(n))n++;return n;})():st; t.end=endFrom(t.start,t.dur); t.derived.start=true; t.derived.end=true; changed=true; }); } }
  const unscheduled=tasks.filter(t=>t.start==null).length;
  if(unscheduled) issues.push({level:'warn',msg:unscheduled+' task(s) have no dates and will be imported as an unscheduled list.'});
  tasks.forEach(t=>{ if(t.flags.length) issues.push({level:'warn',row:t.row,msg:t.name+': '+t.flags.join('; ')}); });
  const names=new Set(); tasks.forEach(t=>t.resources.forEach(n=>names.add(n)));
  return {tasks,issues,resourceNames:[...names],orders,working};
}

/* ---------- non-task sources ---------- */
/* Generic tracking series: first column = date, one chosen numeric column = value,
   optional numeric column = limit that can change over time. POB is just one preset. */
function seriesColumns(table){
  return table.headers.map((h,ci)=>({ci,header:h})).filter(c=>c.ci>0&&c.header&&fracParse(colValues(table.rows,c.ci),v=>isNaN(Number(v))?null:1)>=0.6);
}
function suggestSeries(header){
  const h=norm(header);
  if(/pob|on board|personnel/.test(h)) return {name:'POB',unit:'people'};
  if(/bed|bunk|cabin/.test(h)) return {name:'Beds',unit:'beds'};
  if(/hour|hrs/.test(h)) return {name:'Hours',unit:'hrs'};
  if(/cost|budget|spend|cash/.test(h)) return {name:'Spend',unit:'$'};
  return {name:String(header||'Tracked value').trim(),unit:''};
}
function seriesDefaults(table){
  const cols=seriesColumns(table), hs=cols.map(c=>norm(c.header));
  let vi=hs.findIndex(x=>/pob|on board|headcount|occupied|total|count|used|actual|hours|spend/.test(x)); if(vi<0) vi=0;
  const ci=hs.findIndex(x=>/capacity|limit|max|available/.test(x));
  const valueCol=cols[vi]?cols[vi].ci:null, capCol=ci>=0?cols[ci].ci:null;
  const sg=suggestSeries(valueCol!=null?table.headers[valueCol]:'');
  return {valueCol,capCol,name:sg.name,unit:sg.unit,limitMode:capCol!=null?'column':'none',limit:''};
}
function buildSeries(table,cfg){
  const order=detectOrder(colValues(table.rows,0)).order, points=[]; let ignored=0;
  table.rows.forEach(r=>{ const d=parseDate(r[0],order), v=Number(r[cfg.valueCol]);
    if(d!=null&&!isNaN(v)&&String(r[cfg.valueCol]).trim()!==''){
      let cap=null;
      if(cfg.limitMode==='column'&&cfg.capCol!=null&&String(r[cfg.capCol]).trim()!==''&&!isNaN(Number(r[cfg.capCol]))) cap=Number(r[cfg.capCol]);
      else if(cfg.limitMode==='fixed'&&cfg.limit!==''&&!isNaN(Number(cfg.limit))) cap=Number(cfg.limit);
      points.push({day:d,value:v,cap,over:cap!=null&&v>cap}); }
    else if(r.some(c=>String(c).trim())) ignored++; });
  return {points,ignored,over:points.filter(p=>p.over).length};
}
function buildRoster(table){
  const h=table.headers.map(norm);
  const ni=h.findIndex(x=>['resource','name','role','crew','discipline'].includes(x));
  const ci=h.findIndex(x=>['capacity','cap','headcount','qty','quantity'].includes(x));
  const si=h.findIndex(x=>x==='shift');
  return table.rows.filter(r=>String(r[ni]||'').trim()).map(r=>({name:String(r[ni]).trim(),cap:Math.max(1,Math.round(Number(r[ci]))||1),shift:/night/i.test(r[si]||'')?'night':'day'}));
}

/* ---------- one call: text -> everything ---------- */
function analyse(csvText){ return analyseRows(parseCSV(csvText)); }
function analyseRows(all){
  all=all.filter(r=>Array.isArray(r));
  if(!all.length) all=[[]];
  const hi=findHeaderRow(all);
  const headers=all[hi].map(c=>String(c).trim());
  const rows=all.slice(hi+1).filter(r=>r.some(c=>String(c).trim()));
  const table={headers,rows,headerRow:hi+1,skippedAbove:hi};
  const kind=classify(headers,rows);
  const am=autoMap(headers,rows);
  return {table,kind,mapping:am.mapping,conf:am.conf};
}

root.Mapper={FIELDS,FIELD_BY_KEY,norm,parseCSV,parseDate,parseDuration,parsePreds,splitResources,detectOrder,isoOf,dayNum,
  findHeaderRow,autoMap,classify,readiness,build,seriesColumns,seriesDefaults,suggestSeries,buildSeries,buildRoster,analyse,analyseRows};
if(typeof module!=='undefined') module.exports=root.Mapper;
})(typeof window!=='undefined'?window:globalThis);
