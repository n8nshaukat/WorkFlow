const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function D(s){const [y,mo,d]=s.split('-').map(Number); return Math.floor(Date.UTC(y,mo-1,d)/86400000);}
function dayToDate(n){return new Date(n*86400000);}
function fmt(n){const dt=dayToDate(n); return MONTHS[dt.getUTCMonth()]+' '+dt.getUTCDate()+', '+dt.getUTCFullYear();}
function fmtShort(n){const dt=dayToDate(n); return MONTHS[dt.getUTCMonth()]+' '+dt.getUTCDate();}
function iso(n){return dayToDate(n).toISOString().slice(0,10);}
function uid(prefix){return prefix+'_'+Math.random().toString(36).slice(2,8);}

const SEED_SHIFTS = [
  {id:'day', name:'Day Shift', start:'06:00', end:'18:00', locked:true},
  {id:'night', name:'Night Shift', start:'18:00', end:'06:00', locked:true},
];

const SEED_RES = {
  crew:{name:'Core Crew', cap:30, shift:'day'},
  insp:{name:'Inspector', cap:1, shift:'day'},
  mgr:{name:'Contractor Manager', cap:1, shift:'day'},
  client:{name:'Client Rep', cap:1, shift:'day'},
  ops:{name:'Operations Team', cap:4, shift:'night'},
  maint:{name:'Maintenance', cap:2, shift:'day'},
  constr:{name:'Construction Crew', cap:3, shift:'day'},
  scaff:{name:'Scaffolder', cap:2, shift:'day'},
  marine:{name:'Marine Crew', cap:3, shift:'night'},
  haul:{name:'Logistics Team', cap:3, shift:'day'},
  cater:{name:'Catering Support', cap:1, shift:'night'},
  lead:{name:'Lift Supervisor', cap:1, shift:'day'},
  spec:{name:'Specialist Crew', cap:4, shift:'day'},
  pump:{name:'Pumping Crew (Contractor)', cap:6, shift:'day'},
};

const SEED_POB_CAP = 48;

// `let`, not `const` — a phase's color can be recolored from its swatch in the Gantt
// (click it), which persists as a {phaseId: color} map in config/main and is reapplied
// on top of these defaults at load time. See applyPhaseColors() in app.js.
let PHASES = [
  {id:'p1', name:'Preparation', color:'var(--p1)'},
  {id:'p2', name:'Well Servicing Campaign', color:'var(--p2)'},
  {id:'p3', name:'Plant Shutdown', color:'var(--p3)'},
  {id:'p4', name:'Transfer & Tank Prep', color:'var(--p4)'},
  {id:'p5', name:'Structure Cutting', color:'var(--p5)'},
  {id:'p6', name:'Release & Tow-Out', color:'var(--p6)'},
];
// Captured before anything can overwrite PHASES[i].color, so "reset to default" (see
// resetPhaseColor() in app.js) has the original theme-adaptive var(--pN) to go back to.
const PHASE_DEFAULT_COLORS={}; PHASES.forEach(p=>{ PHASE_DEFAULT_COLORS[p.id]=p.color; });

function normPreds(p){ if(!p) return []; return Array.isArray(p)?p.slice():[p]; }
function t(id,phase,name,start,end,resources,preds,status,pct,notes,history){
  return {id,phase,name,start:D(start),end:D(end),resources:resources||[],preds:normPreds(preds),status,pct:pct||0,notes:notes||'',history:history||[]};
}
function m(id,phase,name,date,preds){
  return {id,phase,name,start:D(date),end:D(date),milestone:true,preds:normPreds(preds),history:[]};
}

