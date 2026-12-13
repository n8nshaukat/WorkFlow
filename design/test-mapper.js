// node design/test-mapper.js  -> runs the mapping engine against every synthetic fixture
const M=require('./load-mapper.js'), F=require('./fixtures.js');
const fmt=n=>n==null?'—':M.isoOf(n);
for(const f of F){
  const a=M.analyse(f.text);
  console.log('\n=== '+f.label+'  ['+f.filename+']');
  console.log('type:',a.kind.type,'| header row:',a.table.headerRow,'| rows:',a.table.rows.length);
  if(a.kind.type==='series'){ const d=M.seriesDefaults(a.table), p=M.buildSeries(a.table,d); console.log('series: value col',a.table.headers[d.valueCol],'| suggested lane',d.name+' ('+d.unit+')','| limit:',d.limitMode+(d.capCol!=null?' col '+a.table.headers[d.capCol]:''),'| points',p.points.length,'| over limit',p.over,'| ignored rows',p.ignored); continue; }
  if(a.kind.type==='roster'){ console.log('roster:',JSON.stringify(M.buildRoster(a.table))); continue; }
  const map=Object.fromEntries(Object.entries(a.mapping).map(([k,ci])=>[k,a.table.headers[ci]+(a.conf[k]==='guess'?' (guess)':'')]));
  console.log('mapping:',JSON.stringify(map));
  const rd=M.readiness(a.mapping); console.log('gantt:',rd.gantt,'| timing inputs:',rd.dateInputs.join('+')||'none','| ',rd.message);
  const b=M.build(a.table,a.mapping,{projectStart:M.dayNum(2027,6,1)});
  b.tasks.slice(0,3).forEach(t=>console.log('  ',t.id,t.name,fmt(t.start),'→',fmt(t.end),'dur',t.dur,t.group?'[group]':'',t.pred.map(p=>p.raw).join('|'),t.resources.join('|')));
  b.issues.forEach(i=>console.log('  !',i.level,i.msg));
}