const sampleTasks = [
  t('t1','p1','Mobilize crew','2027-03-07','2027-03-09',[['crew',30],['insp',1],['mgr',1],['client',1]],null,'done',100,'Sample data: standard mobilization.'),
  t('t2','p1','Drain and isolate system A','2027-03-15','2027-03-15',[['ops',4]],'t1','done',100),
  m('m1','p1','End of Production','2027-03-16','t2'),
  t('t4','p1','Isolate flood lines (Phase 1 & 2)','2027-03-16','2027-03-17',[['marine',2],['ops',2]],'m1','done',100),
  t('t5','p1','Install spool pieces — Phase 1 & 2','2027-03-17','2027-03-19',[['constr',3]],'t4','done',100,'',[{date:'2027-03-18',text:'End date moved +1 day — weather delay on Phase 2 connection.'}]),

  t('t6','p2','Mobilize pumping package — port to site','2027-03-07','2027-03-16',[['pump',6]],null,'done',100),
  t('t7','p2','Rig up pumping spread','2027-03-18','2027-03-20',[['pump',6]],'t6','done',100),
  t('t9','p2','Service wells — Phase 2','2027-03-22','2027-03-23',[['marine',2],['ops',2]],'t7','done',100),
  t('t8','p2','Wait on Weather','2027-03-24','2027-03-25',[['marine',1]],'t9','hold',0,'25kt gusts forecast — standby only.',[{date:'2027-03-23',text:'Created from 48h forecast.'}]),
  t('t10','p2','Well A','2027-03-25','2027-03-26',[['pump',6]],'t8','upcoming',0),
  t('t11','p2','Well B','2027-03-26','2027-03-27',[['pump',6]],'t10','upcoming',0),
  t('t12','p2','Service wells — Phase 1','2027-03-27','2027-03-28',[['marine',2],['ops',2]],'t11','upcoming',0),
  t('t13','p2','Well C','2027-03-28','2027-03-29',[['pump',6]],'t12','upcoming',0),
  t('t14','p2','Well D','2027-03-29','2027-03-30',[['pump',6]],'t13','upcoming',0),
  m('m2','p2','Support vessel departs','2027-03-31','t14'),

  t('t15','p3','Plant draining and flushing','2027-03-17','2027-03-18',[['ops',4]],'t4','done',100),
  t('t16','p3','Clean out vessels (1st & 2nd stage)','2027-03-19','2027-03-20',[['ops',4],['maint',2]],'t15','done',100),
  t('t17','p3','Tank settling and decanting','2027-03-18','2027-03-23',[['marine',2]],'t15','done',100),

  t('t18','p4','Final transfer','2027-03-30','2027-04-01',[['haul',3],['cater',1]],['t14','t17'],'upcoming',0),
  m('m3','p4','Final transfer complete','2027-04-01','t18'),
  t('t19','p4','Flush and disconnect hose','2027-04-01','2027-04-03',[['haul',3]],'t18','upcoming',0),
  t('t20','p4','Tank wash (3 tanks)','2027-04-04','2027-04-05',[['marine',2],['cater',1]],'t19','upcoming',0),
  t('t21','p4','Tank purging and gas freeing','2027-04-05','2027-04-09',[['maint',2]],'t20','upcoming',0),
  t('t22','p4','Tank cleaning and bagging','2027-04-09','2027-04-13',[['constr',2],['maint',2]],'t21','upcoming',0),

  t('t23','p5','Prepare for cutting / de-ballast','2027-04-13','2027-04-15',[['spec',4],['marine',1]],'t22','upcoming',0),
  t('t24','p5','Cut lines and cables','2027-04-15','2027-04-17',[['spec',4]],'t23','critical',0,'Survey shows heavier fouling than the base case — weather-sensitive.',[{date:'2027-03-10',text:'Flagged critical after survey review.'}]),
  t('t25','p5','Cap openings (welding) and clean','2027-04-17','2027-04-19',[['constr',2],['scaff',2]],'t24','upcoming',0),

  t('t26','p6','Harbour tugs arrive and deploy lines','2027-04-19','2027-04-20',[['lead',1]],'t25','upcoming',0),
  t('t27','p6','Release first mooring sets','2027-04-20','2027-04-22',[['constr',3]],'t26','upcoming',0),
  t('t28','p6','Wait on Weather — release','2027-04-22','2027-04-23',[['marine',1]],'t27','hold',0),
  t('t29','p6','Towing tug arrives — release last sets','2027-04-23','2027-04-24',[['lead',1],['constr',1]],'t28','upcoming',0),
  t('t30','p6','Ballast, pre-tow checks, demobilize','2027-04-24','2027-04-28',[['crew',30]],'t29','upcoming',0),
  m('m4','p6','Tow-out starts','2027-05-05','t30'),
];

const TRANSFERS = [
  {id:'x1', date:'2027-03-07', mode:'heli', label:'Initial crew mobilization', manifest:[['crew',30,'in'],['insp',1,'in'],['mgr',1,'in'],['client',1,'in']]},
  {id:'x2', date:'2027-03-16', mode:'boat', label:'Pumping crew arrives (supply vessel alongside)', manifest:[['pump',6,'in']]},
  {id:'x3', date:'2027-03-31', mode:'heli', label:'Well campaign demob — pumping crew departs', manifest:[['pump',6,'out']]},
  {id:'x4', date:'2027-04-13', mode:'boat', label:'Catering rotation off', manifest:[['cater',1,'out']]},
  {id:'x5', date:'2027-04-19', mode:'heli', label:'Tow phase mobilization — specialists & supervisor', manifest:[['spec',4,'in'],['lead',1,'in']]},
  {id:'x6', date:'2027-04-28', mode:'heli', label:'Final crew demobilization ahead of tow', manifest:[['crew',30,'out']]},
].map(x=>({...x, day:D(x.date)}));

const SEED_PROJECTS = [
  {id:'sample', name:'Sample Offshore Campaign', status:'Active', statusClass:'active-status', tasks:sampleTasks, transfers:TRANSFERS},
  {id:'sample2', name:'Sample Platform Refit', status:'Planning', statusClass:'planning-status', tasks:[], transfers:[]},
];

/* The real default: a genuinely empty starting point, not the demo above.
   SEED_* stays around purely as what "Load demo data" (sidebar) restores on
   request — this is the pre-launch to-do that flips which one loadState()
   reaches for by default; see LIVING_PROJECT_STATE.md. */
const BLANK_PROJECTS = [
  {id:'p1', name:'My Project', status:'Planning', statusClass:'planning-status', tasks:[], transfers:[]},
];
const BLANK_RES = {};
const BLANK_POB_CAP = 50;

/* Live, mutable bindings — populated at boot by loadState() in app.js,
   either from the artifact's own bundled db (persists standalone) or,
   when that capability isn't available in this view, from BLANK_* above. */
let PROJECTS, RES, SHIFTS, POB_CAP;
/* Tracking lanes beyond the built-in POB lane: [{id,name,unit,limit,steps:[{from:dayNum,limit}],hidden}].
   A lane's per-day values live on each project: proj.series[laneId]={dayNum:value}. Limits are soft
   warnings only, never blocks. */
let LANES=[];
