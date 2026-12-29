/* Bump this by hand on every publish — the artifact platform's own version id isn't
   readable from page JS, so this is the only way the running page can say which build
   it is when reporting back on testing. */
const BUILD_INFO='v46 · 2026-09-29';
const ROW_H=34, PHASE_H=32, RES_H=44;
const PX={day:36, week:13, month:4.5};
const TODAY=D('2027-03-24');
const state={projectId:'p1', tab:'gantt', zoom:'week', collapsed:new Set(), selectedId:null, editingResId:null, pendingResources:[], pendingPreds:[], newTaskRes:[], showPOB:true, editingXferId:null, xfManifest:[], visibleCols:new Set(),
  multiSel:new Set(), creatingGroup:false, moveMenuOpen:false, renamingGroupId:null, nameColWidth:280, showTransfers:true, colWidths:{}};

/* ---------- WBS grouping (summary tasks) ----------
   A group is a task object with group:true living in the same proj.tasks array,
   scoped to one phase like any other task. A leaf task/milestone points at its
   group via .parent (a group id) or has no .parent at all (top-level, ungrouped).
   Nesting is single-level on purpose: a group's own .parent is always null.
   Dates are never stored on a group — they're always the live min/max of its
   children (rollupOf), so there's nothing to keep in sync when a child moves,
   resizes, or gets added/removed. Dependencies stay leaf-only: a group is never
   a link-drag target and never appears in the predecessor typeahead. */
function leafTasks(proj){ return proj.tasks.filter(x=>!x.group); }
function childrenOf(proj, groupId){ return proj.tasks.filter(x=>x.parent===groupId); }
function rollupOf(proj, g){
  const kids=childrenOf(proj, g.id);
  if(!kids.length) return {start:TODAY, end:TODAY+1};
  return {start:Math.min(...kids.map(k=>k.start)), end:Math.max(...kids.map(k=>k.end))};
}
/* the row that actually represents `id` right now: itself if visible, otherwise
   its group (when that group is collapsed) — used to re-anchor dependency arrows
   instead of letting them vanish when a group closes. */
/* Re-anchors a task/milestone to whatever visible row its dependency arrow should actually
   land on: its group's summary bar if the group is collapsed, or further out, the phase
   header's own rollup bar if the WHOLE PHASE is collapsed. Previously only the group case
   was handled — collapsing a phase (not a group) left arrows into/out of its tasks
   pointing at a row `layout` had no entry for at all (since buildVisibleRows skips
   rendering a collapsed phase's children entirely), so the SVG block's own
   `if(!layout[...]) return` silently dropped the arrow instead of re-anchoring it — it
   just vanished, which is very likely what read as "links get displaced" when a group/
   phase gets collapsed. */
function anchorTask(proj, id){
  const t=proj.tasks.find(x=>x.id===id); if(!t) return null;
  let node=t;
  if(t.parent){
    const g=proj.tasks.find(x=>x.id===t.parent);
    if(g && g.collapsed) node=g;
  }
  if(state.collapsed.has(node.phase)) return {id:'ph-'+node.phase, phaseHeader:true, phase:node.phase};
  return node;
}
function cleanupEmptyGroup(proj, groupId){
  if(!groupId) return;
  const g=proj.tasks.find(x=>x.id===groupId); if(!g || !g.group) return;
  if(!childrenOf(proj, groupId).length) proj.tasks=proj.tasks.filter(x=>x.id!==groupId);
}
/* A phase header is a valid grouping target too, same as a group — it shows its own
   rollup bar spanning every leaf task in it, regardless of which (if any) sub-group
   they're further nested in. */
function phaseRollup(proj, phaseId){
  const kids=proj.tasks.filter(x=>x.phase===phaseId && !x.group);
  if(!kids.length) return {start:TODAY, end:TODAY+1};
  return {start:Math.min(...kids.map(k=>k.start)), end:Math.max(...kids.map(k=>k.end))};
}
/* the top-level (ungrouped-or-group) sibling immediately before `taskId` in its phase,
   in the same order the Gantt renders them — what "indent" or a drag-drop lands on. */
function precedingTopLevelSibling(proj, phaseId, taskId){
  const top=proj.tasks.filter(x=>x.phase===phaseId && !x.parent).sort((a,b)=>{
    const as=a.group?rollupOf(proj,a).start:a.start, bs=b.group?rollupOf(proj,b).start:b.start;
    return as-bs;
  });
  const idx=top.findIndex(x=>x.id===taskId);
  return idx>0 ? top[idx-1] : null;
}
/* The one function behind indent, drag-drop, and "Move to": reparents `taskId` onto
   `targetId`, whatever kind of row that is. Pure mutation — no persist/render/toast,
   so callers can batch a multi-select move into one save. Returns what happened, or
   null if there was nothing to do. */
function applyReparent(proj, taskId, targetId){
  const t=proj.tasks.find(x=>x.id===taskId); if(!t || taskId===targetId) return null;
  const targetPhase=PHASES.find(p=>p.id===targetId);
  if(targetPhase){
    if(t.phase===targetPhase.id && !t.parent) return null; // already a bare top-level member here
    const oldParent=t.parent;
    t.phase=targetPhase.id; t.parent=null;
    pushHistory(t, `Moved to phase "${targetPhase.name}".`);
    cleanupEmptyGroup(proj, oldParent);
    return {kind:'phase', name:targetPhase.name};
  }
  let target=proj.tasks.find(x=>x.id===targetId); if(!target) return null;
  if(!target.group && target.parent) target=proj.tasks.find(x=>x.id===target.parent) || target;
  if(target.group){
    if(t.parent===target.id) return null; // already in this group
    const oldParent=t.parent;
    t.phase=target.phase; t.parent=target.id;
    pushHistory(t, `Added to "${target.name}".`);
    cleanupEmptyGroup(proj, oldParent);
    target.collapsed=false;
    return {kind:'group', name:target.name};
  }
  // target is a plain top-level leaf: promote it into a brand-new group housing both,
  // named after it (renaming is one click, via the group's own name label).
  const oldParent=t.parent;
  const groupId=uid('g');
  const g={id:groupId, phase:target.phase, name:target.name, group:true, parent:null, collapsed:false, history:[{date:iso(TODAY),text:'By You — Group created.'}]};
  const idx=proj.tasks.findIndex(x=>x.id===target.id);
  proj.tasks.splice(idx,0,g);
  target.parent=groupId;
  t.phase=target.phase; t.parent=groupId;
  pushHistory(target, `Grouped with "${t.name}" under new group "${g.name}".`);
  pushHistory(t, `Grouped with "${target.name}" under new group "${g.name}".`);
  cleanupEmptyGroup(proj, oldParent);
  return {kind:'newgroup', name:g.name};
}
/* Manual row order within a phase (or within a group) — an explicit sortIndex, used only
   when set; tasks without one keep sorting by date, same as before this feature existed
   (see the comparator in buildVisibleRows). Dropping onto the top portion of another row
   reorders next to it instead of grouping with it (grouping still happens on the rest of
   the row — see attachRowDragHandle). */
function applyReorder(proj, taskId, targetId, before){
  const t=proj.tasks.find(x=>x.id===taskId), target=proj.tasks.find(x=>x.id===targetId);
  if(!t || !target || t.id===target.id) return null;
  if(t.phase!==target.phase || (t.parent||null)!==(target.parent||null)) return null; // only reorder within the same phase/group — drop mid-row to move between containers instead
  const siblings=proj.tasks.filter(x=>x.phase===t.phase && (x.parent||null)===(t.parent||null))
    .sort((a,b)=>{
      const as=a.sortIndex, bs=b.sortIndex;
      if(as!=null && bs!=null) return as-bs;
      if(as!=null) return -1; if(bs!=null) return 1;
      const ad=a.group?rollupOf(proj,a).start:a.start, bd=b.group?rollupOf(proj,b).start:b.start;
      return ad-bd;
    });
  const from=siblings.indexOf(t); if(from<0) return null;
  siblings.splice(from,1);
  let toIdx=siblings.indexOf(target);
  if(!before) toIdx+=1;
  siblings.splice(toIdx,0,t);
  siblings.forEach((s,i)=>{ s.sortIndex=i; });
  pushHistory(t, `Reordered — moved ${before?'before':'after'} "${target.name}".`);
  return {kind:'reorder', name:target.name};
}
function reparentToast(res){
  if(res && res.kind==='reorder') return `✓ Reordered.`;
  if(!res) return null;
  return res.kind==='phase' ? `✓ Moved to "${res.name}".`
    : res.kind==='newgroup' ? `✓ Created "${res.name}" with 2 tasks.`
    : `✓ Added to "${res.name}".`;
}
function indentTask(taskId){
  const proj=project(), t=proj.tasks.find(x=>x.id===taskId); if(!t) return;
  const prev=precedingTopLevelSibling(proj, t.phase, taskId);
  if(!prev){ showToast('✗ Nothing above it in this phase to join — drag it onto another task, or use "+ New group".'); return; }
  const res=applyReparent(proj, taskId, prev.id); if(!res) return;
  persistProject(proj); renderAll();
  showToast(reparentToast(res));
}
/* drag-and-drop grouping: grab a row's grip and drop it on another row (task, group,
   or phase header) to reparent it there — same underlying move as the indent button
   and "Move to" menu, just with an explicit, visually-chosen target. */
function findRowDropTarget(x,y,excludeId){
  const els=document.querySelectorAll('#boardContent [data-row-id]');
  for(const el of els){
    if(el.dataset.rowId===excludeId) continue;
    const r=el.getBoundingClientRect();
    if(x>=r.left && x<=r.right && y>=r.top && y<=r.bottom) return el;
  }
  return null;
}
/* One gesture, one meaning per target type — no pixel-zone split on the same row, which
   was reported as inconsistent/unpredictable (a top-30%-of-row reorder zone vs. the rest
   of the row grouping was too fine-grained to reliably hit on purpose):
   - Drop on another TASK or MILESTONE → always reorder next to it (top half = before,
     bottom half = after). Never groups. To group two loose tasks, select both (checkbox)
     and use "+ New group", or use the ⇥ indent button to join the one directly above.
   - Drop on a GROUP or PHASE header → always groups/moves into it (unchanged) — these are
     a categorically different kind of target, so there's no ambiguity to remove there. */
function attachRowDragHandle(handle, taskId){
  handle.addEventListener('pointerdown', e=>{
    e.stopPropagation(); e.preventDefault();
    document.body.classList.add('row-dragging');
    let hoverEl=null, hoverBefore=false;
    function classify(ev){
      const el=findRowDropTarget(ev.clientX, ev.clientY, taskId);
      if(!el) return {el:null, before:false, reorder:false};
      const isReorderable=el.classList.contains('task-row')||el.classList.contains('milestone-row');
      if(!isReorderable) return {el, before:false, reorder:false};
      const r=el.getBoundingClientRect();
      return {el, before:(ev.clientY-r.top) < r.height*0.5, reorder:true};
    }
    function onMove(ev){
      if(hoverEl){ hoverEl.classList.remove('drop-hover'); hoverEl.classList.remove('drop-before'); hoverEl.classList.remove('drop-after'); }
      const c=classify(ev);
      hoverEl=c.el; hoverBefore=c.before;
      if(hoverEl) hoverEl.classList.add(c.reorder ? (hoverBefore?'drop-before':'drop-after') : 'drop-hover');
    }
    function onUp(ev){
      document.removeEventListener('pointermove',onMove); document.removeEventListener('pointerup',onUp);
      document.body.classList.remove('row-dragging');
      if(hoverEl){ hoverEl.classList.remove('drop-hover'); hoverEl.classList.remove('drop-before'); hoverEl.classList.remove('drop-after'); }
      const c=classify(ev);
      if(!c.el) return;
      const proj=project();
      if(c.reorder){
        const res=applyReorder(proj, taskId, c.el.dataset.rowId, c.before);
        if(res){ persistProject(proj); renderAll(); showToast(reparentToast(res)); }
        else showToast('✗ Can only reorder within the same phase/group — select it and use "Move to" to move it elsewhere.');
        return;
      }
      const res=applyReparent(proj, taskId, c.el.dataset.rowId);
      if(res){ persistProject(proj); renderAll(); showToast(reparentToast(res)); }
    }
    document.addEventListener('pointermove',onMove); document.addEventListener('pointerup',onUp);
  });
}
/* Optional inline columns beside each task row (toggled via the toolbar's "Columns" picker).
   Width here drives --label-w, which both .row-label and .axis-corner size against so the
   sticky left column and its header stay in sync as columns are added/removed. */
const INLINE_COLS=[
  {key:'start', label:'Start', width:98},
  {key:'end', label:'End', width:98},
  {key:'days', label:'Days', width:46},
  {key:'pct', label:'% done', width:52},
  {key:'status', label:'Status', width:100},
  {key:'wbs', label:'WBS', width:64},
  {key:'srcDur', label:'Source duration', width:100},
];
/* Per-column widths default to INLINE_COLS' own numbers but are overridable (drag a
   resize handle in the axis header — see buildAxisRow) and live in state, not on
   INLINE_COLS itself, so a reset-to-default is just "delete the override". Safe to
   build a real per-column header for these (unlike a per-row-type-dependent field)
   because every task/milestone row renders the same visible columns in the same order
   at the same fixed widths — the row-label's `.name` span is the only elastic element
   (flex:1), so it's what absorbs any leftover/shortfall space, and the icols after it
   always land at the same pixel offsets from the right edge on every row. */
function colWidth(key){ const c=INLINE_COLS.find(x=>x.key===key); return (state.colWidths[key]!=null?state.colWidths[key]:(c?c.width:80)); }
function computeLabelWidth(){
  let w=state.nameColWidth;
  // +8, not the column's own width alone — .row-label has `gap:8px` between every flex
  // child, so each added column consumes its width plus one more gap, not just its width.
  INLINE_COLS.forEach(c=>{ if(state.visibleCols.has(c.key)) w+=colWidth(c.key)+8; });
  return w;
}
function attachNameColResize(handle){
  handle.addEventListener('pointerdown', e=>{
    e.stopPropagation(); e.preventDefault();
    const startX=e.clientX, orig=state.nameColWidth;
    function onMove(ev){
      state.nameColWidth=Math.max(160, Math.min(560, orig+(ev.clientX-startX)));
      byId('panel-gantt').querySelectorAll('.axis-corner, .row-label').forEach(el=>{
        el.style.width=computeLabelWidth()+'px'; el.style.flexBasis=computeLabelWidth()+'px';
      });
    }
    function onUp(){ document.removeEventListener('pointermove',onMove); document.removeEventListener('pointerup',onUp); renderAll(); }
    document.addEventListener('pointermove',onMove); document.addEventListener('pointerup',onUp);
  });
}
function attachColResize(handle, key){
  handle.addEventListener('pointerdown', e=>{
    e.stopPropagation(); e.preventDefault();
    const startX=e.clientX, orig=colWidth(key);
    function onMove(ev){
      state.colWidths[key]=Math.max(40, Math.min(320, orig+(ev.clientX-startX)));
      renderGantt();
    }
    function onUp(){ document.removeEventListener('pointermove',onMove); document.removeEventListener('pointerup',onUp); }
    document.addEventListener('pointermove',onMove); document.addEventListener('pointerup',onUp);
  });
}

/* is `candidateId` reachable by walking forward (successors) from `ancestorId`? used to block circular dependencies */
function isDescendant(proj, ancestorId, candidateId){
  const visited=new Set(), stack=[ancestorId];
  while(stack.length){
    const cur=stack.pop();
    if(cur===candidateId) return true;
    if(visited.has(cur)) continue; visited.add(cur);
    proj.tasks.forEach(x=>{ if((x.preds||[]).includes(cur)) stack.push(x.id); });
  }
  return false;
}
function wouldCycle(proj, predId, succId){ return isDescendant(proj, succId, predId); }

/* ---------- bundled db: makes this artifact a standalone, persistent app ---------- */
let DB=null;
/* Standalone build: per-browser localStorage shim exposing the same doc(path).get/set/delete
   shape the artifact's db capability had, so the rest of this file is unchanged. Values are
   JSON round-tripped, so data() always returns fresh, mutable objects (no frozen snapshots).
   Nothing leaves the browser. A failed write (quota/private mode) is surfaced, not swallowed. */
const LS_PREFIX='workflow_db:';
let _lsWarned=false;
function lsDoc(path){
  const key=LS_PREFIX+path;
  return {
    async get(){
      let raw=null; try{ raw=localStorage.getItem(key); }catch(e){}
      let val=null; if(raw!=null){ try{ val=JSON.parse(raw); }catch(e){ val=null; } }
      return {exists: val!==null, data: ()=>val};
    },
    async set(obj){
      try{ localStorage.setItem(key, JSON.stringify(obj)); }
      catch(e){
        if(!_lsWarned){ _lsWarned=true; showToast('⚠ Could not save in this browser (storage full or blocked). Export JSON to keep your work.'); }
        throw e;
      }
    },
    async delete(){ try{ localStorage.removeItem(key); }catch(e){} }
  };
}
async function getDb(){
  try{ localStorage.setItem(LS_PREFIX+'_probe','1'); localStorage.removeItem(LS_PREFIX+'_probe'); }
  catch(e){ return null; }
  return { doc: lsDoc };
}
/* Group tasks never carry start/end — their dates are always the live rollup of
   their children (see rollupOf) — so date (de)serialization must skip them; running
   iso()/D() on an undefined date throws (Invalid Date / undefined.split), not just
   produces garbage. */
function serializeTasks(tasks){ return (tasks||[]).map(t=> t.group ? {...t} : {...t, start:iso(t.start), end:iso(t.end)}); }
/* {...t} only clones the top-level task object — nested arrays (history/preds/resources)
   are copied by reference. The db capability's own snap.data() appears to return a
   non-extensible (frozen) snapshot, so those nested arrays stayed frozen even inside an
   otherwise-fresh task object — any later in-place mutation (.push()/.unshift()) on them
   threw "object is not extensible", confirmed via a real stack trace from live testing.
   Explicitly re-cloning each nested array here fixes it at the one place every task passes
   through on load, rather than relying on every call site downstream to never mutate in place. */
function deserializeTasks(tasks){
  return (tasks||[]).map(t=>{
    const base={...t, history:(t.history||[]).map(h=>({...h}))};
    if(t.group) return base;
    return {...base, start:D(t.start), end:D(t.end),
      preds:(t.preds||[]).slice(),
      resources:(t.resources||[]).map(r=>Array.isArray(r)?r.slice():r)};
  });
}
function serializeTransfers(transfers){ return (transfers||[]).map(x=>({...x, day:iso(x.day)})); }
function deserializeTransfers(transfers){ return (transfers||[]).map(x=>({...x, day:D(x.day)})); }

function statusClassFor(status){
  return {Active:'active-status', Planning:'planning-status', 'On Hold':'hold-status', Closed:'closed-status'}[status] || 'active-status';
}
async function loadState(){
  DB=await getDb();
  if(!DB){
    PROJECTS=BLANK_PROJECTS.map(p=>({...p})); RES={...BLANK_RES}; SHIFTS=SEED_SHIFTS.map(s=>({...s})); POB_CAP=BLANK_POB_CAP; LANES=[];
  } else {
    try{
      const cfgSnap=await DB.doc('config/main').get();
      const cfg=cfgSnap.exists?cfgSnap.data():{};
      RES=cfg.resources||{...BLANK_RES}; SHIFTS=cfg.shifts||SEED_SHIFTS.map(s=>({...s}));
      POB_CAP=(typeof cfg.pobCap==='number')?cfg.pobCap:BLANK_POB_CAP;
      LANES=Array.isArray(cfg.lanes)?cfg.lanes:[];
      applyPhaseColors(cfg.phaseColors);

      const idxSnap=await DB.doc('config/projects').get();
      const ids=(idxSnap.exists && Array.isArray(idxSnap.data().ids) && idxSnap.data().ids.length) ? idxSnap.data().ids : BLANK_PROJECTS.map(p=>p.id);

      PROJECTS=[];
      for(const id of ids){
        const sp=BLANK_PROJECTS.find(p=>p.id===id) || SEED_PROJECTS.find(p=>p.id===id);
        const snap=await DB.doc('projects/'+id).get();
        if(snap.exists){
          const d=snap.data();
          const name=d.name||(sp?sp.name:id), status=d.status||(sp?sp.status:'Active');
          PROJECTS.push({id, name, status, statusClass:d.statusClass||statusClassFor(status), tasks:deserializeTasks(d.tasks), transfers:deserializeTransfers(d.transfers), series:d.series||{}});
        } else if(sp){
          PROJECTS.push({...sp});
        }
      }
      if(!PROJECTS.length) PROJECTS=BLANK_PROJECTS.map(p=>({...p}));
    } catch(e){
      DB=null; PROJECTS=BLANK_PROJECTS.map(p=>({...p})); RES={...BLANK_RES}; SHIFTS=SEED_SHIFTS.map(s=>({...s})); POB_CAP=BLANK_POB_CAP; LANES=[];
    }
  }
  // Was an early `return` inside the `if(!DB)` branch above, which skipped this exact
  // check — the one real path found (via a live stack trace) that could leave state.projectId
  // pointing at nothing, so project() returned undefined and crashed renderAll() on the very
  // next render (in renderPobBanner → leafTasks). Now every branch above falls through to here.
  if(!PROJECTS.find(p=>p.id===state.projectId)) state.projectId=PROJECTS[0].id;
}
function persistProject(proj){
  recordUndoPoint();
  if(!DB||!proj) return;
  DB.doc('projects/'+proj.id).set({name:proj.name, status:proj.status, statusClass:proj.statusClass, tasks:serializeTasks(proj.tasks), transfers:serializeTransfers(proj.transfers||[]), series:proj.series||{}}).catch(()=>{});
}
function applyPhaseColors(map){ if(!map) return; PHASES.forEach(p=>{ if(map[p.id]) p.color=map[p.id]; }); }
function phaseColorsForSave(){ const m={}; PHASES.forEach(p=>{ m[p.id]=p.color; }); return m; }
/* Picking a custom color fixes it to that one hex value, light or dark mode — the default
   var(--pN) colors are theme-adaptive, but there's no sane way to keep that once someone's
   deliberately chosen a specific color, so a custom pick opts out of the adaptive behavior. */
let _phaseColorInput=null;
function openPhaseColorPicker(phase, swatchEl){
  if(!_phaseColorInput){
    _phaseColorInput=document.createElement('input'); _phaseColorInput.type='color';
    _phaseColorInput.style.cssText='position:fixed; opacity:0; width:1px; height:1px; pointer-events:none;';
    document.body.appendChild(_phaseColorInput);
  }
  const computed=getComputedStyle(swatchEl).backgroundColor;
  _phaseColorInput.value=rgbToHex(computed);
  _phaseColorInput.oninput=()=>{ phase.color=_phaseColorInput.value; swatchEl.style.background=phase.color; };
  _phaseColorInput.onchange=()=>{ phase.color=_phaseColorInput.value; persistConfig(); renderAll(); showToast('✓ Phase color updated.'); };
  _phaseColorInput.click();
}
function resetPhaseColor(phase){
  const def=PHASE_DEFAULT_COLORS[phase.id]; if(!def) return;
  phase.color=def; persistConfig(); renderAll(); showToast('✓ Phase color reset to default.');
}
function rgbToHex(rgb){
  const m=rgb.match(/\d+/g); if(!m) return '#888888';
  return '#'+m.slice(0,3).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
}
function persistConfig(){ recordUndoPoint(); if(!DB) return; DB.doc('config/main').set({resources:RES, shifts:SHIFTS, pobCap:POB_CAP, lanes:LANES, phaseColors:phaseColorsForSave()}).catch(()=>{}); }
function persistProjectIndex(){ recordUndoPoint(); if(!DB) return; DB.doc('config/projects').set({ids:PROJECTS.map(p=>p.id)}).catch(()=>{}); }

/* ---------- undo / redo ----------
   No per-field diffing — each undo step is a full deep-clone snapshot of every project,
   the resource/shift roster and the POB cap, taken right before whichever persist* call
   just committed a change. `lastSnapshot` always holds "the state as of the previous
   commit", so pushing it onto undoStack before refreshing it to the new current state is
   what makes the stack correct. Calls that fire in the same synchronous burst (e.g. Load
   demo data does persistConfig + persistProjectIndex + one persistProject per project)
   collapse into a single undo step via the coalesce window, rather than one step per call. */
let undoStack=[], redoStack=[], lastSnapshot=null, _undoCoalesceT=0, _restoringUndo=false;
const UNDO_COALESCE_MS=120, UNDO_LIMIT=50;
function snapshotAll(){
  return {
    projects: JSON.parse(JSON.stringify(PROJECTS)),
    res: JSON.parse(JSON.stringify(RES)),
    shifts: JSON.parse(JSON.stringify(SHIFTS)),
    pobCap: POB_CAP,
    lanes: JSON.parse(JSON.stringify(LANES)),
    projectId: state.projectId,
  };
}
function restoreSnapshot(snap){
  PROJECTS=JSON.parse(JSON.stringify(snap.projects));
  RES=JSON.parse(JSON.stringify(snap.res));
  SHIFTS=JSON.parse(JSON.stringify(snap.shifts));
  POB_CAP=snap.pobCap; LANES=JSON.parse(JSON.stringify(snap.lanes||[]));
  state.projectId=PROJECTS.find(p=>p.id===snap.projectId) ? snap.projectId : (PROJECTS[0] && PROJECTS[0].id);
  state.selectedId=null; state.multiSel.clear(); state.moveMenuOpen=false; state.creatingGroup=false;
}
function recordUndoPoint(){
  if(_restoringUndo) return;
  const now=Date.now();
  if(lastSnapshot && (now-_undoCoalesceT)>=UNDO_COALESCE_MS){
    undoStack.push(lastSnapshot);
    if(undoStack.length>UNDO_LIMIT) undoStack.shift();
    redoStack.length=0;
  }
  lastSnapshot=snapshotAll();
  _undoCoalesceT=now;
  updateUndoRedoButtons();
}
function persistAllForUndo(){ persistConfig(); persistProjectIndex(); PROJECTS.forEach(persistProject); }
function doUndo(){
  if(!undoStack.length) return;
  _restoringUndo=true;
  redoStack.push(snapshotAll());
  restoreSnapshot(undoStack.pop());
  persistAllForUndo();
  _restoringUndo=false;
  lastSnapshot=snapshotAll(); _undoCoalesceT=Date.now();
  renderAll(); updateUndoRedoButtons();
  showToast('↶ Undone.');
}
function doRedo(){
  if(!redoStack.length) return;
  _restoringUndo=true;
  undoStack.push(snapshotAll());
  restoreSnapshot(redoStack.pop());
  persistAllForUndo();
  _restoringUndo=false;
  lastSnapshot=snapshotAll(); _undoCoalesceT=Date.now();
  renderAll(); updateUndoRedoButtons();
  showToast('↷ Redone.');
}
function updateUndoRedoButtons(){
  const u=byId('undoBtn'), r=byId('redoBtn');
  if(u) u.disabled=!undoStack.length;
  if(r) r.disabled=!redoStack.length;
}
document.addEventListener('keydown', e=>{
  if(!(e.ctrlKey||e.metaKey)) return;
  const k=e.key.toLowerCase();
  if(k==='z' && !e.shiftKey){ e.preventDefault(); doUndo(); }
  else if(k==='y' || (k==='z' && e.shiftKey)){ e.preventDefault(); doRedo(); }
});
byId('undoBtn').onclick=doUndo;
byId('redoBtn').onclick=doRedo;

/* ---------- import / export / print ---------- */
/* Standalone build: plain browser download via Blob + <a download>. */
async function getDownloads(){
  return { async save({filename, data}){
    const type=/\.csv$/i.test(filename)?'text/csv;charset=utf-8':'application/json;charset=utf-8';
    const url=URL.createObjectURL(new Blob([data],{type}));
    const a=document.createElement('a'); a.href=url; a.download=filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }};
}
function exportSnapshot(){
  return {
    workflowExport: 1, exportedAt: iso(TODAY),
    resources: RES, shifts: SHIFTS, pobCap: POB_CAP, lanes: LANES,
    projects: PROJECTS.map(p=>({id:p.id, name:p.name, status:p.status, statusClass:p.statusClass, tasks:serializeTasks(p.tasks), transfers:serializeTransfers(p.transfers||[]), series:p.series||{}}))
  };
}
function csvEscape(v){ v=String(v==null?'':v); return /[",\r\n]/.test(v) ? '"'+v.replace(/"/g,'""')+'"' : v; }
function exportCSV(){
  const proj=project();
  const rows=[['ID','Phase','Name','Type','Start','End','Duration(d)','Status','%','Resources','Depends on','Notes']];
  leafTasks(proj).forEach(t=>{
    const phase=PHASES.find(p=>p.id===t.phase);
    rows.push([
      t.id, phase?phase.name:t.phase, t.name, t.milestone?'Milestone':'Task',
      iso(t.start), t.milestone?iso(t.start):iso(t.end-1),
      t.milestone?'0':String(t.end-t.start),
      t.milestone?'':statusLabel(t.status), t.milestone?'':String(t.pct),
      (t.resources||[]).map(r=>(RES[r[0]]?RES[r[0]].name:r[0])+' x'+r[1]).join('; '),
      (t.preds||[]).map(pid=>{ const p=proj.tasks.find(x=>x.id===pid); return p?p.name:pid; }).join('; '),
      t.notes||''
    ]);
  });
  return rows.map(r=>r.map(csvEscape).join(',')).join('\r\n');
}
/* Formatted Excel export. Tabs: Instructions, Tasks, Resources, Tracking lanes, Transfers.
   The Tasks / Resources / lane tabs use the same headers Import already maps, so the file round-trips. */
function buildWorkbook(template){
  if(typeof XLSX==='undefined') throw new Error('xlsx-lib');
  const proj=template?{name:'(blank template)',tasks:[],transfers:[],series:{}}:project(), wb=XLSX.utils.book_new();
  const HEAD={font:{bold:true,color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'1F6F6B'}},alignment:{vertical:'center',wrapText:true},border:{bottom:{style:'thin',color:{rgb:'999999'}}}};
  const dayDate=d=>d+25569; // Excel serial number (timezone-proof); formatted as a date via the column's number format below
  function sheet(rows,{widths,dateCols=[],numCols=[],freeze=true,headerRow=0}={}){
    const ws=XLSX.utils.aoa_to_sheet(rows);
    const ref=XLSX.utils.decode_range(ws['!ref']||'A1:A1');
    for(let c=ref.s.c;c<=ref.e.c;c++){
      const h=ws[XLSX.utils.encode_cell({r:headerRow,c})]; if(h) h.s=HEAD;
      for(let r=headerRow+1;r<=ref.e.r;r++){ const cell=ws[XLSX.utils.encode_cell({r,c})]; if(!cell) continue;
        if(dateCols.includes(c)){ cell.z='yyyy-mm-dd'; cell.s={alignment:{horizontal:'left'}}; }
        else if(numCols.includes(c)) cell.s={alignment:{horizontal:'right'}}; }
    }
    ws['!cols']=(widths||[]).map(w=>({wch:w}));
    if(freeze) ws['!views']=[{state:'frozen',ySplit:headerRow+1}];
    ws['!autofilter']={ref:XLSX.utils.encode_range({s:{r:headerRow,c:0},e:ref.e})};
    return ws;
  }
  // 1. Instructions
  const I=[
    [template?'WorkFlow blank template - how to fill it in':'WorkFlow export - how to use this workbook'],
    [template?'Fill in the Tasks tab (the Example tab shows how), then import it: WorkFlow > Import > Excel / CSV.':'Project: '+proj.name+'   |   Exported: '+iso(TODAY)],
    [''],
    ['TABS'],
    ['Tasks',template?'One row per task or milestone. Type over the empty rows; delete nothing in the header row.':'One row per task or milestone. Edit, add or delete rows, then re-import this file (Import > Excel / CSV).'],
    ['Resources','Your resource roster: capacity (max people at once) and shift.'],
    ['Tracking lanes','Daily values for tracking lanes (people on board, beds, hours, spend...). A "<name> limit" column is optional and may change from day to day. Limits only warn, never block.'],
    template?['Example','A filled-in sample of the Tasks tab. It is ignored by Import - copy its style, not its rows.']:['Transfers','Personnel transfers (read-only reference; add or change them in the app).'],
    [''],
    ['MINIMUM INPUTS FOR THE GANTT (Tasks tab)'],
    ['Required','Name  +  any 2 of: Start, End (finish), Duration(d). The third is worked out for you.'],
    ['Optional','Phase, Status, %, Resources, Depends on, Notes. Resources and dependencies are not required.'],
    [''],
    ['COLUMN RULES (Tasks tab)'],
    ['Start / End','Calendar dates. End is the LAST day of the task (inclusive). A milestone has Start = End and Duration = 0.'],
    ['Duration(d)','Calendar days. If you give Start and End, Duration is not needed (0 = milestone).'],
    ['Status','Upcoming, In progress, Complete, Weather hold or Flagged critical.'],
    ['Resources','Names separated by ";" - optionally with a quantity, e.g. "Rigger x2; Welder x1". Unknown names are matched or created during import.'],
    ['Depends on','Names (or IDs) of predecessor tasks separated by ";". Finish-to-start only.'],
    [''],
    ['IMPORTING BACK'],
    ['1','Open WorkFlow > Import > Excel / CSV and choose this file. The Tasks tab is picked automatically.'],
    ['2','Check the column mapping and the review list, then confirm. Your mapping is remembered for files with the same headers.'],
    ['3','For the full backup (all projects, shifts, caps, lanes) use Export > Full workspace (.json) instead.'],
    [''],
    ['Your plans stay in your own browser - nothing is stored on a server. Export regularly to keep a copy.'],
  ];
  const wsI=XLSX.utils.aoa_to_sheet(I);
  wsI['!cols']=[{wch:22},{wch:110}];
  const bold={font:{bold:true}}, title={font:{bold:true,sz:16,color:{rgb:'1F6F6B'}}};
  wsI['A1'].s=title;
  I.forEach((r,i)=>{ if(r.length===1&&r[0]&&i>1&&r[0]===r[0].toUpperCase()) wsI['A'+(i+1)].s={...HEAD}; else if(r.length===2){ wsI['A'+(i+1)].s=bold; wsI['B'+(i+1)].s={alignment:{wrapText:true,vertical:'top'}}; } });
  XLSX.utils.book_append_sheet(wb,wsI,'Instructions');
  // 2. Tasks
  const T=[['ID','Phase','Name','Type','Start','End','Duration(d)','Status','%','Resources','Depends on','Notes']];
  (template?[]:leafTasks(proj)).forEach(t=>{
    const phase=PHASES.find(p=>p.id===t.phase);
    T.push([t.id, phase?phase.name:t.phase, t.name, t.milestone?'Milestone':'Task', dayDate(t.start), dayDate(t.milestone?t.start:t.end-1),
      t.milestone?0:t.end-t.start, t.milestone?'':statusLabel(t.status), t.milestone?'':t.pct,
      (t.resources||[]).map(r=>(RES[r[0]]?RES[r[0]].name:r[0])+' x'+r[1]).join('; '),
      (t.preds||[]).map(pid=>{ const p=proj.tasks.find(x=>x.id===pid); return p?p.name:pid; }).join('; '), t.notes||'']);
  });
  XLSX.utils.book_append_sheet(wb,sheet(T,{widths:[10,18,34,10,12,12,12,16,6,28,30,40],dateCols:[4,5],numCols:[6,8]}),'Tasks');
  // 3. Resources
  const R=[['Resource','Capacity','Shift']];
  if(!template) Object.values(RES).forEach(r=>R.push([r.name,r.cap,r.shift||'']));
  XLSX.utils.book_append_sheet(wb,sheet(R,{widths:[28,10,18],numCols:[1]}),'Resources');
  // 4. Tracking lanes: Date, then a value (+ limit) column per lane
  const lanes=template?[]:LANES.filter(l=>Object.keys(laneValues(proj,l)).length);
  if(template) XLSX.utils.book_append_sheet(wb,sheet([['Date','POB (people)','POB limit']],{widths:[12,16,16],dateCols:[0],numCols:[1,2]}),'Tracking lanes');
  else if(lanes.length){
    const days=[...new Set(lanes.flatMap(l=>Object.keys(laneValues(proj,l)).map(Number)))].sort((a,b)=>a-b);
    const head=['Date'], numCols=[];
    lanes.forEach(l=>{ numCols.push(head.length); head.push(l.name+(l.unit?' ('+l.unit+')':'')); numCols.push(head.length); head.push(l.name+' limit'); });
    const L=[head];
    days.forEach(d=>{ const row=[dayDate(d)]; lanes.forEach(l=>{ const v=laneValues(proj,l)[d], lim=laneLimitAt(l,d); row.push(v==null?'':v, v==null||lim==null?'':lim); }); L.push(row); });
    XLSX.utils.book_append_sheet(wb,sheet(L,{widths:[12].concat(head.slice(1).map(()=>16)),dateCols:[0],numCols}),'Tracking lanes');
  }
  if(template){ // worked example - its own tab so Import never picks it up as your data
    const d=D('2027-03-01'), E=[['ID','Phase','Name','Type','Start','End','Duration(d)','Status','%','Resources','Depends on','Notes'],
      ['1','Prep','Mobilize crew','Task',d+25569,d+27+25569,3,'Upcoming',0,'Crew x10','','Any 2 of Start / End / Duration is enough'],
      ['2','Prep','Equipment arrives','Milestone',d+3+25569,d+3+25569,0,'','','','Mobilize crew','Milestone = Duration 0'],
      ['3','Main','Install spool','Task',d+4+25569,'',5,'Upcoming',0,'Welder x2; Rigger x1','Equipment arrives','End worked out from Start + Duration'],
      ['4','Main','Pressure test','Task','',d+12+25569,2,'Upcoming',0,'','Install spool','Start worked out from End - Duration']];
    E[1][4]=d+25569; E[1][5]=d+2+25569; E[3][5]=''; 
    XLSX.utils.book_append_sheet(wb,sheet(E,{widths:[6,10,22,11,12,12,12,12,6,24,22,44],dateCols:[4,5],numCols:[6,8]}),'Example');
    return wb;
  }
  // 5. Transfers
  const X=[['Date','Mode','Label','People']];
  (proj.transfers||[]).slice().sort((a,b)=>a.day-b.day).forEach(x=>X.push([dayDate(x.day),x.mode==='heli'?'Helicopter':'Vessel',x.label||'',(x.manifest||[]).length]));
  XLSX.utils.book_append_sheet(wb,sheet(X,{widths:[12,12,30,8],dateCols:[0],numCols:[3]}),'Transfers');
  return wb;
}
async function doDownloadTemplate(){
  try{
    const data=XLSX.write(buildWorkbook(true),{bookType:'xlsx',type:'array',cellStyles:true});
    const url=URL.createObjectURL(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    const a=document.createElement('a'); a.href=url; a.download='workflow-template.xlsx'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000); showToast('✓ Downloaded workflow-template.xlsx');
  }catch(e){ showToast(e&&e.message==='xlsx-lib'||typeof XLSX==='undefined'?'Excel writer failed to load - check your connection and reload.':'✗ Template download failed.'); }
}
async function doExportXlsx(){
  try{
    const wb=buildWorkbook();
    const data=XLSX.write(wb,{bookType:'xlsx',type:'array',cellStyles:true});
    const url=URL.createObjectURL(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    const a=document.createElement('a'); a.href=url; a.download=project().id+'-workflow.xlsx'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000); showToast('✓ Exported '+project().id+'-workflow.xlsx');
  }catch(e){ showToast(e&&e.message==='xlsx-lib'?'Excel writer failed to load - check your connection and reload.':'✗ Excel export failed.'); }
}
async function doExportJSON(){
  const dl=await getDownloads();
  if(!dl){ showToast('Downloads are not available in this view.'); return; }
  try{ await dl.save({filename:'workflow-export.json', data:JSON.stringify(exportSnapshot(), null, 2)}); showToast('✓ Exported workflow-export.json'); }
  catch(e){ if(!e || e.code!=='declined') showToast('✗ Export failed.'); }
}
async function doExportCSV(){
  const dl=await getDownloads();
  if(!dl){ showToast('Downloads are not available in this view.'); return; }
  try{ await dl.save({filename:project().id+'-tasks.csv', data:exportCSV()}); showToast('✓ Exported '+project().id+'-tasks.csv'); }
  catch(e){ if(!e || e.code!=='declined') showToast('✗ Export failed.'); }
}
function importSnapshot(obj){
  if(!obj || typeof obj!=='object' || !Array.isArray(obj.projects)) throw new Error('not a WorkFlow export');
  if(obj.resources && Object.keys(obj.resources).length) RES=obj.resources;
  if(Array.isArray(obj.shifts) && obj.shifts.length) SHIFTS=obj.shifts;
  if(typeof obj.pobCap==='number') POB_CAP=obj.pobCap;
  if(Array.isArray(obj.lanes)) LANES=obj.lanes;
  let addedNew=false;
  obj.projects.forEach(op=>{
    const tasks=deserializeTasks(op.tasks||[]), transfers=deserializeTransfers(op.transfers||[]);
    const existing=PROJECTS.find(p=>p.id===op.id);
    if(existing){
      existing.tasks=tasks; existing.transfers=transfers; existing.series=op.series||{};
      if(op.name) existing.name=op.name;
      if(op.status){ existing.status=op.status; existing.statusClass=statusClassFor(op.status); }
      persistProject(existing);
    } else {
      const status=op.status||'Active';
      const np={id:op.id, name:op.name||op.id, status, statusClass:statusClassFor(status), tasks, transfers, series:op.series||{}};
      PROJECTS.push(np); persistProject(np); addedNew=true;
    }
  });
  if(addedNew) persistProjectIndex();
  persistConfig();
}

function byId(id){return document.getElementById(id);}
/* Self-heals rather than ever returning undefined: PROJECTS can never be empty (the last
   project can't be deleted — see pjDelete), so if state.projectId ever drifts from it
   (the loadState() early-return bug fixed above was one real way that happened), fall
   back to the first project and correct state on the spot instead of letting every
   caller's proj.tasks / proj.transfers access crash. */
function project(){
  let p=PROJECTS.find(x=>x.id===state.projectId);
  if(!p && PROJECTS.length){ state.projectId=PROJECTS[0].id; p=PROJECTS[0]; }
  return p;
}
function rangeOf(proj){
  const real=leafTasks(proj);
  if(!real.length) return {start:TODAY-5, end:TODAY+25};
  let min=Infinity,max=-Infinity;
  real.forEach(x=>{min=Math.min(min,x.start); max=Math.max(max,x.end);});
  LANES.filter(l=>!l.hidden).forEach(l=>Object.keys(laneValues(proj,l)).forEach(k=>{ min=Math.min(min,+k); max=Math.max(max,+k+1); }));
  return {start:min-3, end:max+4};
}
function pillClass(s){return {done:'p-done',hold:'p-hold',critical:'p-critical',progress:'p-progress',upcoming:'p-upcoming'}[s]||'p-upcoming';}
function statusLabel(s){return {done:'Complete',hold:'Weather hold',critical:'Flagged critical',progress:'In progress',upcoming:'Upcoming'}[s]||s;}
// Reassigns rather than mutating in place (no .unshift() on the existing array) — belt-
// and-suspenders alongside the deserializeTasks fix above, so this stays safe even if some
// other code path ever hands it a task whose history array wasn't freshly cloned.
function pushHistory(it,text){ it.history=[{date:iso(TODAY), text:'By You — '+text}, ...(it.history||[])]; }
function showToast(msg){ const el=byId('toast'); el.textContent=msg; el.classList.add('show'); clearTimeout(showToast._t); showToast._t=setTimeout(()=>el.classList.remove('show'),2600); }

/* ---------- resource math ---------- */
function dailyDemand(proj, rk){
  const days={};
  proj.tasks.filter(x=>!x.milestone && !x.group).forEach(x=>{
    (x.resources||[]).forEach(([rid,c])=>{ if(rid===rk){ for(let d=x.start; d<x.end; d++) days[d]=(days[d]||0)+c; } });
  });
  return days;
}
function computeOverallocation(proj){
  const flagged=new Set(), detail={};
  Object.keys(RES).forEach(rk=>{
    const days=dailyDemand(proj,rk);
    const over=Object.entries(days).map(([d,c])=>[Number(d),c]).filter(([d,c])=>c>RES[rk].cap);
    if(over.length){flagged.add(rk); detail[rk]=over;}
  });
  return {flagged, detail};
}
function totalHeadcountByDay(proj){
  const days={};
  proj.tasks.filter(x=>!x.milestone && !x.group).forEach(x=>{
    (x.resources||[]).forEach(([rid,c])=>{ for(let d=x.start; d<x.end; d++) days[d]=(days[d]||0)+c; });
  });
  return days;
}
/* ---------- tracking lanes ---------- */
function laneLimitAt(lane, day){
  let lim=(lane.limit==null||lane.limit==='')?null:Number(lane.limit);
  (lane.steps||[]).slice().sort((a,b)=>a.from-b.from).forEach(s=>{ if(s.from<=day) lim=s.limit==null?null:Number(s.limit); });
  return lim;
}
function laneValues(proj, lane){ return (proj.series&&proj.series[lane.id])||{}; }
function laneBreaches(proj, lane){
  const vals=laneValues(proj,lane);
  const over=Object.keys(vals).map(Number).filter(d=>{ const lim=laneLimitAt(lane,d); return lim!=null && vals[d]>lim; }).sort((a,b)=>a-b);
  return {over, count:Object.keys(vals).length};
}
/* Merge imported points into a lane: creates the lane if needed; per-day limits become time-varying steps. */
function applyLanePoints(proj, laneSpec, points){
  let lane=LANES.find(l=>l.id===laneSpec.id);
  if(!lane){ lane={id:uid('lane'), name:laneSpec.name, unit:laneSpec.unit||'', limit:null, steps:[], hidden:false}; LANES.push(lane); }
  if(laneSpec.fixedLimit!=null) lane.limit=laneSpec.fixedLimit;
  proj.series=proj.series||{}; const vals=proj.series[lane.id]=proj.series[lane.id]||{};
  points.forEach(p=>{ vals[p.day]=p.value; });
  const capPts=points.filter(p=>p.cap!=null).sort((a,b)=>a.day-b.day);
  if(capPts.length && laneSpec.fixedLimit==null){ // run-length the per-day limit into steps (limit that changes over time)
    const steps=(lane.steps||[]).filter(s=>s.from<capPts[0].day||s.from>capPts[capPts.length-1].day); let prev=undefined;
    capPts.forEach(p=>{ if(p.cap!==prev){ steps.push({from:p.day,limit:p.cap}); prev=p.cap; } });
    lane.steps=steps.sort((a,b)=>a.from-b.from);
  }
  persistConfig(); persistProject(proj);
  return lane;
}
function mapEscSafe(s){ return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function pobBreaches(proj){
  const days=totalHeadcountByDay(proj);
  const over=Object.entries(days).map(([d,c])=>[Number(d),c]).filter(([d,c])=>c>POB_CAP);
  const peak=Object.values(days).reduce((a,b)=>Math.max(a,b),0);
  return {over, peak};
}

/* ---------- shell: sidebar / tabs / toolbar / POB banner ---------- */
function renderSidebar(){
  const list=byId('projList'); list.innerHTML='';
  PROJECTS.forEach(p=>{
    const row=document.createElement('div'); row.className='proj-row';
    const btn=document.createElement('button');
    btn.className='proj-item'+(p.id===state.projectId?' active':'');
    btn.innerHTML=`<span class="proj-dot ${mapEscSafe(p.statusClass)}"></span><span class="proj-meta"><span class="name">${mapEscSafe(p.name)}</span><span class="status">${mapEscSafe(p.status)}</span></span>`;
    btn.onclick=()=>{ state.projectId=p.id; state.selectedId=null; state.multiSel.clear(); state.creatingGroup=false; state.moveMenuOpen=false; state.renamingGroupId=null; renderAll(); };
    const editBtn=document.createElement('button'); editBtn.className='proj-edit-btn'; editBtn.textContent='✎'; editBtn.title='Edit project';
    editBtn.onclick=(e)=>{ e.stopPropagation(); openProjModal(p.id); };
    row.appendChild(btn); row.appendChild(editBtn);
    list.appendChild(row);
  });
}
function switchTab(tab){
  state.tab=tab;
  document.querySelectorAll('#tabbar button').forEach(b=>b.classList.toggle('active', b.dataset.tab===tab));
  document.querySelectorAll('.tabpanel').forEach(p=>p.classList.toggle('active', p.id==='panel-'+tab));
  renderAll();
}
function renderPobBanner(){
  const proj=project(); const banner=byId('pobBanner');
  if(!(state.showPOB||LANES.some(l=>!l.hidden)) || !leafTasks(proj).length){ banner.classList.remove('show'); return; }
  const {over,peak}=pobBreaches(proj);
  const laneMsgs=LANES.filter(l=>!l.hidden).map(l=>({l, n:laneBreaches(proj,l).over.length})).filter(x=>x.n).map(x=>`${x.l.name} over its limit on ${x.n} day(s)`);
  const pobOver=state.showPOB && over.length;
  if(pobOver||laneMsgs.length){
    banner.classList.add('show');
    const parts=[]; if(over.length && state.showPOB) parts.push(`POB exceeds cap on ${over.length} day(s) this schedule — peak ${peak} / cap ${POB_CAP}`);
    banner.innerHTML=`⚠ ${parts.concat(laneMsgs).map(mapEscSafe).join(' · ')}<button id="pobJump">View in Resources</button>`;
    byId('pobJump').onclick=()=>switchTab('resources');
  } else banner.classList.remove('show');
}
function renderToolbar(){
  const proj=project();
  byId('projTitle').textContent=proj.name;
  const tc=proj.tasks.filter(x=>!x.milestone && !x.group).length, mc=proj.tasks.filter(x=>x.milestone).length;
  byId('projSub').textContent=proj.status+(leafTasks(proj).length? ` · ${tc} tasks, ${mc} milestones` : ' · no schedule yet');
  const extra=byId('toolbarExtra'); extra.innerHTML='';
  const importBtn=document.createElement('button'); importBtn.className='btn ghost small'; importBtn.textContent='Import';
  importBtn.title='Import from a WorkFlow backup, an Excel/CSV file, or pasted text'; importBtn.onclick=()=>openImportModal();
  const exportBtn=document.createElement('button'); exportBtn.className='btn ghost small'; exportBtn.textContent='Export';
  exportBtn.title='Export this workspace or the current project’s tasks'; exportBtn.onclick=()=>byId('exportModalScrim').classList.add('open');
  const printBtn=document.createElement('button'); printBtn.className='btn ghost small'; printBtn.textContent='Print';
  printBtn.title='Print or save as PDF. If this button does nothing, use your browser’s own Print command (Ctrl/Cmd+P) instead — the page is styled for it either way.';
  printBtn.onclick=()=>{ try{ window.print(); }catch(e){ showToast('Use your browser’s Print command (Ctrl/Cmd+P) instead.'); } };
  extra.appendChild(importBtn); extra.appendChild(exportBtn); extra.appendChild(printBtn);
  if(state.tab==='gantt'){
    const xferToggle=document.createElement('button'); xferToggle.className='chip'+(state.showTransfers?' ok':''); xferToggle.style.cursor='pointer';
    xferToggle.textContent=(state.showTransfers?'👁 Personnel Transfers: On':'Personnel Transfers: Off');
    xferToggle.title='Show or hide the Personnel Transfers row — shown, it stays frozen at the top while you scroll';
    xferToggle.onclick=()=>{ state.showTransfers=!state.showTransfers; renderAll(); };
    extra.appendChild(xferToggle);
  }
  if(state.tab==='gantt'||state.tab==='resources'){
    const pobToggle=document.createElement('button'); pobToggle.className='chip'+(state.showPOB?' ok':''); pobToggle.style.cursor='pointer';
    pobToggle.textContent=(state.showPOB?'👁 POB tracking: On':'POB tracking: Off');
    pobToggle.title='Show or hide the POB (persons on board) row — shown, it stays frozen at the top while you scroll';
    pobToggle.onclick=()=>{ state.showPOB=!state.showPOB; renderAll(); };
    extra.appendChild(pobToggle);
  }
  if(state.tab==='gantt'){
    const zoomSeg=document.createElement('div'); zoomSeg.className='seg';
    ['day','week','month'].forEach(z=>{
      const b=document.createElement('button'); b.textContent=z[0].toUpperCase()+z.slice(1); b.className=state.zoom===z?'active':'';
      b.onclick=()=>{ state.zoom=z; renderGantt(); renderToolbar(); };
      zoomSeg.appendChild(b);
    });
    extra.appendChild(zoomSeg);
    const colBtn=document.createElement('button'); colBtn.className='chip'+(state.visibleCols.size?' ok':''); colBtn.style.cursor='pointer';
    colBtn.textContent='Columns'+(state.visibleCols.size?` (${state.visibleCols.size})`:'');
    colBtn.title='Show extra fields inline beside each task, editable in place';
    colBtn.onclick=(e)=>{ e.stopPropagation(); toggleColPicker(colBtn); };
    extra.appendChild(colBtn);
    if(proj.tasks.length){
      const {flagged}=computeOverallocation(proj);
      if(flagged.size){
        const chip=document.createElement('div'); chip.className='chip warn';
        chip.textContent=`⚠ ${flagged.size} resource${flagged.size>1?'s':''} over capacity`;
        chip.onclick=()=>switchTab('resources');
        extra.appendChild(chip);
      }
    }
    const addTask=document.createElement('button'); addTask.className='btn primary small'; addTask.textContent='+ Task';
    addTask.onclick=()=>openTaskModal({milestone:false});
    const addMs=document.createElement('button'); addMs.className='btn ghost small'; addMs.textContent='+ Milestone';
    addMs.onclick=()=>openTaskModal({milestone:true});
    extra.appendChild(addTask); extra.appendChild(addMs);
  } else if(state.tab==='resources'){
    const addRes=document.createElement('button'); addRes.className='btn primary small'; addRes.textContent='+ Resource';
    addRes.onclick=()=>openResModal(null);
    extra.appendChild(addRes);
  }
}

/* ---------- shared axis builder ---------- */
function buildAxisRow(cornerLabel, rangeStart, totalDays, pxPerDay, zoom){
  const axisRow=document.createElement('div'); axisRow.className='axis-row';
  const corner=document.createElement('div'); corner.className='axis-corner';
  if(cornerLabel==='Task / Phase'){ // only the Gantt tab's label column is resizable — Resources' stays fixed at 280px (see computeLabelWidth's scoping note)
    corner.classList.add('axis-corner-split');
    const nameCell=document.createElement('div'); nameCell.className='axis-corner-cell'; nameCell.style.flex=`0 0 ${state.nameColWidth}px`; nameCell.textContent=cornerLabel;
    const colResize=document.createElement('div'); colResize.className='col-resize-handle'; colResize.title='Drag to resize the Task/Phase column';
    attachNameColResize(colResize);
    nameCell.appendChild(colResize);
    corner.appendChild(nameCell);
    INLINE_COLS.forEach(c=>{
      if(!state.visibleCols.has(c.key)) return;
      const cell=document.createElement('div'); cell.className='axis-corner-cell'; cell.style.flex=`0 0 ${colWidth(c.key)}px`; cell.textContent=c.label;
      const resize=document.createElement('div'); resize.className='col-resize-handle'; resize.title=`Drag to resize the ${c.label} column`;
      attachColResize(resize, c.key);
      cell.appendChild(resize);
      corner.appendChild(cell);
    });
  } else {
    corner.textContent=cornerLabel;
  }
  const dates=document.createElement('div'); dates.className='axis-dates'; dates.style.width=(totalDays*pxPerDay)+'px';
  for(let i=0;i<=totalDays;i++){
    const dnum=rangeStart+i, dt=dayToDate(dnum), dow=dt.getUTCDay();
    let show=false, strong=false, label='';
    if(zoom==='day'){ show=true; strong=(dow===1); label=String(dt.getUTCDate()); }
    else if(zoom==='week'){ if(dow===1){show=true; strong=true; label=MONTHS[dt.getUTCMonth()]+' '+dt.getUTCDate();} }
    else { if(dt.getUTCDate()===1){show=true; strong=true; label=MONTHS[dt.getUTCMonth()]+" '"+String(dt.getUTCFullYear()).slice(2);} }
    if(!show) continue;
    const tick=document.createElement('div'); tick.className='axis-tick'+(strong?' strong':''); tick.style.left=(i*pxPerDay)+'px'; dates.appendChild(tick);
    const lab=document.createElement('div'); lab.className='axis-label'+(strong?' strong':''); lab.style.left=(i*pxPerDay+4)+'px'; lab.textContent=label; dates.appendChild(lab);
  }
  axisRow.appendChild(corner); axisRow.appendChild(dates);
  return axisRow;
}

/* ---------- Gantt tab ---------- */
function buildVisibleRows(proj){
  // Personnel Transfers / POB used to be entries here, sharing the same scrollable list
  // as everything else with position:sticky doing the "stay visible" work. That never
  // reliably held (reported: they scroll away instead of freezing) — sticky nested this
  // deep inside a flex row, inside a relatively-positioned wrapper, inside the scroll
  // container turned out to be exactly the kind of nested-sticky situation LL-009 already
  // warned about once for this same feature. They're built separately now — see
  // renderGanttFrozen — genuinely outside the scrolling area instead of asking a CSS
  // technique to hold across that much nesting.
  const rows=[];
  PHASES.forEach(phase=>{
    const all=proj.tasks.filter(x=>x.phase===phase.id);
    const leafCount=all.filter(x=>!x.group).length;
    if(!leafCount) return;
    rows.push({type:'phase', id:'ph-'+phase.id, phase, count:leafCount});
    if(state.collapsed.has(phase.id)) return;
    // top-level = groups and ungrouped leaves; a group's own children render right
    // beneath it (indented) when it's expanded — single level of nesting, on purpose.
    const top=all.filter(x=>!x.parent).sort((a,b)=>{
      const as=a.group?rollupOf(proj,a).start:a.start, bs=b.group?rollupOf(proj,b).start:b.start;
      if(a.sortIndex!=null && b.sortIndex!=null) return a.sortIndex-b.sortIndex;
      if(a.sortIndex!=null) return -1; if(b.sortIndex!=null) return 1;
      return as-bs;
    });
    top.forEach(x=>{
      if(x.group){
        const kids=childrenOf(proj,x.id).sort((a,b)=>{
          if(a.sortIndex!=null && b.sortIndex!=null) return a.sortIndex-b.sortIndex;
          if(a.sortIndex!=null) return -1; if(b.sortIndex!=null) return 1;
          return a.start-b.start;
        });
        rows.push({type:'group', id:x.id, item:x, phase, count:kids.length});
        if(!x.collapsed) kids.forEach(k=>rows.push({type:k.milestone?'milestone':'task', id:k.id, item:k, phase, indent:true}));
      } else {
        rows.push({type:x.milestone?'milestone':'task', id:x.id, item:x, phase});
      }
    });
  });
  return rows;
}
function heightOf(r){ return r.type==='phase'?PHASE_H : ROW_H; }

/* ---------- optional inline columns (Start/End/Days/%/Status/WBS) rendered beside a task's
   name when toggled on via the Columns picker — each editable field commits immediately
   (writes history + persists), same as a drag or a drawer save; no separate "confirm" step. */
function inlineEditDate(it, field, val){
  const proj=project();
  if(it.milestone){ if(field!=='start') return; it.start=D(val); it.end=it.start; }
  else if(field==='start'){ const ns=D(val); if(ns>=it.end) return; it.start=ns; }
  else { const ne=D(val)+1; if(ne<=it.start) return; it.end=ne; }
  pushHistory(it, `${field==='start'?'Start':'End'} changed to ${fmtShort(field==='start'?it.start:it.end-1)} (inline edit).`);
  persistProject(proj); renderAll();
}
function inlineEditPct(it, val){
  const proj=project();
  let p=Math.max(0,Math.min(100, Number(val)||0));
  if(it.status==='done') p=100; if(it.status==='upcoming') p=0;
  it.pct=p; pushHistory(it, `Progress → ${p}% (inline edit).`);
  persistProject(proj); renderAll();
}
function inlineEditStatus(it, val){
  const proj=project();
  it.status=val;
  if(val==='done') it.pct=100; if(val==='upcoming') it.pct=0;
  pushHistory(it, `Status → ${statusLabel(val)} (inline edit).`);
  persistProject(proj); renderAll();
}
function buildInlineCols(it){
  const cells=[];
  INLINE_COLS.forEach(c=>{
    if(!state.visibleCols.has(c.key)) return;
    const cell=document.createElement('div'); cell.className='icol'; cell.style.flex=`0 0 ${colWidth(c.key)}px`;
    cell.addEventListener('click', e=>e.stopPropagation());
    if(c.key==='wbs'){
      cell.classList.add('wbs-ref'); cell.textContent=it.wbsRef||'—'; if(it.wbsRef) cell.title='WBS '+it.wbsRef;
    } else if(c.key==='srcDur'){
      cell.classList.add('wbs-ref'); cell.textContent=it.sourceDuration||'—'; if(it.sourceDuration) cell.title='As stated in the imported source: '+it.sourceDuration;
    } else if(it.milestone && c.key!=='start'){
      cell.textContent='—';
    } else if(c.key==='start'){
      const inp=document.createElement('input'); inp.type='date'; inp.value=iso(it.start);
      inp.onchange=()=>inlineEditDate(it,'start',inp.value);
      cell.appendChild(inp);
    } else if(c.key==='end'){
      const inp=document.createElement('input'); inp.type='date'; inp.value=iso(it.end-1);
      inp.onchange=()=>inlineEditDate(it,'end',inp.value);
      cell.appendChild(inp);
    } else if(c.key==='days'){
      cell.classList.add('wbs-ref'); cell.textContent=(it.end-it.start)+'d';
    } else if(c.key==='pct'){
      const inp=document.createElement('input'); inp.type='number'; inp.min=0; inp.max=100; inp.value=it.pct;
      inp.onchange=()=>inlineEditPct(it, inp.value);
      cell.appendChild(inp);
    } else if(c.key==='status'){
      const sel=document.createElement('select');
      sel.innerHTML=['upcoming','progress','hold','critical','done'].map(s=>`<option value="${s}"${s===it.status?' selected':''}>${statusLabel(s)}</option>`).join('');
      sel.onchange=()=>inlineEditStatus(it, sel.value);
      cell.appendChild(sel);
    }
    cells.push(cell);
  });
  return cells;
}

/* Personnel Transfers / POB — genuinely outside #boardScroll (the scrolling element),
   not just visually pinned inside it via position:sticky. That was the previous approach
   and it never reliably held (reported: they scroll away instead of freezing) — see the
   comment in buildVisibleRows. Being outside the scroller means they can't scroll
   vertically by construction, but they still need to track its HORIZONTAL scroll, so each
   row's timeline is clipped (.gantt-frozen .row{overflow:hidden}) and shifted with a
   transform kept in sync by syncFrozenScroll (wired once to #boardScroll's scroll event). */
function renderGanttFrozen(proj, rangeStart, rangeEnd, pxPerDay, totalWidth){
  const wrap=byId('ganttFrozen'); wrap.innerHTML='';
  if(state.showTransfers){
    const row=document.createElement('div'); row.className='row transfer-row';
    const label=document.createElement('div'); label.className='row-label';
    label.innerHTML=`<span class="name">✈ Personnel Transfers</span>`;
    const addBtn=document.createElement('button'); addBtn.className='addrow-btn'; addBtn.textContent='+'; addBtn.title='Add a transfer';
    addBtn.onclick=(e)=>{ e.stopPropagation(); openTransferModal(null); };
    label.appendChild(addBtn);
    const tl=document.createElement('div'); tl.className='row-timeline'; tl.style.width=totalWidth+'px';
    const byDay={};
    (proj.transfers||[]).forEach(x=>{ (byDay[x.day]=byDay[x.day]||[]).push(x); });
    Object.values(byDay).forEach(list=>{
      list.forEach((x,i)=>{
        const cx=(x.day-rangeStart)*pxPerDay + pxPerDay*0.3 + i*13;
        const mk=document.createElement('div'); mk.className='transfer-marker '+x.mode; mk.style.left=cx+'px'; mk.textContent=x.mode==='heli'?'✈':'⛴';
        mk.onclick=(e)=>openTransferPopover(e,x);
        tl.appendChild(mk);
      });
    });
    row.appendChild(label); row.appendChild(tl); wrap.appendChild(row);
  }
  if(state.showPOB){
    const row=document.createElement('div'); row.className='row pob-row';
    const label=document.createElement('div'); label.className='row-label';
    label.innerHTML=`<span class="name">⚠ Total (POB)</span>`;
    const tl=document.createElement('div'); tl.className='row-timeline'; tl.style.width=totalWidth+'px';
    const totals=totalHeadcountByDay(proj);
    let d=rangeStart;
    while(d<rangeEnd){
      let runStart=d, val=totals[d]||0;
      while(d<rangeEnd && (totals[d]||0)===val) d++;
      if(val>0){
        const left=(runStart-rangeStart)*pxPerDay, width=(d-runStart)*pxPerDay, ratio=val/POB_CAP;
        const cell=document.createElement('div'); cell.className='heat-cell';
        cell.style.left=left+'px'; cell.style.width=Math.max(width-1,2)+'px'; cell.style.top='6px'; cell.style.height='22px';
        cell.style.background=ratio>1?'var(--critical)':ratio>=0.75?'var(--hold)':'var(--accent-dim)';
        cell.title=`${val} / ${POB_CAP} POB, ${fmtShort(runStart)}–${fmtShort(d-1)}`;
        if(width>=14){ const lbl=document.createElement('span'); lbl.className='heat-value'; lbl.textContent=val; cell.appendChild(lbl); }
        tl.appendChild(cell);
        if(ratio>1){
          const badge=document.createElement('div'); badge.className='heat-badge'; badge.textContent='!'; badge.style.left=(left+width/2-7)+'px';
          badge.title=`Over POB: ${val} vs ${POB_CAP}`;
          tl.appendChild(badge);
        }
      }
    }
    row.appendChild(label); row.appendChild(tl); wrap.appendChild(row);
  }
  LANES.filter(l=>!l.hidden).forEach(lane=>{
    const row=document.createElement('div'); row.className='row pob-row lane-row';
    const label=document.createElement('div'); label.className='row-label';
    const nm=document.createElement('span'); nm.className='name'; nm.textContent=lane.name+(lane.unit?' ('+lane.unit+')':''); label.appendChild(nm);
    const tl=document.createElement('div'); tl.className='row-timeline'; tl.style.width=totalWidth+'px';
    drawLaneRuns(tl, laneValues(proj,lane), d=>laneLimitAt(lane,d), lane.name, rangeStart, rangeEnd, pxPerDay, true);
    row.appendChild(label); row.appendChild(tl); wrap.appendChild(row);
  });
  syncFrozenScroll();
}
/* One run = consecutive days with the same value AND the same limit, so a limit that steps mid-run still shows. */
function drawLaneRuns(tl, vals, limitAt, name, rangeStart, rangeEnd, pxPerDay, frozen){
  let d=rangeStart;
  while(d<rangeEnd){
    const runStart=d, val=vals[d], lim=limitAt(d);
    while(d<rangeEnd && vals[d]===val && limitAt(d)===lim) d++;
    if(val==null) continue;
    const left=(runStart-rangeStart)*pxPerDay, width=(d-runStart)*pxPerDay, ratio=lim?val/lim:0;
    const cell=document.createElement('div'); cell.className='heat-cell';
    cell.style.left=left+'px'; cell.style.width=Math.max(width-1,2)+'px';
    if(frozen){ cell.style.top='6px'; cell.style.height='22px'; }
    cell.style.background=ratio>1?'var(--critical)':ratio>=0.75?'var(--hold)':'var(--accent-dim)';
    cell.title=`${name}: ${val}${lim!=null?' / limit '+lim:' (no limit)'}, ${fmtShort(runStart)}–${fmtShort(d-1)}`;
    if(width>=14){ const lbl=document.createElement('span'); lbl.className='heat-value'; lbl.textContent=val; cell.appendChild(lbl); }
    tl.appendChild(cell);
    if(ratio>1){ const b=document.createElement('div'); b.className='heat-badge'; b.textContent='!'; b.style.left=(left+width/2-7)+'px'; b.title=`Over limit: ${val} vs ${lim}`; tl.appendChild(b); }
  }
}
function syncFrozenScroll(){
  const sl=byId('boardScroll').scrollLeft;
  document.querySelectorAll('#ganttFrozen .row-timeline').forEach(tl=>{ tl.style.transform='translateX(-'+sl+'px)'; });
}
byId('boardScroll').addEventListener('scroll', syncFrozenScroll);

function renderGantt(){
  const proj=project();
  const content=byId('boardContent'); content.innerHTML='';
  if(!leafTasks(proj).length){
    content.innerHTML=`<div class="empty-state" style="height:calc(100vh - 180px)"><div class="icon">＋</div><h3>No schedule yet</h3><p>${mapEscSafe(proj.name)} doesn't have a build-out in WorkFlow yet. Add a task to get started, or switch back to see a populated project.</p><button class="btn primary" id="emptyAdd">+ Add first task</button></div>`;
    byId('emptyAdd').onclick=()=>openTaskModal({milestone:false});
    byId('ganttFrozen').innerHTML='';
    return;
  }
  const {start:rangeStart, end:rangeEnd}=rangeOf(proj);
  const pxPerDay=PX[state.zoom], totalDays=rangeEnd-rangeStart, totalWidth=totalDays*pxPerDay;
  const rows=buildVisibleRows(proj);
  let y=0; const layout={};
  rows.forEach(r=>{ const h=heightOf(r); layout[r.id]={y,h}; y+=h; });
  const rowsHeight=y;
  state.rowLayout=layout; state.rowRangeStart=rangeStart; state.rowPxPerDay=pxPerDay;
  byId('panel-gantt').style.setProperty('--label-w', computeLabelWidth()+'px'); // scoped to this tab only — Resources' own .row-label/.axis-corner must stay at 280px

  content.appendChild(buildAxisRow('Task / Phase', rangeStart, totalDays, pxPerDay, state.zoom));
  renderGanttFrozen(proj, rangeStart, rangeEnd, pxPerDay, totalWidth);

  const rowsWrap=document.createElement('div'); rowsWrap.className='rows-wrap';
  rows.forEach(r=>{
    const row=document.createElement('div');
    row.className='row '+(r.type==='phase'?'phase-row':r.type==='group'?'group-row':(r.type==='milestone'?'milestone-row':'task-row'));
    const label=document.createElement('div'); label.className='row-label';
    const tl=document.createElement('div'); tl.className='row-timeline'; tl.style.width=totalWidth+'px';

    if(r.type==='phase'){
      row.dataset.rowId=r.phase.id; // a phase is a valid drag/indent/"Move to" target too, same as a group
      label.innerHTML=`<span class="chevron">${state.collapsed.has(r.phase.id)?'+':'−'}</span><span class="phase-swatch-btn" title="Click to change this phase's color"></span><span class="name">${mapEscSafe(r.phase.name)}</span><span class="dur mono">${r.count}</span>`;
      const swatchEl=label.querySelector('.phase-swatch-btn'); swatchEl.style.background=r.phase.color;
      swatchEl.addEventListener('click', e=>{ e.stopPropagation(); openPhaseColorPicker(r.phase, swatchEl); });
      if(PHASE_DEFAULT_COLORS[r.phase.id] && r.phase.color!==PHASE_DEFAULT_COLORS[r.phase.id]){
        const resetBtn=document.createElement('button'); resetBtn.className='phase-color-reset'; resetBtn.textContent='↺'; resetBtn.title='Reset to default color';
        resetBtn.addEventListener('click', e=>{ e.stopPropagation(); resetPhaseColor(r.phase); });
        label.appendChild(resetBtn);
      }
      const addBtn=document.createElement('button'); addBtn.className='addrow-btn'; addBtn.textContent='+'; addBtn.title='Add task to this phase';
      addBtn.onclick=(e)=>{ e.stopPropagation(); openTaskModal({milestone:false, phase:r.phase.id}); };
      label.appendChild(addBtn);
      row.onclick=()=>{ state.collapsed.has(r.phase.id)?state.collapsed.delete(r.phase.id):state.collapsed.add(r.phase.id); renderGantt(); };
      const proll=phaseRollup(proj,r.phase.id);
      const pleft=(proll.start-rangeStart)*pxPerDay, pwidth=Math.max((proll.end-proll.start)*pxPerDay,10);
      const psbar=document.createElement('div'); psbar.className='summary-bar phase-summary-bar';
      psbar.style.left=pleft+'px'; psbar.style.width=pwidth+'px'; psbar.style.setProperty('--phase-c', r.phase.color);
      psbar.innerHTML='<div class="beam"></div><div class="cap l"></div><div class="cap r"></div>';
      tl.appendChild(psbar);
    } else if(r.type==='group'){
      const g=r.item, roll=rollupOf(proj,g);
      row.dataset.rowId=g.id;
      label.insertAdjacentHTML('beforeend', `<span class="chevron">${g.collapsed?'+':'−'}</span><span class="phase-swatch" style="background:${mapEscSafe(r.phase.color)}"></span>`);
      if(state.renamingGroupId===g.id){
        const input=document.createElement('input'); input.type='text'; input.value=g.name; input.className='group-rename-input';
        input.addEventListener('click', e=>e.stopPropagation());
        const commit=()=>{ const v=input.value.trim(); if(v) g.name=v; state.renamingGroupId=null; persistProject(proj); renderGantt(); };
        input.addEventListener('blur', commit);
        input.addEventListener('keydown', e=>{ if(e.key==='Enter') commit(); if(e.key==='Escape'){ state.renamingGroupId=null; renderGantt(); } });
        label.appendChild(input);
        setTimeout(()=>{ input.focus(); input.select(); },0);
      } else {
        const nameSpan=document.createElement('span'); nameSpan.className='name group-name'; nameSpan.textContent=g.name; nameSpan.title='Click to rename';
        nameSpan.addEventListener('click', e=>{ e.stopPropagation(); state.renamingGroupId=g.id; renderGantt(); });
        label.appendChild(nameSpan);
      }
      const badge=document.createElement('span'); badge.className='group-count'; badge.textContent=r.count;
      label.appendChild(badge);
      const delBtn=document.createElement('button'); delBtn.className='group-delete-btn'; delBtn.title='Delete this group — its tasks are kept, just ungrouped'; delBtn.textContent='✕';
      delBtn.addEventListener('click', e=>{ e.stopPropagation(); deleteGroup(g.id); });
      label.appendChild(delBtn);
      row.onclick=()=>{ if(state.renamingGroupId===g.id) return; g.collapsed=!g.collapsed; persistProject(proj); renderGantt(); };
      const left=(roll.start-rangeStart)*pxPerDay, width=Math.max((roll.end-roll.start)*pxPerDay,10);
      const sbar=document.createElement('div'); sbar.className='summary-bar phase-summary-bar';
      sbar.style.left=left+'px'; sbar.style.width=width+'px'; sbar.style.setProperty('--phase-c', r.phase.color);
      sbar.innerHTML='<div class="beam"></div><div class="cap l"></div><div class="cap r"></div>';
      tl.appendChild(sbar);
    } else if(r.type==='task'){
      const it=r.item, selected=it.id===state.selectedId;
      if(selected) row.classList.add('selected');
      if(r.indent) label.classList.add('nested');
      row.dataset.rowId=it.id;
      const grip=document.createElement('span'); grip.className='row-grip'; grip.title='Drag onto another task to reorder it, or onto a group/phase to move it there';
      grip.textContent='⠿';
      label.appendChild(grip);
      attachRowDragHandle(grip, it.id);
      const chk=document.createElement('input'); chk.type='checkbox'; chk.className='task-chk';
      chk.checked=state.multiSel.has(it.id); chk.title='Select for grouping';
      chk.addEventListener('click', e=>e.stopPropagation());
      chk.addEventListener('change', ()=>toggleMultiSel(it.id));
      label.appendChild(chk);
      label.insertAdjacentHTML('beforeend', `<span class="phase-swatch" style="background:${mapEscSafe(r.phase.color)}"></span><span class="name">${mapEscSafe(it.name)}</span><span class="dur mono">${(it.end-it.start)}d</span>`);
      if(it.parent){
        const ug=document.createElement('button'); ug.className='group-ungroup-btn'; ug.title='Remove from group'; ug.textContent='✕';
        ug.addEventListener('click', e=>{ e.stopPropagation(); removeFromGroup([it.id]); });
        label.appendChild(ug);
      } else {
        const ind=document.createElement('button'); ind.className='indent-btn'; ind.title='Join the task/group above it in this phase'; ind.textContent='⇥';
        ind.addEventListener('click', e=>{ e.stopPropagation(); indentTask(it.id); });
        label.appendChild(ind);
      }
      label.style.cursor='pointer';
      label.addEventListener('click', ()=>openDrawer(it.id));
      buildInlineCols(it).forEach(c=>label.appendChild(c));
      const left=(it.start-rangeStart)*pxPerDay, width=Math.max((it.end-it.start)*pxPerDay,10);
      const bar=document.createElement('div'); bar.className='bar status-'+it.status+(selected?' selected':''); bar.dataset.taskId=it.id;
      bar.style.left=left+'px'; bar.style.width=width+'px'; bar.style.setProperty('--phase-c', r.phase.color);
      // .bar-phase-wash sits on top of the status fill but under the label — status still
      // owns the bar's base look (this was a deliberate, user-confirmed decision), the wash
      // just adds a translucent tint of the task's own phase/group color over it, so a
      // colored task visibly "belongs" to its phase/group without competing with status.
      bar.innerHTML=(it.status==='progress'
        ? `<div class="bar-track"></div><div class="bar-progress" style="width:${mapEscSafe(it.pct)}%"></div>`
        : `<div class="bar-fill"></div>`)+`<div class="bar-phase-wash"></div><span class="bar-label">${mapEscSafe(it.name)}</span><div class="bar-handle left"></div><div class="bar-handle right"></div>`;
      tl.appendChild(bar);
      attachBarDrag(bar,it,pxPerDay);
      attachResizeHandle(bar.querySelector('.bar-handle.left'),it,'left',pxPerDay);
      attachResizeHandle(bar.querySelector('.bar-handle.right'),it,'right',pxPerDay);
      // Knobs are siblings of the bar in row-timeline, NOT children of it — `.bar` has
      // overflow:hidden (needed to clip the fill/progress bar to its rounded corners), which
      // was silently clipping away anything positioned outside the bar's own box, including
      // the entire enlarged hit-area added a few rounds ago. That's very likely the real
      // reason grabbing the knob has been unreliable this whole time, not a drop-logic bug.
      // Knobs sit near the BOTTOM of the bar (bar spans y 6-28), not centered on it — see
      // the CSS comment on .bar-link-knob::before for why: a mid-bar knob with the old wide
      // vertical hit-area covered almost the entire edge column, so the resize handle
      // underneath was nearly ungrabbable. Leaving y 6-20 free of the knob keeps both
      // usable: grab anywhere in the upper ~2/3 of the edge to resize, near the bottom
      // corner to link.
      const knobL=document.createElement('div'); knobL.className='bar-link-knob left'; knobL.title='Drag to link a predecessor onto this task';
      knobL.style.left=(left-6)+'px'; knobL.style.top='20px';
      const knobR=document.createElement('div'); knobR.className='bar-link-knob right'; knobR.title='Drag onto another task to make this one its predecessor';
      knobR.style.left=(left+width-6)+'px'; knobR.style.top='20px';
      tl.appendChild(knobL); tl.appendChild(knobR);
      attachLinkKnob(knobR,it,'end');
      attachLinkKnob(knobL,it,'start');
    } else if(r.type==='milestone'){
      const it=r.item, selected=it.id===state.selectedId;
      if(selected) row.classList.add('selected');
      if(r.indent) label.classList.add('nested');
      row.dataset.rowId=it.id;
      const grip=document.createElement('span'); grip.className='row-grip'; grip.title='Drag onto another task to reorder it, or onto a group/phase to move it there';
      grip.textContent='⠿';
      label.appendChild(grip);
      attachRowDragHandle(grip, it.id);
      const chk=document.createElement('input'); chk.type='checkbox'; chk.className='task-chk';
      chk.checked=state.multiSel.has(it.id); chk.title='Select for grouping';
      chk.addEventListener('click', e=>e.stopPropagation());
      chk.addEventListener('change', ()=>toggleMultiSel(it.id));
      label.appendChild(chk);
      label.insertAdjacentHTML('beforeend', `<span class="phase-swatch" style="background:${mapEscSafe(r.phase.color)}"></span><span class="name">◆ ${mapEscSafe(it.name)}</span>`);
      if(it.parent){
        const ug=document.createElement('button'); ug.className='group-ungroup-btn'; ug.title='Remove from group'; ug.textContent='✕';
        ug.addEventListener('click', e=>{ e.stopPropagation(); removeFromGroup([it.id]); });
        label.appendChild(ug);
      } else {
        const ind=document.createElement('button'); ind.className='indent-btn'; ind.title='Join the task/group above it in this phase'; ind.textContent='⇥';
        ind.addEventListener('click', e=>{ e.stopPropagation(); indentTask(it.id); });
        label.appendChild(ind);
      }
      label.style.cursor='pointer';
      label.addEventListener('click', ()=>openDrawer(it.id));
      buildInlineCols(it).forEach(c=>label.appendChild(c));
      const cx=(it.start-rangeStart)*pxPerDay + pxPerDay*0.3;
      const dia=document.createElement('div'); dia.className='milestone'+(selected?' selected':''); dia.dataset.taskId=it.id; dia.style.left=cx+'px';
      tl.appendChild(dia);
      const tag=document.createElement('div'); tag.className='milestone-tag'; tag.style.left=(cx+22)+'px'; tag.textContent=it.name;
      tl.appendChild(tag);
      attachMilestoneDrag(dia,it,pxPerDay);
    }
    row.appendChild(label); row.appendChild(tl); rowsWrap.appendChild(row);
  });
  rowsWrap.style.height=rowsHeight+'px';
  content.appendChild(rowsWrap);

  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('width',totalWidth); svg.setAttribute('height',rowsHeight);
  svg.style.position='absolute'; svg.style.top=0; svg.style.left=0; svg.style.pointerEvents='none';
  proj.tasks.forEach(it=>{
    if(it.group) return; // groups never carry their own dependencies — leaf-only, by design
    (it.preds||[]).forEach(pid=>{
      const predItem=proj.tasks.find(x=>x.id===pid); if(!predItem) return;
      // Re-anchor to a collapsed group's summary bar instead of just skipping the arrow —
      // dependencies aren't affected by grouping, only where the line visually lands.
      const fromA=anchorTask(proj,pid), toA=anchorTask(proj,it.id);
      if(!fromA || !toA || fromA.id===toA.id) return; // both folded into the same visible summary
      if(!layout[fromA.id]||!layout[toA.id]) return;
      const fromY=layout[fromA.id].y+layout[fromA.id].h/2, toY=layout[toA.id].y+layout[toA.id].h/2;
      const fromX = fromA.phaseHeader ? (phaseRollup(proj,fromA.phase).end-rangeStart)*pxPerDay
        : fromA.group ? (rollupOf(proj,fromA).end-rangeStart)*pxPerDay
        : fromA.milestone ? (fromA.start-rangeStart)*pxPerDay+pxPerDay*0.3+9 : (fromA.end-rangeStart)*pxPerDay;
      const toX = toA.phaseHeader ? (phaseRollup(proj,toA.phase).start-rangeStart)*pxPerDay
        : toA.group ? (rollupOf(proj,toA).start-rangeStart)*pxPerDay
        : toA.milestone ? (toA.start-rangeStart)*pxPerDay+pxPerDay*0.3-4 : (toA.start-rangeStart)*pxPerDay;
      const midX=fromX+Math.max((toX-fromX)/2,8);
      const d=`M ${fromX} ${fromY} H ${midX} V ${toY} H ${toX}`;
      // A separate, wide, invisible path carries the click handler — the visible line is only
      // ~1.4px, far too thin to reliably click; this one is only there for hit-testing (svg
      // itself has pointer-events:none, so individual paths opt back in via pointer-events:stroke).
      const hit=document.createElementNS('http://www.w3.org/2000/svg','path');
      hit.setAttribute('d',d); hit.setAttribute('class','dep-path-hit'); hit.setAttribute('fill','none');
      hit.style.cursor='pointer';
      const succTitle=it.name, predTitle=predItem.name;
      const titleEl=document.createElementNS('http://www.w3.org/2000/svg','title'); titleEl.textContent=`Click to remove: "${predTitle}" → "${succTitle}"`;
      hit.appendChild(titleEl);
      hit.addEventListener('click', e=>{
        e.stopPropagation();
        const proj2=project(), succ=proj2.tasks.find(x=>x.id===it.id); if(!succ) return;
        succ.preds=(succ.preds||[]).filter(x=>x!==pid);
        pushHistory(succ, `Dependency on "${predTitle}" removed (clicked the link).`);
        persistProject(proj2); renderAll();
        showToast(`✓ Removed: "${predTitle}" → "${succTitle}".`);
      });
      svg.appendChild(hit);
      const path=document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('class','dep-path'); path.setAttribute('d',d); path.setAttribute('marker-end','url(#arrow)');
      svg.appendChild(path);
    });
  });
  const defs=document.createElementNS('http://www.w3.org/2000/svg','defs');
  defs.innerHTML=`<marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="var(--ink-faint)" opacity=".6"/></marker>`;
  svg.appendChild(defs);
  const overlay=document.createElement('div'); overlay.className='overlay'; overlay.style.height=rowsHeight+'px'; overlay.style.width=totalWidth+'px';
  overlay.appendChild(svg);
  const todayX=(TODAY-rangeStart)*pxPerDay;
  if(todayX>=0 && todayX<=totalWidth){
    const line=document.createElement('div'); line.className='today-line'; line.style.left=todayX+'px'; line.style.height=rowsHeight+'px';
    const flag=document.createElement('div'); flag.className='today-flag'; flag.style.left=todayX+'px'; flag.textContent='TODAY · demo';
    overlay.appendChild(line); overlay.appendChild(flag);
  }
  rowsWrap.appendChild(overlay);
  renderMultiSelBar(proj);
}

/* ---------- multi-select grouping (bulk add/remove into a summary task) ---------- */
function toggleMultiSel(id){ state.multiSel.has(id)?state.multiSel.delete(id):state.multiSel.add(id); renderGantt(); }
function clearMultiSel(){ state.multiSel.clear(); state.moveMenuOpen=false; state.creatingGroup=false; renderGantt(); }
function removeFromGroup(ids){
  const proj=project(); const affected=new Set(); let n=0;
  ids.forEach(id=>{ const t=proj.tasks.find(x=>x.id===id); if(t && t.parent){ affected.add(t.parent); t.parent=null; pushHistory(t,'Removed from its group.'); n++; } });
  affected.forEach(gid=>cleanupEmptyGroup(proj,gid));
  state.multiSel.clear();
  persistProject(proj); renderAll();
  if(n) showToast(n===1?'✓ Removed 1 task from its group.':`✓ Removed ${n} tasks from their groups.`);
}
function deleteGroup(groupId){
  const proj=project();
  childrenOf(proj,groupId).forEach(k=>{ k.parent=null; });
  proj.tasks=proj.tasks.filter(x=>x.id!==groupId);
  persistProject(proj); renderAll();
  showToast('✓ Group deleted — its tasks are kept, just ungrouped.');
}
/* targetId is either a group id or a phase id — applyReparent handles both, and moves
   a task cross-phase automatically when the target belongs to a different phase. */
function moveSelectionToTarget(targetId){
  const proj=project();
  const ids=[...state.multiSel];
  let lastRes=null, n=0;
  ids.forEach(id=>{ const res=applyReparent(proj, id, targetId); if(res){ lastRes=res; n++; } });
  state.multiSel.clear(); state.moveMenuOpen=false;
  persistProject(proj); renderAll();
  if(n) showToast(`✓ Moved ${n} task${n===1?'':'s'} to "${lastRes.name}".`);
}
function createGroupFromSelection(name){
  const proj=project();
  const ids=[...state.multiSel]; if(!ids.length) return;
  const first=proj.tasks.find(x=>x.id===ids[0]); if(!first) return;
  const phase=first.phase;
  const groupId=uid('g');
  const g={id:groupId, phase, name:(name||'New group'), group:true, parent:null, collapsed:false, history:[{date:iso(TODAY),text:'By You — Group created.'}]};
  const firstIdx=proj.tasks.findIndex(x=>x.id===ids[0]);
  proj.tasks.splice(firstIdx,0,g);
  const affected=new Set();
  // every selected task joins this group, reassigned to its phase if it wasn't already there —
  // grouping is now allowed to move a task between phases, same as dragging it onto one directly.
  ids.forEach(id=>{ const t=proj.tasks.find(x=>x.id===id); if(!t) return; if(t.parent) affected.add(t.parent); t.phase=phase; t.parent=groupId; pushHistory(t,`Added to new group "${g.name}" (bulk).`); });
  affected.forEach(gid=>cleanupEmptyGroup(proj,gid));
  state.multiSel.clear(); state.creatingGroup=false;
  persistProject(proj); renderAll();
  showToast(`✓ Created "${g.name}" with ${ids.length} task${ids.length===1?'':'s'}.`);
}
function renderMultiSelBar(proj){
  const bar=byId('multiSelBar');
  const n=state.multiSel.size;
  if(!n && !state.creatingGroup){ bar.hidden=true; bar.innerHTML=''; return; }
  bar.hidden=false; bar.innerHTML='';

  if(state.creatingGroup){
    const label=document.createElement('span'); label.innerHTML=`<b>${n}</b> selected — new group name:`;
    const input=document.createElement('input'); input.type='text'; input.placeholder='e.g. Well Testing';
    const ok=document.createElement('button'); ok.className='primary'; ok.textContent='Create';
    const commit=()=>createGroupFromSelection(input.value.trim());
    ok.onclick=commit;
    input.addEventListener('keydown', e=>{ if(e.key==='Enter') commit(); if(e.key==='Escape'){ state.creatingGroup=false; renderGantt(); } });
    const cancel=document.createElement('button'); cancel.textContent='Cancel'; cancel.onclick=()=>{ state.creatingGroup=false; renderGantt(); };
    bar.append(label, input, ok, cancel);
    setTimeout(()=>input.focus(),0);
    return;
  }

  const label=document.createElement('span'); label.innerHTML=`<b>${n}</b> task${n===1?'':'s'} selected`;
  bar.appendChild(label);
  bar.appendChild(Object.assign(document.createElement('span'),{className:'msb-sep'}));

  const newGroupBtn=document.createElement('button'); newGroupBtn.className='primary'; newGroupBtn.textContent='+ New group';
  newGroupBtn.onclick=()=>{ state.creatingGroup=true; renderGantt(); };
  bar.appendChild(newGroupBtn);

  const wrap=document.createElement('span'); wrap.style.position='relative';
  const groups=proj.tasks.filter(x=>x.group);
  const moveBtn=document.createElement('button'); moveBtn.textContent='Move to ▾';
  moveBtn.onclick=(e)=>{ e.stopPropagation(); state.moveMenuOpen=!state.moveMenuOpen; renderGantt(); };
  wrap.appendChild(moveBtn);
  if(state.moveMenuOpen){
    const menu=document.createElement('div'); menu.className='movegroup-menu';
    if(groups.length){
      const gh=document.createElement('div'); gh.className='movegroup-heading'; gh.textContent='Groups'; menu.appendChild(gh);
      groups.forEach(g=>{ const b=document.createElement('button'); b.textContent=g.name; b.onclick=()=>moveSelectionToTarget(g.id); menu.appendChild(b); });
    }
    const ph=document.createElement('div'); ph.className='movegroup-heading'; ph.textContent='Phases'; menu.appendChild(ph);
    PHASES.forEach(p=>{ const b=document.createElement('button'); b.textContent=p.name; b.onclick=()=>moveSelectionToTarget(p.id); menu.appendChild(b); });
    wrap.appendChild(menu);
  }
  bar.appendChild(wrap);

  const canUngroup=[...state.multiSel].some(id=>{ const t=proj.tasks.find(x=>x.id===id); return t && t.parent; });
  const ungroupBtn=document.createElement('button'); ungroupBtn.textContent='Remove from group'; ungroupBtn.disabled=!canUngroup;
  ungroupBtn.onclick=()=>removeFromGroup([...state.multiSel]);
  bar.appendChild(ungroupBtn);

  bar.appendChild(Object.assign(document.createElement('span'),{className:'msb-sep'}));
  const clearBtn=document.createElement('button'); clearBtn.textContent='Clear'; clearBtn.onclick=clearMultiSel;
  bar.appendChild(clearBtn);
}
document.addEventListener('click', (e)=>{
  if(state.moveMenuOpen && !e.target.closest('#multiSelBar')){ state.moveMenuOpen=false; renderGantt(); }
});

/* ---------- direct-manipulation drag ---------- */
function attachBarDrag(bar, it, pxPerDay){
  bar.addEventListener('pointerdown', e=>{
    e.preventDefault();
    const startX=e.clientX, origStart=it.start, origEnd=it.end; let moved=false;
    function onMove(ev){ const dDays=Math.round((ev.clientX-startX)/pxPerDay); if(dDays!==0) moved=true; it.start=origStart+dDays; it.end=origEnd+dDays; renderGantt(); }
    function onUp(){
      document.removeEventListener('pointermove',onMove); document.removeEventListener('pointerup',onUp);
      if(moved){ pushHistory(it, `Rescheduled to ${fmtShort(it.start)}–${fmtShort(it.end-1)} (dragged).`); persistProject(project()); renderAll(); showToast('✓ Rescheduled — recorded as a dated update.'); }
      else openDrawer(it.id);
    }
    document.addEventListener('pointermove',onMove); document.addEventListener('pointerup',onUp);
  });
}
function attachResizeHandle(handle, it, side, pxPerDay){
  handle.addEventListener('pointerdown', e=>{
    e.stopPropagation(); e.preventDefault();
    const startX=e.clientX, origStart=it.start, origEnd=it.end;
    function onMove(ev){
      const dDays=Math.round((ev.clientX-startX)/pxPerDay);
      if(side==='left') it.start=Math.min(origStart+dDays, origEnd-1); else it.end=Math.max(origEnd+dDays, origStart+1);
      renderGantt();
    }
    function onUp(){
      document.removeEventListener('pointermove',onMove); document.removeEventListener('pointerup',onUp);
      pushHistory(it, `Duration changed to ${it.end-it.start}d (dragged edge).`); persistProject(project()); renderAll(); showToast('✓ Duration updated.');
    }
    document.addEventListener('pointermove',onMove); document.addEventListener('pointerup',onUp);
  });
}
function attachMilestoneDrag(el, it, pxPerDay){
  el.addEventListener('pointerdown', e=>{
    e.preventDefault(); const startX=e.clientX, orig=it.start; let moved=false;
    function onMove(ev){ const dDays=Math.round((ev.clientX-startX)/pxPerDay); if(dDays!==0) moved=true; it.start=orig+dDays; it.end=it.start; renderGantt(); }
    function onUp(){
      document.removeEventListener('pointermove',onMove); document.removeEventListener('pointerup',onUp);
      if(moved){ pushHistory(it, `Moved to ${fmtShort(it.start)} (dragged).`); persistProject(project()); renderAll(); showToast('✓ Milestone moved.'); }
      else openDrawer(it.id);
    }
    document.addEventListener('pointermove',onMove); document.addEventListener('pointerup',onUp);
  });
}
/* Finds a drop target by bounding-box containment (with a padding tolerance) across every
   bar/milestone, rather than a single elementFromPoint() sample at the exact release pixel.
   A short imported task at Week/Month zoom can render just a few pixels wide — landing a
   raw pointer on that exact sliver was the likely reason linking felt broken, not a logic bug. */
function findDropTarget(x,y,excludeId){
  const pad=6;
  const els=document.querySelectorAll('#boardContent [data-task-id]');
  for(const el of els){
    if(el.dataset.taskId===excludeId) continue;
    const r=el.getBoundingClientRect();
    if(r.width===0 && r.height===0) continue;
    if(x>=r.left-pad && x<=r.right+pad && y>=r.top-pad && y<=r.bottom+pad) return el;
  }
  return null;
}
/* dir='end' (right-edge knob): drag FROM this task's finish TO another bar → this task
   becomes that bar's predecessor (the usual finish-to-start read).
   dir='start' (left-edge knob): drag FROM this task's start TO another bar → that bar
   becomes THIS task's predecessor instead — lets you pull in a predecessor by dragging
   backward from "what does this depend on", not just forward from "what comes after me". */
function attachLinkKnob(knob, it, dir){
  knob.addEventListener('pointerdown', e=>{
    console.log('[link] pointerdown on', dir, 'knob of', it.name, '| pointerType:', e.pointerType, 'button:', e.button);
    e.stopPropagation(); e.preventDefault();
    const r=knob.getBoundingClientRect(), x1=r.left+r.width/2, y1=r.top+r.height/2;
    document.body.classList.add('linking-mode');
    let hoverEl=null;
    // While dragging, snap the ghost line to the target's true finish-to-start anchor point
    // (not the raw cursor position) and highlight it — so it's visible *during* the drag,
    // not just true in the saved data, that this always connects end-of-predecessor to
    // start-of-successor regardless of which knob (left or right) you dragged from.
    function onMove(ev){
      if(hoverEl) hoverEl.classList.remove('link-hover');
      hoverEl=findDropTarget(ev.clientX,ev.clientY,it.id);
      let x2=ev.clientX, y2=ev.clientY;
      if(hoverEl){
        hoverEl.classList.add('link-hover');
        const tr=hoverEl.getBoundingClientRect();
        x2 = dir==='start' ? tr.right : tr.left; // dir='end' knob → lands on target's START edge; dir='start' knob → target's END edge
        y2 = tr.top+tr.height/2;
      }
      updateGhost(x1,y1,x2,y2);
    }
    function onUp(ev){
      console.log('[link] pointerup at', ev.clientX, ev.clientY);
      document.removeEventListener('pointermove',onMove); document.removeEventListener('pointerup',onUp);
      document.body.classList.remove('linking-mode'); removeGhost();
      if(hoverEl) hoverEl.classList.remove('link-hover');
      try{
        const targetEl=findDropTarget(ev.clientX,ev.clientY,it.id);
        console.log('[link] findDropTarget result:', targetEl, targetEl&&targetEl.dataset.taskId);
        // Every branch now ends in a toast — a silent no-op here is indistinguishable from
        // "the feature doesn't work" to anyone watching, which is exactly what got reported.
        if(!targetEl){ showToast('✗ Not dropped on another task — release directly over its bar.'); return; }
        const targetId=targetEl.dataset.taskId;
        const proj=project();
        const fromTask = dir==='start' ? proj.tasks.find(x=>x.id===targetId) : it;
        const toTask = dir==='start' ? it : proj.tasks.find(x=>x.id===targetId);
        console.log('[link] fromTask:', fromTask&&fromTask.id, fromTask&&fromTask.name, '| toTask:', toTask&&toTask.id, toTask&&toTask.name);
        if(!fromTask || !toTask){ showToast('✗ Could not resolve that task — try again.'); return; }
        if((toTask.preds||[]).includes(fromTask.id)){ console.log('[link] already linked'); showToast(`"${toTask.name}" already depends on "${fromTask.name}".`); return; }
        if(wouldCycle(proj, fromTask.id, toTask.id)){ console.log('[link] would cycle'); showToast('✗ That would create a circular dependency.'); return; }
        toTask.preds=[...(toTask.preds||[]), fromTask.id]; // reassign, not .push() in place — see pushHistory's comment above
        pushHistory(toTask, `Linked after "${fromTask.name}" (dragged).`);
        persistProject(proj); renderAll();
        console.log('[link] SUCCESS — toTask.preds now:', JSON.stringify(toTask.preds));
        showToast(`✓ "${fromTask.name}" → "${toTask.name}" linked.`);
      } catch(err){
        console.error('[link] EXCEPTION in onUp:', err);
        showToast('✗ Error while linking — open DevTools console (F12) for details.');
      }
    }
    document.addEventListener('pointermove',onMove); document.addEventListener('pointerup',onUp);
  });
}
function updateGhost(x1,y1,x2,y2){
  const dx=x2-x1, dy=y2-y1, len=Math.hypot(dx,dy), ang=Math.atan2(dy,dx)*180/Math.PI;
  let ghost=byId('linkGhost');
  if(!ghost){ ghost=document.createElement('div'); ghost.id='linkGhost'; document.body.appendChild(ghost);
    Object.assign(ghost.style,{position:'fixed', height:'2px', background:'var(--accent)', transformOrigin:'0 0', pointerEvents:'none', zIndex:50}); }
  ghost.style.left=x1+'px'; ghost.style.top=y1+'px'; ghost.style.width=len+'px'; ghost.style.transform=`rotate(${ang}deg)`;
}
function removeGhost(){ const g=byId('linkGhost'); if(g) g.remove(); }
(function(){ const st=document.createElement('style'); st.textContent='body.linking-mode{cursor:crosshair;} body.linking-mode .bar,body.linking-mode .milestone{outline:2px dashed var(--accent); outline-offset:2px;} .link-hover{outline:2px solid var(--accent) !important; outline-offset:2px; box-shadow:0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent) !important;}'; document.head.appendChild(st); })();

/* ---------- transfer popover ---------- */
function openTransferPopover(e,x){
  const pop=byId('transferPop');
  const inC=x.manifest.filter(m=>m[2]==='in').reduce((a,b)=>a+b[1],0);
  const outC=x.manifest.filter(m=>m[2]==='out').reduce((a,b)=>a+b[1],0);
  pop.innerHTML=`<button class="close" id="popClose">✕</button><h4>${x.mode==='heli'?'✈ Helicopter':'⛴ Boat'} — ${fmt(x.day)}</h4>
    <div class="dep-note" style="margin-bottom:6px;">${mapEscSafe(x.label)}</div>
    ${x.manifest.map(m=>`<div class="row"><span>${mapEscSafe(RES[m[0]]?RES[m[0]].name:m[0])}</span><span>${m[2]==='in'?'+':'−'}${mapEscSafe(m[1])}</span></div>`).join('')}
    <div class="row" style="border-top:1px solid var(--line); margin-top:6px; padding-top:6px; font-weight:700;"><span>Net</span><span>${inC-outC>=0?'+':''}${inC-outC}</span></div>
    <div style="display:flex; gap:6px; margin-top:10px;"><button class="btn ghost small" id="popEdit">Edit</button></div>`;
  const rect=e.target.getBoundingClientRect();
  pop.style.left=Math.min(rect.left, window.innerWidth-260)+'px';
  pop.style.top=(rect.bottom+8)+'px';
  pop.classList.add('open');
  byId('popClose').onclick=()=>pop.classList.remove('open');
  byId('popEdit').onclick=()=>{ pop.classList.remove('open'); openTransferModal(x); };
}

/* ---------- inline-columns picker popover ---------- */
function toggleColPicker(anchorBtn){
  const pop=byId('colPickerPop');
  if(pop.classList.contains('open')){ pop.classList.remove('open'); return; }
  pop.innerHTML=`<div class="col-picker"><h4>Show inline beside tasks</h4>${INLINE_COLS.map(c=>
    `<label><input type="checkbox" data-col="${c.key}"${state.visibleCols.has(c.key)?' checked':''}> ${c.label}</label>`).join('')}</div>`;
  pop.querySelectorAll('input[type=checkbox]').forEach(cb=>{
    cb.onchange=()=>{ cb.checked?state.visibleCols.add(cb.dataset.col):state.visibleCols.delete(cb.dataset.col); renderGantt(); renderToolbar(); };
  });
  const rect=anchorBtn.getBoundingClientRect();
  pop.style.left=Math.min(rect.left, window.innerWidth-210)+'px';
  pop.style.top=(rect.bottom+6)+'px';
  pop.classList.add('open');
}

/* ---------- transfer add/edit/delete modal ---------- */
let xfMode='heli', xfDeleteArm=false;
function renderManifestRows(){
  const wrap=byId('xfManifestRows'); wrap.innerHTML='';
  if(!state.xfManifest.length){ wrap.innerHTML='<div class="dep-note">No one on the manifest yet — add a line.</div>'; }
  state.xfManifest.forEach((line,idx)=>{
    const row=document.createElement('div'); row.className='manifest-row';
    const sel=document.createElement('select');
    Object.entries(RES).forEach(([rk,r])=>{ const opt=document.createElement('option'); opt.value=rk; opt.textContent=r.name; if(rk===line[0]) opt.selected=true; sel.appendChild(opt); });
    sel.onchange=()=>{ line[0]=sel.value; };
    const cnt=document.createElement('input'); cnt.type='number'; cnt.min='1'; cnt.value=line[1];
    cnt.oninput=()=>{ line[1]=Math.max(1, Number(cnt.value)||1); };
    const dir=document.createElement('div'); dir.className='dir-toggle';
    const inBtn=document.createElement('button'); inBtn.type='button'; inBtn.textContent='In'; inBtn.className=line[2]==='in'?'active':'';
    const outBtn=document.createElement('button'); outBtn.type='button'; outBtn.textContent='Out'; outBtn.className=line[2]==='out'?'active':'';
    inBtn.onclick=()=>{ line[2]='in'; inBtn.className='active'; outBtn.className=''; };
    outBtn.onclick=()=>{ line[2]='out'; outBtn.className='active'; inBtn.className=''; };
    dir.appendChild(inBtn); dir.appendChild(outBtn);
    const rm=document.createElement('button'); rm.className='rm'; rm.textContent='✕'; rm.title='Remove line';
    rm.onclick=()=>{ state.xfManifest.splice(idx,1); renderManifestRows(); };
    row.appendChild(sel); row.appendChild(cnt); row.appendChild(dir); row.appendChild(rm);
    wrap.appendChild(row);
  });
}
function openTransferModal(x){
  state.editingXferId=x?x.id:null;
  byId('xferModalTitle').textContent=x?'Edit transfer':'New transfer';
  xfMode=x?x.mode:'heli';
  byId('xfModeSeg').querySelectorAll('button').forEach(b=>b.classList.toggle('active', b.dataset.mode===xfMode));
  byId('xfDate').value=x?iso(x.day):iso(TODAY);
  byId('xfLabel').value=x?x.label:'';
  state.xfManifest=x?x.manifest.map(m=>[m[0],m[1],m[2]]):[];
  renderManifestRows();
  byId('xfDelete').style.display=x?'inline-flex':'none';
  xfDeleteArm=false; byId('xfDelete').textContent='Delete transfer';
  byId('xferModalScrim').classList.add('open');
}
document.addEventListener('click', e=>{
  const pop=byId('transferPop');
  if(pop.classList.contains('open') && !pop.contains(e.target) && !e.target.classList.contains('transfer-marker')) pop.classList.remove('open');
  const colPop=byId('colPickerPop');
  if(colPop.classList.contains('open') && !colPop.contains(e.target)) colPop.classList.remove('open');
  const predResults=byId('dAddPredResults');
  if(predResults.classList.contains('open') && !predResults.contains(e.target) && e.target.id!=='dAddPredSearch') predResults.classList.remove('open');
});

/* ---------- Resources tab ---------- */
function renderShiftTable(){
  const wrap=byId('shiftTable'); wrap.innerHTML='';
  SHIFTS.forEach(s=>{
    const card=document.createElement('div'); card.className='shift-card';
    card.innerHTML=`<span class="swatch"></span><span class="sname">${mapEscSafe(s.name)}</span>
      <input type="time" value="${mapEscSafe(s.start)}" data-field="start"><span>–</span><input type="time" value="${mapEscSafe(s.end)}" data-field="end">
      ${s.locked?'':'<button class="del" title="Remove shift">✕</button>'}`;
    card.querySelectorAll('input[type=time]').forEach(inp=>{
      inp.onchange=()=>{ s[inp.dataset.field]=inp.value; persistConfig(); renderResourcesPanel(); showToast('✓ Shift hours updated.'); };
    });
    if(!s.locked){
      card.querySelector('.del').onclick=()=>{
        Object.values(RES).forEach(r=>{ if(r.shift===s.id) r.shift='day'; });
        const idx=SHIFTS.indexOf(s); SHIFTS.splice(idx,1);
        persistConfig(); renderShiftTable(); renderResourcesPanel();
      };
    }
    wrap.appendChild(card);
  });
  const addBtn=document.createElement('button'); addBtn.className='btn ghost small'; addBtn.textContent='+ Custom shift';
  addBtn.onclick=()=>{ SHIFTS.push({id:uid('shift'), name:'Custom Shift', start:'08:00', end:'20:00', locked:false}); persistConfig(); renderShiftTable(); renderResourcesPanel(); };
  wrap.appendChild(addBtn);
}
function appendHeatRow(rowsWrap, y, meta, days, rangeStart, rangeEnd, pxPerDay, totalWidth, isTotal){
  const row=document.createElement('div'); row.className='row resource-row'+(meta.unassigned?' unassigned':'');
  const label=document.createElement('div'); label.className='row-label';
  label.innerHTML=isTotal
    ? `<span class="name" style="font-weight:700;">${mapEscSafe(meta.name)}</span><span class="res-cap mono">cap</span>`
    : `<span class="name">${mapEscSafe(meta.name)}</span><span class="shift-pill">${mapEscSafe(meta.shift)}</span><span class="res-cap mono">cap ${mapEscSafe(meta.cap)}</span>`;
  if(isTotal){
    const capInput=document.createElement('input'); capInput.type='number'; capInput.min='1'; capInput.value=meta.cap;
    capInput.className='mono'; capInput.style.cssText='width:46px; padding:2px 4px; font-size:11px; border:1px solid var(--line-strong); background:var(--bg); color:var(--ink); border-radius:5px;';
    capInput.title='Max persons on board';
    capInput.onchange=()=>{ POB_CAP=Math.max(1, Number(capInput.value)||POB_CAP); persistConfig(); renderAll(); showToast('✓ POB cap updated.'); };
    label.appendChild(capInput);
  }
  if(!isTotal){
    if(meta.unassigned){ const note=document.createElement('span'); note.className='unassigned-note'; note.textContent='not on any task'; label.appendChild(note); }
    const editBtn=document.createElement('button'); editBtn.className='row-edit-btn'; editBtn.textContent='✎'; editBtn.title='Edit resource';
    editBtn.onclick=()=>openResModal(meta.rk);
    label.appendChild(editBtn);
  }
  row.appendChild(label);
  const tl=document.createElement('div'); tl.className='row-timeline'; tl.style.width=totalWidth+'px';
  row.appendChild(tl);
  rowsWrap.appendChild(row);
  let d=rangeStart;
  while(d<rangeEnd){
    let runStart=d, val=days[d]||0;
    while(d<rangeEnd && (days[d]||0)===val) d++;
    if(val>0){
      const left=(runStart-rangeStart)*pxPerDay, width=(d-runStart)*pxPerDay, ratio=val/meta.cap;
      const cell=document.createElement('div'); cell.className='heat-cell';
      cell.style.left=left+'px'; cell.style.width=Math.max(width-1,2)+'px';
      cell.style.background=ratio>1?'var(--critical)':ratio>=0.75?'var(--hold)':'var(--accent-dim)';
      cell.title=`${val} / ${meta.cap}, ${fmtShort(runStart)}–${fmtShort(d-1)}`;
      if(width>=14){ const lbl=document.createElement('span'); lbl.className='heat-value'; lbl.textContent=val; cell.appendChild(lbl); }
      tl.appendChild(cell);
      if(ratio>1){
        const badge=document.createElement('div'); badge.className='heat-badge'; badge.textContent='!';
        badge.style.left=(left+width/2-7)+'px'; badge.title=`Over: ${val} vs ${meta.cap}`;
        tl.appendChild(badge);
      }
    }
  }
  return y+RES_H;
}
function renderResourcesPanel(){
  const proj=project();
  const content=byId('resContent'); content.innerHTML='';
  if(!Object.keys(RES).length && !LANES.length){
    content.innerHTML=`<div class="empty-state" style="height:300px"><div class="icon">＋</div><h3>No resources yet</h3><p>Click "+ Resource" above to add your first crew role or discipline — capacity and shift only, no task needed yet.</p></div>`;
    content.appendChild(buildLaneManager(proj)); return;
  }
  if(!leafTasks(proj).length){
    content.innerHTML=`<div class="empty-state" style="height:200px"><div class="icon">＋</div><h3>No tasks scheduled yet</h3><p>Your resource roster exists, but nothing is assigned until a task on the Gantt uses it.</p></div>`;
    content.appendChild(buildLaneManager(proj)); return;
  }
  const {start:rangeStart, end:rangeEnd}=rangeOf(proj);
  const pxPerDay=PX.week, totalDays=rangeEnd-rangeStart, totalWidth=totalDays*pxPerDay;
  content.appendChild(buildAxisRow('Resource', rangeStart, totalDays, pxPerDay, 'week'));
  const rowsWrap=document.createElement('div'); rowsWrap.className='rows-wrap';
  let ry=0;
  if(state.showPOB) ry=appendHeatRow(rowsWrap, ry, {name:'Total (POB)', cap:POB_CAP}, totalHeadcountByDay(proj), rangeStart, rangeEnd, pxPerDay, totalWidth, true);
  LANES.filter(l=>!l.hidden).forEach(lane=>{
    const row=document.createElement('div'); row.className='row resource-row';
    const label=document.createElement('div'); label.className='row-label';
    const nm=document.createElement('span'); nm.className='name'; nm.style.fontWeight='700'; nm.textContent=lane.name; label.appendChild(nm);
    const lim=document.createElement('span'); lim.className='res-cap mono'; lim.textContent=(lane.steps&&lane.steps.length)?'limit varies':(lane.limit!=null&&lane.limit!==''?'limit '+lane.limit:'no limit'); label.appendChild(lim);
    const tl=document.createElement('div'); tl.className='row-timeline'; tl.style.width=totalWidth+'px';
    row.appendChild(label); row.appendChild(tl); rowsWrap.appendChild(row);
    drawLaneRuns(tl, laneValues(proj,lane), d=>laneLimitAt(lane,d), lane.name, rangeStart, rangeEnd, pxPerDay, false);
    ry+=RES_H;
  });
  Object.entries(RES).forEach(([rk,r])=>{
    const used=proj.tasks.some(x=>!x.milestone && (x.resources||[]).some(([id])=>id===rk));
    ry=appendHeatRow(rowsWrap, ry, {name:r.name, cap:r.cap, rk, shift:r.shift, unassigned:!used}, dailyDemand(proj,rk), rangeStart, rangeEnd, pxPerDay, totalWidth, false);
  });
  rowsWrap.style.height=ry+'px';
  content.appendChild(rowsWrap);
  const todayX=(TODAY-rangeStart)*pxPerDay;
  if(todayX>=0 && todayX<=totalWidth){
    const overlay=document.createElement('div'); overlay.className='overlay'; overlay.style.height=ry+'px'; overlay.style.width=totalWidth+'px';
    const line=document.createElement('div'); line.className='today-line'; line.style.left=todayX+'px'; line.style.height=ry+'px';
    overlay.appendChild(line); rowsWrap.appendChild(overlay);
  }
  content.appendChild(buildLaneManager(proj));
}
/* Tracking lanes: name / unit / limit, soft warnings only. Values arrive via Import (tracking-by-date files). */
const mapISOToDayApp=s=>{ const m=String(s||'').match(/^(\d{4})-(\d{2})-(\d{2})/); return m?D(m[1]+'-'+m[2]+'-'+m[3]):null; };
function buildLaneManager(proj){
  const box=document.createElement('div'); box.className='lane-mgr';
  const h=document.createElement('div'); h.className='lane-mgr-title'; h.textContent='Tracking lanes'; box.appendChild(h);
  const note=document.createElement('div'); note.className='dep-note';
  note.textContent=LANES.length?'Limits only warn — they never block. Import a tracking-by-date file (Import → Excel/CSV) to fill a lane.':'No extra lanes yet. Import a tracking-by-date file (people on board, beds, hours, spend…) and it becomes a lane here. POB above is the built-in lane.';
  box.appendChild(note);
  const addLane=document.createElement('button'); addLane.className='btn ghost small'; addLane.textContent='+ New lane'; addLane.style.marginTop='8px';
  addLane.onclick=()=>{ LANES.push({id:uid('lane'),name:'New lane',unit:'',limit:null,steps:[],hidden:false}); persistConfig(); renderAll(); };
  box.appendChild(addLane);
  LANES.forEach(lane=>{
    const r=document.createElement('div'); r.className='lane-mgr-row';
    const mk=(val,w,type)=>{ const i=document.createElement('input'); i.type=type||'text'; i.value=val==null?'':val; i.style.width=w; return i; };
    const nm=mk(lane.name,'130px'), un=mk(lane.unit,'70px'), lm=mk(lane.limit,'70px','number'); lm.placeholder='no limit';
    nm.onchange=()=>{ lane.name=nm.value.trim()||lane.name; persistConfig(); renderAll(); };
    un.onchange=()=>{ lane.unit=un.value.trim(); persistConfig(); renderAll(); };
    lm.onchange=()=>{ lane.limit=lm.value===''?null:Number(lm.value); persistConfig(); renderAll(); };
    const hid=document.createElement('label'); const cb=document.createElement('input'); cb.type='checkbox'; cb.checked=!lane.hidden;
    cb.onchange=()=>{ lane.hidden=!cb.checked; persistConfig(); renderAll(); }; hid.appendChild(cb); hid.append(' show');
    const info=document.createElement('span'); info.className='dep-note';
    const b=laneBreaches(proj,lane); info.textContent=`${b.count} day(s) of data · ${b.over.length} over limit`+((lane.steps&&lane.steps.length)?` · limit changes ${lane.steps.length}×`:'');
    const del=document.createElement('button'); del.className='btn ghost small'; del.textContent='Delete lane';
    del.onclick=()=>{ if(del.dataset.arm!=='1'){ del.dataset.arm='1'; del.textContent='Confirm delete?'; setTimeout(()=>{ del.dataset.arm=''; del.textContent='Delete lane'; },3000); return; }
      LANES=LANES.filter(l=>l!==lane); PROJECTS.forEach(p=>{ if(p.series) delete p.series[lane.id]; });
      persistConfig(); PROJECTS.forEach(persistProject); renderAll(); showToast('✓ Lane deleted.'); };
    [nm,un,lm,hid,info,del].forEach(e=>r.appendChild(e)); box.appendChild(r);
    const m=document.createElement('div'); m.className='lane-mgr-row lane-entry';
    const lab=t=>{ const s=document.createElement('span'); s.className='dep-note'; s.textContent=t; return s; };
    const from=mk('','',"date"), to=mk('','','date'), val=mk('','70px','number'); val.placeholder='value'; from.value=iso(TODAY);
    const setBtn=document.createElement('button'); setBtn.className='btn primary small'; setBtn.textContent='Set value';
    const clrBtn=document.createElement('button'); clrBtn.className='btn ghost small'; clrBtn.textContent='Clear dates';
    const range=()=>{ const a=mapISOToDayApp(from.value), b=to.value?mapISOToDayApp(to.value):a; return (a==null||b==null)?null:[Math.min(a,b),Math.max(a,b)]; };
    setBtn.onclick=()=>{ const rg=range(); if(!rg||val.value===''){ showToast('Enter a date and a value.'); return; }
      proj.series=proj.series||{}; const v=proj.series[lane.id]=proj.series[lane.id]||{};
      for(let d=rg[0]; d<=rg[1]; d++) v[d]=Number(val.value);
      persistProject(proj); renderAll(); showToast(`✓ ${rg[1]-rg[0]+1} day(s) set on ${lane.name}.`); };
    clrBtn.onclick=()=>{ const rg=range(); if(!rg) return; const v=(proj.series||{})[lane.id]||{}; for(let d=rg[0]; d<=rg[1]; d++) delete v[d]; persistProject(proj); renderAll(); showToast('✓ Cleared.'); };
    const lf=mk('','','date'), ln=mk('','70px','number'); ln.placeholder='new limit';
    const lbtn=document.createElement('button'); lbtn.className='btn ghost small'; lbtn.textContent='Change limit from date';
    lbtn.onclick=()=>{ const d=mapISOToDayApp(lf.value); if(d==null||ln.value===''){ showToast('Enter a date and a limit.'); return; }
      lane.steps=(lane.steps||[]).filter(s=>s.from!==d).concat([{from:d,limit:Number(ln.value)}]).sort((a,b)=>a.from-b.from);
      persistConfig(); renderAll(); showToast('✓ Limit changes from '+lf.value+'.'); };
    [lab('Enter values:'),from,lab('to (optional)'),to,val,setBtn,clrBtn,lab(' | Limit:'),lf,ln,lbtn].forEach(e=>m.appendChild(e)); box.appendChild(m);
  });
  return box;
}

/* ---------- Network tab (CPM) ---------- */
function computeCPM(proj){
  const nodes={};
  leafTasks(proj).forEach(x=>{ nodes[x.id]={...x, dur:x.milestone?0:(x.end-x.start), succ:[]}; });
  Object.values(nodes).forEach(n=>{ (n.preds||[]).forEach(pid=>{ if(nodes[pid]) nodes[pid].succ.push(n.id); }); });
  const indeg={}; Object.keys(nodes).forEach(id=>indeg[id]=(nodes[id].preds||[]).filter(p=>nodes[p]).length);
  const queue=Object.keys(nodes).filter(id=>indeg[id]===0); const order=[];
  while(queue.length){ const id=queue.shift(); order.push(id); nodes[id].succ.forEach(s=>{ indeg[s]--; if(indeg[s]===0) queue.push(s); }); }
  order.forEach(id=>{
    const n=nodes[id], preds=(n.preds||[]).filter(p=>nodes[p]);
    n.ES=preds.length?Math.max(...preds.map(p=>nodes[p].EF)):n.start; n.EF=n.ES+n.dur;
  });
  const finish=order.length?Math.max(...order.map(id=>nodes[id].EF)):0;
  [...order].reverse().forEach(id=>{
    const n=nodes[id];
    n.LF=n.succ.length?Math.min(...n.succ.map(s=>nodes[s].LS)):finish;
    n.LS=n.LF-n.dur; n.float=n.LS-n.ES;
  });
  order.forEach(id=>{
    const n=nodes[id], preds=(n.preds||[]).filter(p=>nodes[p]);
    n.layer=preds.length?Math.max(...preds.map(p=>nodes[p].layer))+1:0;
  });
  return {nodes};
}
function renderNetwork(){
  const proj=project(); const content=byId('netContent'); content.innerHTML=''; content.style.width=''; content.style.height='';
  if(!leafTasks(proj).length){
    content.innerHTML=`<div class="empty-state" style="height:300px"><div class="icon">◇</div><h3>No dependency network yet</h3><p>The network view builds itself from tasks and their dependency links once a schedule exists.</p></div>`;
    return;
  }
  const {nodes}=computeCPM(proj);
  const {detail:overDetail}=computeOverallocation(proj);
  const byLayer={};
  Object.values(nodes).forEach(n=>{ (byLayer[n.layer]=byLayer[n.layer]||[]).push(n); });
  const NODE_W=158, NODE_H=64, GAP_X=70, GAP_Y=26;
  const layers=Object.keys(byLayer).map(Number).sort((a,b)=>a-b);
  let maxY=0;
  layers.forEach(l=>{
    byLayer[l].sort((a,b)=>a.start-b.start);
    byLayer[l].forEach((n,i)=>{ n.x=l*(NODE_W+GAP_X)+20; n.y=i*(NODE_H+GAP_Y)+20; maxY=Math.max(maxY,n.y+NODE_H); });
  });
  const maxX=(Math.max(...layers)+1)*(NODE_W+GAP_X)+20;
  content.style.width=maxX+'px'; content.style.height=(maxY+20)+'px';

  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('width',maxX); svg.setAttribute('height',maxY+20);
  svg.style.position='absolute'; svg.style.top=0; svg.style.left=0; svg.style.pointerEvents='none';
  const defs=document.createElementNS('http://www.w3.org/2000/svg','defs');
  defs.innerHTML=`<marker id="arrowN" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="var(--line-strong)"/></marker>
    <marker id="arrowC" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="var(--critical)"/></marker>`;
  svg.appendChild(defs);
  Object.values(nodes).forEach(n=>{
    (n.preds||[]).forEach(pid=>{
      const p=nodes[pid]; if(!p) return;
      const x1=p.x+NODE_W, y1=p.y+NODE_H/2, x2=n.x, y2=n.y+NODE_H/2;
      const crit=p.float===0 && n.float===0;
      const midX=x1+Math.max((x2-x1)/2,20);
      const path=document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('d',`M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`);
      path.setAttribute('fill','none'); path.setAttribute('stroke',crit?'var(--critical)':'var(--line-strong)');
      path.setAttribute('stroke-width',crit?'2.2':'1.4'); path.setAttribute('marker-end',crit?'url(#arrowC)':'url(#arrowN)');
      svg.appendChild(path);
    });
  });
  content.appendChild(svg);

  Object.values(nodes).forEach(n=>{
    const phase=PHASES.find(p=>p.id===n.phase);
    const crit=n.float===0;
    const div=document.createElement('div'); div.className='net-node'+(crit?' critical':'');
    div.style.left=n.x+'px'; div.style.top=n.y+'px';
    const risk=(n.resources||[]).some(([rid])=>overDetail[rid] && overDetail[rid].some(([d])=>d>=n.start && d<n.end));
    div.innerHTML=`<div class="swatch" style="background:${mapEscSafe(phase.color)}"></div>
      <div class="nname">${n.milestone?'◆ ':''}${mapEscSafe(n.name)}</div>
      <div class="nmeta"><span>${n.milestone?'Milestone':n.dur+'d'}</span><span class="float-tag ${crit?'crit':''}">${crit?'Critical':'Float '+n.float+'d'}</span></div>
      ${risk?'<div class="risk-icon" title="Resource conflict overlaps this task">!</div>':''}`;
    div.onclick=()=>openDrawer(n.id);
    content.appendChild(div);
  });
}

/* ---------- Dashboard tab ----------
   Read-only summary view — computes everything live from the current project's real
   tasks/dependencies/resources (same helpers Gantt/Network/Resources already use), no
   separate data model of its own. Prototyped first as a standalone mockup with
   illustrative numbers; this is that same layout wired to real data. */
function renderDashboard(){
  const proj=project(); const content=byId('dashContent'); content.innerHTML='';
  const allLeaf=leafTasks(proj), leaf=allLeaf.filter(x=>!x.milestone), milestones=allLeaf.filter(x=>x.milestone);
  if(!allLeaf.length){
    content.innerHTML=`<div class="empty-state" style="height:300px"><div class="icon">▦</div><h3>No schedule yet</h3><p>${mapEscSafe(proj.name)} doesn't have a build-out yet — the dashboard builds itself from tasks once one exists.</p></div>`;
    return;
  }
  const {start:rangeStart, end:rangeEnd}=rangeOf(proj);
  const done=leaf.filter(x=>x.status==='done').length;
  const pctDone=leaf.length?Math.round(done/leaf.length*100):0;
  const passedMs=milestones.filter(m=>m.start<TODAY).length;
  const {nodes}=computeCPM(proj);
  const critNodes=Object.values(nodes).filter(n=>n.float===0);
  const finishDay=Math.max(...allLeaf.map(x=>x.milestone?x.start:x.end));
  const daysToFinish=finishDay-TODAY;
  const upcomingMs=milestones.filter(m=>m.start>=TODAY).sort((a,b)=>a.start-b.start);
  const holdTasks=leaf.filter(x=>x.status==='hold'), critTasks=leaf.filter(x=>x.status==='critical');
  const riskTasks=[...critTasks,...holdTasks];

  const phaseStats=PHASES.map(phase=>{
    const kids=leaf.filter(x=>x.phase===phase.id);
    if(!kids.length) return null;
    const pct=Math.round(kids.filter(x=>x.status==='done').length/kids.length*100);
    const holds=kids.filter(x=>x.status==='hold'), crits=kids.filter(x=>x.status==='critical');
    return {phase, pct, holds, crits, roll:phaseRollup(proj,phase.id)};
  }).filter(Boolean);

  const totals=totalHeadcountByDay(proj);
  const peak=Object.values(totals).reduce((a,b)=>Math.max(a,b),0);

  const usedRes=Object.keys(RES).filter(rk=>Object.keys(dailyDemand(proj,rk)).length);
  const NBUCKETS=8, span=Math.max(rangeEnd-rangeStart,1), bucketLen=span/NBUCKETS;
  const resBuckets=usedRes.map(rk=>{
    const days=dailyDemand(proj,rk), cap=RES[rk].cap;
    const vals=[];
    for(let b=0;b<NBUCKETS;b++){
      const bStart=Math.floor(rangeStart+b*bucketLen), bEnd=Math.floor(rangeStart+(b+1)*bucketLen);
      let sum=0,n=0; for(let d=bStart; d<bEnd; d++){ sum+=(days[d]||0); n++; }
      vals.push(n?Math.round(sum/n/cap*100):0);
    }
    return {name:RES[rk].name, cap, vals};
  });

  const esc=mapEscSafe;
  const wrap=document.createElement('div'); wrap.className='dash-wrap';

  wrap.innerHTML=`
    <div class="dash-kpi-row">
      <div class="dash-kpi">
        <div class="dash-label">Overall complete</div>
        <div class="dash-value mono">${pctDone}%</div>
        <div class="dash-sub">${done} of ${leaf.length} tasks done · ${milestones.length} milestones, ${passedMs} passed</div>
      </div>
      <div class="dash-kpi">
        <div class="dash-label">Finish date</div>
        <div class="dash-value mono">${fmtShort(finishDay)}</div>
        <div class="dash-sub${daysToFinish<0?' dash-critical':''}">${daysToFinish>=0?daysToFinish+' days from today':Math.abs(daysToFinish)+' days ago'}</div>
      </div>
      <div class="dash-kpi" title="Computed from the Network tab's CPM pass — zero float, no slack. Independent of a task's Status field (a &quot;Flagged critical&quot; status is someone's own note, not a calculation).">
        <div class="dash-label">On critical path</div>
        <div class="dash-value mono">${critNodes.length}</div>
        <div class="dash-sub dash-critical">tasks with zero float — see Network tab</div>
      </div>
      <div class="dash-kpi dash-accent">
        <div class="dash-label">Upcoming milestones</div>
        <div class="dash-value mono">${upcomingMs.length}</div>
        <div class="dash-sub">${upcomingMs.length?'next: '+esc(upcomingMs[0].name)+' — '+fmtShort(upcomingMs[0].start):'none scheduled'}</div>
      </div>
    </div>
    <div class="dash-grid2">
      <div class="dash-col-main">
        <div class="dash-card">
          <h2 class="dash-section-title">Phase timeline (shows overlap)</h2>
          <div class="dash-ptl">
            ${phaseStats.map(ps=>{
              const left=Math.max(0,(ps.roll.start-rangeStart)/span*100), width=Math.max((ps.roll.end-ps.roll.start)/span*100,1.5);
              return `<div class="dash-ptl-row"><span class="dash-ptl-name">${esc(ps.phase.name)}</span><span class="dash-ptl-track"><span class="dash-ptl-bar" style="left:${left}%; width:${width}%; background:${mapEscSafe(ps.phase.color)};" title="${esc(ps.phase.name)}: ${fmtShort(ps.roll.start)} – ${fmtShort(ps.roll.end-1)}"></span></span></div>`;
            }).join('')}
          </div>
        </div>
        <div class="dash-card">
          <h2 class="dash-section-title">Phase progress</h2>
          ${phaseStats.map(ps=>`
            <div class="dash-phase-row">
              <span class="dash-swatch" style="background:${mapEscSafe(ps.phase.color)}"></span>
              <span class="dash-name">${esc(ps.phase.name)}</span>
              <span class="dash-track"><span class="dash-fill" style="width:${ps.pct}%; background:${mapEscSafe(ps.phase.color)}"></span></span>
              <span class="dash-pct mono">${ps.pct}%</span>
              ${ps.crits.length?`<span class="dash-flag dash-flag-critical" title="${esc(ps.crits.map(t=>t.name).join(', '))}">${ps.crits.length} flagged ⓘ</span>`:''}
              ${ps.holds.length?`<span class="dash-flag dash-flag-hold" title="${esc(ps.holds.map(t=>t.name).join(', '))}">${ps.holds.length} hold ⓘ</span>`:''}
            </div>`).join('')}
        </div>
        <div class="dash-card">
          <div class="dash-card-head">
            <h2 class="dash-section-title" style="margin:0;">POB — persons on board (trend, ${POB_CAP} cap)</h2>
            <label class="dash-xfer-toggle"><input type="checkbox" id="dashXferToggle" checked> Show transfer movements</label>
          </div>
          <div id="dashPobChart"></div>
          <div class="dash-chart-legend">
            <span><span class="dash-sw" style="background:var(--accent)"></span>Onboard headcount</span>
            <span><span class="dash-sw" style="background:var(--critical); border-radius:50%;"></span>POB cap (${POB_CAP})</span>
            <span><svg width="10" height="10" style="vertical-align:middle; margin-right:4px;"><path d="M5,1 L9,9 L1,9 Z" fill="var(--info)"/></svg>Helicopter</span>
            <span><svg width="10" height="10" style="vertical-align:middle; margin-right:4px;"><circle cx="5" cy="5" r="4" fill="var(--info)"/></svg>Boat</span>
          </div>
        </div>
        <div class="dash-card">
          <h2 class="dash-section-title">Resource utilization over time (vs. capacity, ${NBUCKETS} windows across the schedule)</h2>
          <div class="dash-note">A single peak number hides <em>when</em> — this breaks the same headcount data out per resource, so a peak next to an empty stretch reads differently than one held for weeks.</div>
          ${resBuckets.length?resBuckets.map(rb=>`
            <div class="dash-heat-row"><span class="dash-name">${esc(rb.name)} <span class="dash-cap">cap ${mapEscSafe(rb.cap)}</span></span><span class="dash-heat-strip" data-vals="${rb.vals.join(',')}"></span></div>
          `).join(''):'<div class="dash-note">No resources assigned to any task yet.</div>'}
          <div class="dash-heat-scale">
            <span><span class="dash-hs-sw" style="background:color-mix(in srgb, var(--accent) 25%, var(--surface-3));"></span>Low</span>
            <span><span class="dash-hs-sw" style="background:color-mix(in srgb, var(--accent) 65%, var(--surface-3));"></span>Moderate</span>
            <span><span class="dash-hs-sw" style="background:var(--accent);"></span>At capacity</span>
            <span><span class="dash-hs-sw" style="background:var(--critical);"></span>Over capacity</span>
          </div>
        </div>
      </div>
      <div class="dash-col-side">
        <div class="dash-card">
          <h2 class="dash-section-title">Upcoming milestones</h2>
          ${upcomingMs.length?upcomingMs.map(m=>`<div class="dash-ms-item"><span class="dash-diamond"></span><div><div class="dash-name">${esc(m.name)}</div><div class="dash-date mono">${fmt(m.start)} — in ${m.start-TODAY}d</div></div></div>`).join(''):'<div class="dash-note">None scheduled.</div>'}
        </div>
        <div class="dash-card">
          <h2 class="dash-section-title">Flagged &amp; at risk</h2>
          ${riskTasks.length?riskTasks.map(t=>`<div class="dash-risk-item"><span class="dash-dot dash-dot-${mapEscSafe(t.status)}"></span><div><div class="dash-name">${esc(t.name)}</div><div class="dash-why">${esc(t.notes||statusLabel(t.status))}</div></div></div>`).join(''):'<div class="dash-note">Nothing flagged right now.</div>'}
        </div>
      </div>
    </div>`;
  content.appendChild(wrap);

  // POB trend chart — drawn after insertion so it can size itself off the real container
  const W=560,H=150,padTop=20,axisY=120;
  const scaleMax=Math.max(peak*1.15, POB_CAP*1.15, 1);
  const xOf=d=>(d-rangeStart)/span*W;
  const yOf=v=>axisY-(v/scaleMax)*(axisY-padTop);
  let dPts=[]; for(let d=rangeStart; d<rangeEnd; d++) dPts.push([xOf(d), yOf(totals[d]||0)]);
  const line=dPts.map((p,i)=>(i===0?'M':'L')+p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ');
  const area=line+` L${W},${axisY} L0,${axisY} Z`;
  const capY=yOf(POB_CAP);
  const xferMarkers=(proj.transfers||[]).map(x=>{
    const cx=xOf(x.day);
    const shape=x.mode==='heli' ? `<path d="M0,0 L6,10 L-6,10 Z" fill="var(--info)"/>` : `<circle r="4.5" fill="var(--info)"/>`;
    return `<g transform="translate(${cx.toFixed(1)},${axisY})">${shape}<title>${esc(fmt(x.day))} — ${esc(x.label)} (${mapEscSafe(x.mode)})</title></g>`;
  }).join('');
  const svgEl=document.createElement('div'); svgEl.className='dash-chart-wrap';
  svgEl.innerHTML=`<svg viewBox="0 0 ${W} ${H+10}" width="100%" height="${H}" style="overflow:visible;">
    <line x1="0" y1="${capY.toFixed(1)}" x2="${W}" y2="${capY.toFixed(1)}" stroke="var(--critical)" stroke-width="1" stroke-dasharray="3 4"/>
    <text x="${W+2}" y="${(capY-4).toFixed(1)}" font-size="10" fill="var(--critical)" font-family="IBM Plex Mono, monospace">${POB_CAP} cap</text>
    <line x1="0" y1="0" x2="0" y2="${axisY}" stroke="var(--line)" stroke-width="1"/>
    <line x1="0" y1="${axisY}" x2="${W}" y2="${axisY}" stroke="var(--line)" stroke-width="1"/>
    <path d="${area}" fill="var(--accent)" opacity="0.14"/>
    <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2"/>
    <text x="0" y="${axisY+14}" font-size="10" fill="var(--ink-faint)" font-family="IBM Plex Sans, sans-serif">${esc(fmtShort(rangeStart))}</text>
    <text x="${W}" y="${axisY+14}" font-size="10" text-anchor="end" fill="var(--ink-faint)" font-family="IBM Plex Sans, sans-serif">${esc(fmtShort(rangeEnd-1))}</text>
    <g id="dashXferMarkers">${xferMarkers}</g>
  </svg>`;
  byId('dashPobChart').appendChild(svgEl);
  const xferToggle=byId('dashXferToggle');
  if(xferToggle) xferToggle.onchange=()=>{ const g=byId('dashXferMarkers'); if(g) g.style.display=xferToggle.checked?'':'none'; };

  content.querySelectorAll('.dash-heat-strip').forEach(strip=>{
    const vals=strip.dataset.vals.split(',').map(Number);
    vals.forEach(v=>{
      const cell=document.createElement('span'); cell.className='dash-cell';
      let bg;
      if(v>100) bg='var(--critical)';
      else if(v>=100) bg='var(--accent)';
      else if(v>=50) bg='color-mix(in srgb, var(--accent) '+Math.round(30+v*0.7)+'%, var(--surface-3))';
      else if(v>0) bg='color-mix(in srgb, var(--accent) '+Math.round(15+v*0.6)+'%, var(--surface-3))';
      else bg='var(--surface-3)';
      cell.style.background=bg; cell.title=v+'% of capacity, this window';
      strip.appendChild(cell);
    });
  });
}

/* ---------- Guide tab ---------- */
function renderGuide(){
  const content=byId('guideContent');
  const step=(n,t,d)=>`<div class="guide-step"><div class="n">${n}</div><div class="t">${t}</div><div class="d">${d}</div></div>`;
  const arrow=`<div class="guide-arrow">→</div>`;
  const ref=(ic,tt,dd)=>`<div class="guide-ref"><div class="ic">${ic}</div><div><div class="tt">${tt}</div><div class="dd">${dd}</div></div></div>`;
  content.innerHTML=`
    <h2>Setting up a project, in order</h2>
    <div class="guide-flow">
      ${step('1','Add resources','Resources tab → "+ Resource". Name, headcount, shift — before tasks, so there’s something to assign.')}
      ${arrow}
      ${step('2','Add tasks &amp; milestones','Gantt tab → "+ Task" / "+ Milestone", or the "+" on a phase header.')}
      ${arrow}
      ${step('3','Open a bar for detail','Click any bar or diamond: dates, status, resources, dependencies, notes, delete.')}
      ${arrow}
      ${step('4','Link &amp; check','Drag bar-to-bar to set order. Network tab shows the critical path; Resources tab flags overallocation and POB.')}
    </div>
    <h2>On the Gantt</h2>
    <div class="guide-ref-grid">
      ${ref('🖱️','Click a bar or diamond','Opens the detail panel — dates, status, % complete, resources, dependencies, notes, and Delete.')}
      ${ref('↔️','Drag the middle of a bar','Reschedules it, keeping the same duration. Written as a dated update, never a silent overwrite.')}
      ${ref('⇤⇥','Drag either edge of a bar','Trims or extends duration from that end only.')}
      ${ref('🔗','Drag the dot on a bar’s right edge onto another bar','Links them finish-to-start. Circular links are blocked automatically.')}
      ${ref('◆','Diamond marker','A milestone — zero duration, a single date.')}
      ${ref('✈ / ⛴','Top lane, always visible','Personnel transfers by helicopter or boat. "+" adds one; click a marker for its manifest.')}
      ${ref('⚠','Persons-on-board lane','Daily headcount against the vessel cap. Toggle with "POB tracking" in the toolbar.')}
      ${ref('▤','Phase header row','Click to collapse or expand; "+" adds a task straight into it. Also shows a rollup bar for everything in it, and is itself a valid group/move target — see below.')}
    </div>
    <h2>Grouping tasks into summaries</h2>
    <div class="guide-flow">
      ${step('1','Select','Check any tasks you want together — from any phase, in any order.')}
      ${arrow}
      ${step('2','Choose an action','"+ New group" names a fresh summary task. "Move to ▾" adds them to a group or phase that already exists.')}
      ${arrow}
      ${step('3','Done','The summary’s bar rolls up automatically to span its children’s start–finish.')}
    </div>
    <div class="guide-ref-grid">
      ${ref('▸ / ▾','Chevron on a summary task','Expands or collapses its children. Collapsed, the summary bar alone shows the group’s overall start–finish.')}
      ${ref('⠿','Grip on a task or milestone row','Drag it onto another task or milestone to reorder next to it (top half = before, bottom half = after). Drag it onto a group or phase header instead to move/group it there. To group two loose tasks together, use the ⇥ indent button (joins the one directly above) or select both with their checkboxes and use "+ New group".')}
      ${ref('⇥','Hover an ungrouped task','One click to join whatever task or group sits right above it in the same phase — the quickest way to add a couple of tasks under an existing header.')}
      ${ref('✕','Hover a grouped task','A quick one-click way to pull just that task out of its group — no need to select it first.')}
      ${ref('↳','Dependencies still apply','Links between tasks are unaffected by grouping. Collapse a group and an arrow into or out of it re-anchors to the summary bar’s edge instead of disappearing.')}
    </div>
    <h2>Import, export &amp; print</h2>
    <div class="guide-ref-grid">
      ${ref('📥','Import — three sources','A WorkFlow backup (.json) restores everything. Excel/CSV auto-matches columns (Name, Start, End…) into a reviewable, editable row list. Pasted text (from a PDF or anywhere) asks Claude to structure it the same way — always review dates before importing.')}
      ${ref('📐','A recognized MS Project/Primavera table also rebuilds groups','If the pasted text has WBS/Duration/Start/Finish columns, its own summary rows (e.g. WBS 3.2.1 sitting above 3.2.1.1, 3.2.1.2…) become real summary tasks here too, not just a phase guess — the schedule’s own outline reappears as groups, ready to expand/collapse.')}
      ${ref('📤','Export','Full workspace as .json (round-trips with Import), or the current project’s tasks as .csv for Excel/Sheets.')}
      ${ref('🖨️','Print / PDF','Uses your browser’s print dialog for scaling and page selection. If the toolbar button does nothing, your browser’s own Print command (Ctrl/Cmd+P) does the same job.')}
      ${ref('👥','Resources get matched, not just noted','A Resource column, a resource sheet in the same file, or a separate resource file (all three work) get name-matched against your roster — clear matches go straight through, anything ambiguous gets a one-time check before you confirm the import.')}
    </div>
    <h2>How the tool behaves</h2>
    <div class="guide-note">‎<b>Status</b> vs. <b>% complete</b> are two different fields on purpose. Status is where a task sits in the process (Upcoming, In progress, Weather hold, Flagged critical, Complete) and drives the bar's colour. % complete is a finer number, shown as a fill bar only while status is "In progress" — Complete and Upcoming set it automatically (100 / 0) so the two can't disagree.</div>
    <div class="guide-note" style="margin-top:10px;">Resource overallocation and the vessel-wide POB cap both flag when demand exceeds capacity — a chip, a badge, or a banner — but nothing here prevents you from saving anyway. The tool tells you about a conflict; it doesn't decide for you.</div>
    <div class="guide-note" style="margin-top:10px;">The ◐ button beside the WorkFlow logo cycles Light / Dark / System theme, remembered on this device.</div>
  `;
}

/* ---------- Task drawer (edit existing) ---------- */
function renderResPick(container, pendingArr){
  container.innerHTML='';
  Object.entries(RES).forEach(([rk,r])=>{
    const existing=pendingArr.find(p=>p[0]===rk);
    const wrap=document.createElement('label');
    wrap.innerHTML=`<input type="checkbox" ${existing?'checked':''}><span>${mapEscSafe(r.name)}</span><input type="number" class="cnt" min="1" value="${mapEscSafe(existing?existing[1]:1)}" ${existing?'':'style="display:none"'}>`;
    container.appendChild(wrap);
    const cb=wrap.querySelector('input[type=checkbox]'), cnt=wrap.querySelector('.cnt');
    cb.onchange=()=>{
      const idx=pendingArr.findIndex(p=>p[0]===rk);
      if(cb.checked){ if(idx===-1) pendingArr.push([rk, Math.max(1, Number(cnt.value)||1)]); cnt.style.display=''; }
      else { if(idx>-1) pendingArr.splice(idx,1); cnt.style.display='none'; }
    };
    cnt.oninput=()=>{ const idx=pendingArr.findIndex(p=>p[0]===rk); if(idx>-1) pendingArr[idx][1]=Math.max(1, Number(cnt.value)||1); };
  });
}
function renderPredChips(proj, it){
  const chipRow=byId('dPreds'); chipRow.innerHTML='';
  state.pendingPreds.forEach(pid=>{
    const p=proj.tasks.find(x=>x.id===pid); if(!p) return;
    const chip=document.createElement('span'); chip.className='res-chip';
    chip.innerHTML=`${mapEscSafe(p.name)}<span class="x">✕</span>`;
    chip.querySelector('.x').onclick=()=>{ state.pendingPreds=state.pendingPreds.filter(x=>x!==pid); renderPredChips(proj,it); };
    chipRow.appendChild(chip);
  });
  if(!state.pendingPreds.length){ chipRow.innerHTML='<span class="dep-note">No predecessor — can start independently</span>'; }
  const input=byId('dAddPredSearch'), results=byId('dAddPredResults');
  input.value=''; results.classList.remove('open');
  function renderPredResults(){
    const q=input.value.trim().toLowerCase();
    let matches=leafTasks(proj)
      .filter(x=>x.id!==it.id && !state.pendingPreds.includes(x.id) && !isDescendant(proj, it.id, x.id));
    if(q) matches=matches.filter(x=>x.name.toLowerCase().includes(q));
    // Sorted by how close each candidate's own end date is to this task's start — the most
    // plausible real predecessors, not raw import order (which always put task #1 first
    // regardless of whether the open task is #5 or #450 in a long schedule).
    // No cap — the sort already puts the most plausible candidates first, and the results
    // list scrolls (max-height, see CSS); capping at a fixed count was hiding real matches
    // further down the schedule, which is the opposite of what a "full list" request wants.
    matches=matches.slice().sort((a,b)=>Math.abs(a.end-it.start)-Math.abs(b.end-it.start));
    results.innerHTML = matches.length
      ? matches.map(x=>`<div class="th-item" data-id="${mapEscSafe(x.id)}"><span class="th-name">${mapEscSafe(x.name)}</span><span class="th-date">${fmtShort(x.end-1)}</span></div>`).join('')
      : `<div class="th-empty">No matching tasks${q?` for "${mapEscSafe(q)}"`:''}</div>`;
    results.querySelectorAll('.th-item').forEach(el=>{
      el.onclick=()=>{
        const pid=el.dataset.id;
        state.pendingPreds.push(pid);
        results.classList.remove('open');
        renderPredChips(proj,it);
        scrollGanttToTask(pid);
      };
    });
  }
  input.oninput=()=>{ renderPredResults(); results.classList.add('open'); };
  input.onfocus=()=>{ renderPredResults(); results.classList.add('open'); };
}
/* Bring a task's bar into view before opening its drawer — expands its phase group if
   collapsed (otherwise the row doesn't exist to scroll to) and pans/scrolls boardScroll
   only on whichever axis is actually out of view, so an already-visible task doesn't jump. */
function scrollGanttToTask(id){
  if(state.tab!=='gantt') return;
  const proj=project(), it=proj.tasks.find(x=>x.id===id); if(!it) return;
  if(state.collapsed.has(it.phase)){ state.collapsed.delete(it.phase); renderGantt(); }
  const layout=state.rowLayout, rangeStart=state.rowRangeStart, pxPerDay=state.rowPxPerDay;
  const scroller=byId('boardScroll');
  if(!scroller || !layout || !layout[id]) return;
  const LABEL_W=280, AXIS_H=44;
  const barLeft=(it.start-rangeStart)*pxPerDay, barWidth=Math.max((it.end-it.start)*pxPerDay,10);
  const barStartAbs=LABEL_W+barLeft, barEndAbs=LABEL_W+barLeft+barWidth;
  let targetLeft=scroller.scrollLeft;
  const viewLeft=scroller.scrollLeft+LABEL_W, viewRight=scroller.scrollLeft+scroller.clientWidth;
  if(barStartAbs<viewLeft || barEndAbs>viewRight){
    targetLeft=Math.max(0, barStartAbs-LABEL_W-(scroller.clientWidth-LABEL_W)/2+barWidth/2);
  }
  const rowTop=layout[id].y, rowBottom=rowTop+layout[id].h;
  let targetTop=scroller.scrollTop;
  const viewTop=scroller.scrollTop, viewBottom=scroller.scrollTop+scroller.clientHeight-AXIS_H;
  if(rowTop<viewTop || rowBottom>viewBottom){
    targetTop=Math.max(0, rowTop-40);
  }
  if(targetLeft!==scroller.scrollLeft || targetTop!==scroller.scrollTop){
    scroller.scrollTo({left:targetLeft, top:targetTop, behavior:'smooth'});
  }
}
/* ---------- Start/End/Days anchor: whichever field is pinned stays fixed while the other
   two are edited; editing the pinned field itself moves the whole span, duration-preserving
   (matches dragging the bar body). Persisted per task so it survives reopening the drawer. */
function updateAnchorUI(milestone){
  const map={Start:'start',End:'end',Dur:'duration'};
  Object.keys(map).forEach(k=>{
    const group=byId('d'+k+'Group'); if(!group) return;
    group.classList.toggle('anchored', !milestone && state.drawerAnchor===map[k]);
  });
  const labels={start:'Start',end:'End',duration:'Days'};
  byId('dAnchorNote').textContent = milestone ? '' : `📌 ${labels[state.drawerAnchor]} is pinned — it stays fixed while you edit the other two. Click a pin to change which one.`;
  byId('dPinStart').disabled=milestone; byId('dPinEnd').disabled=milestone; byId('dPinDur').disabled=milestone;
}
function recomputeDrawerDates(editedField){
  const anchor=state.drawerAnchor;
  let start=D(byId('dStart').value), end=D(byId('dEnd').value)+1;
  let dur=Math.max(1, Math.round(Number(byId('dDur').value))||1);
  if(editedField===anchor){ if(anchor==='end') start=end-dur; else end=start+dur; }
  else if(editedField==='start'){ if(anchor==='end') dur=Math.max(1,end-start); else end=start+dur; }
  else if(editedField==='end'){ if(anchor==='start') dur=Math.max(1,end-start); else start=end-dur; }
  else if(editedField==='duration'){ if(anchor==='end') start=end-dur; else end=start+dur; }
  if(end<=start) end=start+1;
  byId('dStart').value=iso(start); byId('dEnd').value=iso(end-1); byId('dDur').value=end-start;
}
byId('dStart').addEventListener('change', ()=>{ if(!byId('dEnd').disabled) recomputeDrawerDates('start'); });
byId('dEnd').addEventListener('change', ()=>recomputeDrawerDates('end'));
byId('dDur').addEventListener('change', ()=>{ if(!byId('dDur').disabled) recomputeDrawerDates('duration'); });
[['dPinStart','start'],['dPinEnd','end'],['dPinDur','duration']].forEach(([id,val])=>{
  byId(id).addEventListener('click', ()=>{ state.drawerAnchor=val; updateAnchorUI(byId('dEnd').disabled); });
});
function updateDrawerMsUI(milestone){
  byId('dEnd').disabled=milestone; byId('dDur').disabled=milestone; byId('dStatus').disabled=milestone; byId('dPct').disabled=milestone;
  updateAnchorUI(milestone);
  byId('dStatusPill').textContent=milestone?'Milestone':statusLabel(byId('dStatus').value);
  byId('dStatusPill').className='pill '+(milestone?'p-progress':pillClass(byId('dStatus').value));
  byId('dResourcesGroup').style.display=milestone?'none':'flex';
}
byId('dIsMilestone').addEventListener('change', ()=>{
  const ms=byId('dIsMilestone').checked;
  if(ms){ byId('dEnd').value=byId('dStart').value; byId('dDur').value=''; }
  else if(!byId('dDur').value){ byId('dEnd').value=iso(D(byId('dStart').value)+1); byId('dDur').value=1; }
  updateDrawerMsUI(ms);
});
function openDrawer(id){
  const proj=project(), it=proj.tasks.find(x=>x.id===id); if(!it) return;
  state.selectedId=id;
  scrollGanttToTask(id);
  if(state.tab==='gantt') renderGantt();
  state.drawerAnchor=it.anchor||'start';
  state.pendingResources=(it.resources||[]).map(r=>[r[0],r[1]]);
  state.pendingPreds=(it.preds||[]).slice();
  const phase=PHASES.find(p=>p.id===it.phase);
  byId('dTitle').textContent=it.name;
  const pp=byId('dPhasePill'); pp.textContent=phase.name; pp.className='pill'; pp.style.cssText='background:transparent;border:1px solid var(--line-strong);color:var(--ink-dim);';
  const milestone=!!it.milestone;
  byId('dStart').value=iso(it.start); byId('dEnd').value=milestone?iso(it.start):iso(it.end-1);
  byId('dDur').value=milestone?'':(it.end-it.start);
  byId('dStatus').value=milestone?'upcoming':it.status;
  byId('dPct').value=milestone?0:it.pct; byId('dPctBar').style.width=(milestone?0:it.pct)+'%';
  byId('dIsMilestone').checked=milestone;
  updateDrawerMsUI(milestone);
  renderResPick(byId('dResources'), state.pendingResources);
  renderPredChips(proj, it);
  byId('dNotes').value=it.notes||'';
  const hist=it.history||[];
  byId('dHistory').innerHTML=hist.length? hist.map(h=>`<div class="history-item"><span class="date mono">${mapEscSafe(h.date)}</span> — ${mapEscSafe(h.text)}</div>`).join('') : '<div class="history-item">No changes recorded yet.</div>';
  resetDeleteBtn();
  byId('scrim').classList.add('open'); byId('drawer').classList.add('open');
}
function closeDrawer(){ byId('scrim').classList.remove('open'); byId('drawer').classList.remove('open'); state.selectedId=null; resetDeleteBtn(); if(state.tab==='gantt') renderGantt(); }
function saveDrawer(){
  const proj=project(), it=proj.tasks.find(x=>x.id===state.selectedId); if(!it) return;
  const wasMilestone=!!it.milestone, nowMilestone=byId('dIsMilestone').checked;
  const changed=[];
  if(wasMilestone!==nowMilestone) changed.push(nowMilestone?'converted to a milestone':'converted to a task');
  if(nowMilestone){
    const newStart=D(byId('dStart').value);
    if(newStart!==it.start||it.end!==newStart) changed.push('date moved to '+fmtShort(newStart));
    it.start=newStart; it.end=newStart; it.milestone=true;
    it.status='upcoming'; it.pct=0; it.resources=[];
    if(JSON.stringify(it.preds||[])!==JSON.stringify(state.pendingPreds)) changed.push('dependencies updated');
    it.preds=state.pendingPreds.slice();
  } else {
    const newStart=D(byId('dStart').value), newEnd=D(byId('dEnd').value)+1;
    if(newStart!==it.start||newEnd!==it.end||wasMilestone) changed.push('dates moved');
    if(byId('dStatus').value!==it.status) changed.push('status → '+statusLabel(byId('dStatus').value));
    let newPct=Math.max(0,Math.min(100,Number(byId('dPct').value)||0));
    if(byId('dStatus').value==='done') newPct=100;
    if(byId('dStatus').value==='upcoming') newPct=0;
    if(newPct!==it.pct) changed.push('progress → '+newPct+'%');
    it.start=newStart; it.end=Math.max(newEnd,newStart+1); it.status=byId('dStatus').value; it.pct=newPct; it.anchor=state.drawerAnchor;
    it.milestone=false;
    if(JSON.stringify(it.resources||[])!==JSON.stringify(state.pendingResources)) changed.push('resources updated');
    it.resources=state.pendingResources.map(r=>[r[0],r[1]]);
    if(JSON.stringify(it.preds||[])!==JSON.stringify(state.pendingPreds)) changed.push('dependencies updated');
    it.preds=state.pendingPreds.slice();
  }
  if(changed.length) pushHistory(it, changed.join(', ')+'.');
  it.notes=byId('dNotes').value;
  persistProject(proj);
  closeDrawer(); renderAll();
  showToast('✓ Saved — recorded as a dated update, not an overwrite.');
}
let deleteArm=false;
function resetDeleteBtn(){ deleteArm=false; const b=byId('dDelete'); if(b) b.textContent='Delete'; }

/* ---------- New task/milestone modal ---------- */
function openTaskModal({milestone, phase}){
  byId('taskModalTitle').textContent=milestone?'New milestone':'New task';
  byId('ntName').value='';
  byId('ntIsMilestone').checked=!!milestone;
  const phaseSel=byId('ntPhase'); phaseSel.innerHTML=PHASES.map(p=>`<option value="${mapEscSafe(p.id)}">${mapEscSafe(p.name)}</option>`).join('');
  if(phase) phaseSel.value=phase;
  byId('ntStart').value=iso(TODAY); byId('ntEnd').value=iso(TODAY+2);
  toggleMsFields();
  state.newTaskRes=[];
  renderResPick(byId('ntResources'), state.newTaskRes);
  byId('taskModalScrim').classList.add('open');
}
function toggleMsFields(){
  const ms=byId('ntIsMilestone').checked;
  byId('ntEndGroup').style.display=ms?'none':'flex';
  byId('ntResGroup').style.display=ms?'none':'flex';
}

/* ---------- New/edit resource modal ---------- */
let nrDeleteArm=false;
function openResModal(rk){
  state.editingResId=rk;
  byId('resModalTitle').textContent=rk?'Edit resource':'New resource';
  byId('nrName').value=rk?RES[rk].name:'';
  byId('nrCap').value=rk?RES[rk].cap:1;
  const seg=byId('nrShiftSeg'); seg.innerHTML='';
  SHIFTS.forEach(s=>{
    const b=document.createElement('button'); b.textContent=s.name.replace(' Shift',''); b.dataset.sid=s.id;
    b.className=(rk?RES[rk].shift:'day')===s.id?'active':'';
    b.onclick=()=>{ seg.querySelectorAll('button').forEach(x=>x.classList.remove('active')); b.classList.add('active'); };
    seg.appendChild(b);
  });
  byId('nrDelete').style.display=rk?'inline-flex':'none';
  nrDeleteArm=false; byId('nrDelete').textContent='Delete resource';
  byId('resModalScrim').classList.add('open');
}

/* ---------- New/edit project modal ---------- */
let editingProjId=null, pjDeleteArm=false;
function openProjModal(id){
  editingProjId=id;
  const p=id?PROJECTS.find(x=>x.id===id):null;
  byId('projModalTitle').textContent=p?'Edit project':'New project';
  byId('pjName').value=p?p.name:'';
  byId('pjStatus').value=p?p.status:'Active';
  byId('pjDelete').style.display=p?'inline-flex':'none';
  pjDeleteArm=false; byId('pjDelete').textContent='Delete project';
  byId('pjNote').textContent=p ? 'Deleting removes this project and everything scheduled in it — there is no undo.' : 'Starts empty — add resources and tasks once it’s created.';
  byId('projModalScrim').classList.add('open');
}
byId('newProjBtn').onclick=()=>openProjModal(null);
let loadDemoArm=false;
byId('loadDemoBtn').onclick=()=>{
  if(!loadDemoArm){ loadDemoArm=true; byId('loadDemoBtn').textContent='Replace everything with demo data?'; setTimeout(()=>{ loadDemoArm=false; byId('loadDemoBtn').textContent='↺ Load demo data'; },3000); return; }
  loadDemoArm=false; byId('loadDemoBtn').textContent='↺ Load demo data';
  PROJECTS=SEED_PROJECTS.map(p=>({...p}));
  RES={...SEED_RES}; SHIFTS=SEED_SHIFTS.map(s=>({...s})); POB_CAP=SEED_POB_CAP; LANES=[];
  state.projectId=PROJECTS[0].id; state.selectedId=null;
  persistConfig(); persistProjectIndex(); PROJECTS.forEach(persistProject);
  renderAll();
  showToast('✓ Demo data loaded — this app starts empty by default; this button was for trying it out.');
};
let clearDataArm=false;
byId('clearDataBtn').onclick=()=>{
  if(!clearDataArm){ clearDataArm=true; byId('clearDataBtn').textContent='Confirm — delete everything?'; setTimeout(()=>{ clearDataArm=false; byId('clearDataBtn').textContent='🗑 Clear all data'; },3000); return; }
  clearDataArm=false; byId('clearDataBtn').textContent='🗑 Clear all data';
  PROJECTS=BLANK_PROJECTS.map(p=>({...p})); RES={...BLANK_RES}; SHIFTS=SEED_SHIFTS.map(s=>({...s})); POB_CAP=BLANK_POB_CAP; LANES=[];
  state.projectId=PROJECTS[0].id; state.selectedId=null; state.multiSel.clear();
  persistConfig(); persistProjectIndex(); PROJECTS.forEach(persistProject);
  renderAll();
  showToast('✓ All data cleared.');
};
byId('projModalClose').onclick=()=>byId('projModalScrim').classList.remove('open');
byId('pjCancel').onclick=()=>byId('projModalScrim').classList.remove('open');
byId('projModalScrim').onclick=(e)=>{ if(e.target.id==='projModalScrim') byId('projModalScrim').classList.remove('open'); };
byId('pjSave').onclick=()=>{
  const name=byId('pjName').value.trim(); if(!name) return;
  const status=byId('pjStatus').value;
  if(editingProjId){
    const p=PROJECTS.find(x=>x.id===editingProjId);
    if(p){ p.name=name; p.status=status; p.statusClass=statusClassFor(status); persistProject(p); }
  } else {
    const np={id:uid('proj'), name, status, statusClass:statusClassFor(status), tasks:[], transfers:[]};
    PROJECTS.push(np);
    persistProject(np); persistProjectIndex();
    state.projectId=np.id; state.selectedId=null;
  }
  byId('projModalScrim').classList.remove('open');
  renderAll();
  showToast(editingProjId?'✓ Project updated.':'✓ Project created — switched to it.');
};
byId('pjDelete').onclick=()=>{
  if(!pjDeleteArm){ pjDeleteArm=true; byId('pjDelete').textContent='Confirm delete?'; setTimeout(()=>{pjDeleteArm=false; byId('pjDelete').textContent='Delete project';},3000); return; }
  if(PROJECTS.length<=1){ showToast('At least one project has to remain.'); return; }
  const id=editingProjId;
  if(DB) DB.doc('projects/'+id).delete().catch(()=>{});
  PROJECTS=PROJECTS.filter(p=>p.id!==id);
  persistProjectIndex();
  if(state.projectId===id){ state.projectId=PROJECTS[0].id; state.selectedId=null; }
  byId('projModalScrim').classList.remove('open');
  renderAll();
  showToast('✓ Project deleted.');
};

/* ---------- render dispatcher ---------- */
function renderAll(){
  renderSidebar();
  renderPobBanner();
  renderToolbar();
  if(state.tab==='gantt') renderGantt();
  else if(state.tab==='resources'){ renderShiftTable(); renderResourcesPanel(); }
  else if(state.tab==='network') renderNetwork();
  else if(state.tab==='dashboard') renderDashboard();
  else if(state.tab==='guide') renderGuide();
}

/* ---------- wiring ---------- */
byId('tabbar').addEventListener('click', e=>{ const b=e.target.closest('button'); if(b) switchTab(b.dataset.tab); });
byId('dClose').onclick=closeDrawer;
byId('dCancel').onclick=closeDrawer;
byId('dSave').onclick=saveDrawer;
byId('scrim').onclick=closeDrawer;
byId('dPct').addEventListener('input', ()=>{ byId('dPctBar').style.width=(Number(byId('dPct').value)||0)+'%'; });
byId('dStatus').addEventListener('change', ()=>{
  const v=byId('dStatus').value;
  if(v==='done'){ byId('dPct').value=100; }
  else if(v==='upcoming'){ byId('dPct').value=0; }
  byId('dPctBar').style.width=(Number(byId('dPct').value)||0)+'%';
});
byId('dDelete').onclick=()=>{
  if(!deleteArm){ deleteArm=true; byId('dDelete').textContent='Confirm delete?'; setTimeout(()=>{ if(deleteArm) resetDeleteBtn(); },3000); return; }
  const proj=project(), it=proj.tasks.find(x=>x.id===state.selectedId); if(!it) return;
  const parentId=it.parent;
  proj.tasks.forEach(x=>{ x.preds=(x.preds||[]).filter(p=>p!==it.id); });
  proj.tasks=proj.tasks.filter(x=>x.id!==it.id);
  cleanupEmptyGroup(proj, parentId);
  const idx=PROJECTS.findIndex(p=>p.id===proj.id); PROJECTS[idx]=proj;
  persistProject(proj);
  closeDrawer(); renderAll(); showToast('✓ Deleted.');
};

byId('ntIsMilestone').onchange=toggleMsFields;
byId('taskModalClose').onclick=()=>byId('taskModalScrim').classList.remove('open');
byId('ntCancel').onclick=()=>byId('taskModalScrim').classList.remove('open');
byId('taskModalScrim').onclick=(e)=>{ if(e.target.id==='taskModalScrim') byId('taskModalScrim').classList.remove('open'); };
byId('ntCreate').onclick=()=>{
  const proj=project();
  const name=byId('ntName').value.trim()||'Untitled task';
  const phase=byId('ntPhase').value;
  const isMs=byId('ntIsMilestone').checked;
  const start=D(byId('ntStart').value);
  const id=uid(isMs?'m':'t');
  let obj;
  if(isMs){ obj={id,phase,name,start,end:start,milestone:true,preds:[],history:[{date:iso(TODAY),text:'By You — Milestone created.'}]}; }
  else {
    let end=D(byId('ntEnd').value)+1; if(end<=start) end=start+1;
    obj={id,phase,name,start,end,resources:state.newTaskRes.map(r=>[r[0],r[1]]),preds:[],status:'upcoming',pct:0,notes:'',history:[{date:iso(TODAY),text:'By You — Task created.'}]};
  }
  proj.tasks.push(obj);
  persistProject(proj);
  byId('taskModalScrim').classList.remove('open');
  renderAll(); showToast('✓ Created.');
};

byId('resModalClose').onclick=()=>byId('resModalScrim').classList.remove('open');
byId('nrCancel').onclick=()=>byId('resModalScrim').classList.remove('open');
byId('resModalScrim').onclick=(e)=>{ if(e.target.id==='resModalScrim') byId('resModalScrim').classList.remove('open'); };
byId('nrSave').onclick=()=>{
  const name=byId('nrName').value.trim(); if(!name) return;
  const cap=Math.max(1, Number(byId('nrCap').value)||1);
  const activeBtn=byId('nrShiftSeg').querySelector('button.active');
  const shift=activeBtn?activeBtn.dataset.sid:'day';
  if(state.editingResId) Object.assign(RES[state.editingResId], {name,cap,shift});
  else RES[uid('res')]={name,cap,shift};
  persistConfig();
  byId('resModalScrim').classList.remove('open');
  renderAll(); showToast('✓ Resource saved.');
};
byId('nrDelete').onclick=()=>{
  if(!nrDeleteArm){ nrDeleteArm=true; byId('nrDelete').textContent='Confirm delete?'; setTimeout(()=>{nrDeleteArm=false; byId('nrDelete').textContent='Delete resource';},3000); return; }
  const rk=state.editingResId; if(!rk) return;
  PROJECTS.forEach(p=>p.tasks.forEach(t=>{ if(t.resources) t.resources=t.resources.filter(r=>r[0]!==rk); }));
  delete RES[rk];
  persistConfig(); PROJECTS.forEach(persistProject);
  byId('resModalScrim').classList.remove('open');
  renderAll(); showToast('✓ Resource deleted.');
};

byId('xfModeSeg').addEventListener('click', e=>{ const b=e.target.closest('button'); if(!b) return; xfMode=b.dataset.mode; byId('xfModeSeg').querySelectorAll('button').forEach(x=>x.classList.toggle('active', x===b)); });
byId('xfAddLine').onclick=()=>{ const firstRk=Object.keys(RES)[0]; if(!firstRk){ showToast('Add a resource first (Resources tab).'); return; } state.xfManifest.push([firstRk,1,'in']); renderManifestRows(); };
byId('xferModalClose').onclick=()=>byId('xferModalScrim').classList.remove('open');
byId('xfCancel').onclick=()=>byId('xferModalScrim').classList.remove('open');
byId('xferModalScrim').onclick=(e)=>{ if(e.target.id==='xferModalScrim') byId('xferModalScrim').classList.remove('open'); };
byId('xfSave').onclick=()=>{
  const proj=project();
  const label=byId('xfLabel').value.trim()||'Transfer';
  const day=D(byId('xfDate').value);
  proj.transfers=proj.transfers||[];
  if(state.editingXferId){
    const x=proj.transfers.find(t=>t.id===state.editingXferId);
    if(x){ x.mode=xfMode; x.day=day; x.label=label; x.manifest=state.xfManifest.map(m=>[m[0],m[1],m[2]]); }
  } else {
    proj.transfers.push({id:uid('xf'), mode:xfMode, day, label, manifest:state.xfManifest.map(m=>[m[0],m[1],m[2]])});
  }
  persistProject(proj);
  byId('xferModalScrim').classList.remove('open');
  renderAll(); showToast('✓ Transfer saved.');
};
byId('xfDelete').onclick=()=>{
  if(!xfDeleteArm){ xfDeleteArm=true; byId('xfDelete').textContent='Confirm delete?'; setTimeout(()=>{xfDeleteArm=false; byId('xfDelete').textContent='Delete transfer';},3000); return; }
  const proj=project();
  proj.transfers=(proj.transfers||[]).filter(t=>t.id!==state.editingXferId);
  persistProject(proj);
  byId('xferModalScrim').classList.remove('open');
  renderAll(); showToast('✓ Transfer deleted.');
};

byId('exportModalClose').onclick=()=>byId('exportModalScrim').classList.remove('open');
byId('exportModalClose2').onclick=()=>byId('exportModalScrim').classList.remove('open');
byId('exportModalScrim').onclick=(e)=>{ if(e.target.id==='exportModalScrim') byId('exportModalScrim').classList.remove('open'); };
byId('expJson').onclick=()=>{ byId('exportModalScrim').classList.remove('open'); doExportJSON(); };
byId('expTemplate').onclick=()=>{ byId('exportModalScrim').classList.remove('open'); doDownloadTemplate(); };
byId('expXlsx').onclick=()=>{ byId('exportModalScrim').classList.remove('open'); doExportXlsx(); };
byId('expCsv').onclick=()=>{ byId('exportModalScrim').classList.remove('open'); doExportCSV(); };
byId('expPrint').onclick=()=>{ byId('exportModalScrim').classList.remove('open'); window.print(); };
byId('buildInfo').textContent=BUILD_INFO;

/* ---------- theme toggle: System → Light → Dark, remembered per-viewer ----------
   The CSS already defines all three states (bare :root, the dark media query, and
   :root[data-theme]) — this just drives which one applies. Runs before loadState()
   so the right theme is in place from first paint, not after an async round-trip. */
const THEME_ICONS={system:'◐', light:'☀', dark:'☾'};
const THEME_LABELS={system:'System', light:'Light', dark:'Dark'};
function getStoredTheme(){ try{ return localStorage.getItem('workflow_theme'); }catch(e){ return null; } }
function setStoredTheme(v){ try{ if(v) localStorage.setItem('workflow_theme', v); else localStorage.removeItem('workflow_theme'); }catch(e){} }
function applyTheme(mode){
  if(mode==='light'||mode==='dark') document.documentElement.setAttribute('data-theme',mode);
  else document.documentElement.removeAttribute('data-theme');
  const btn=byId('themeToggle');
  const label=THEME_LABELS[mode]||THEME_LABELS.system;
  btn.innerHTML=`<span class="ic">${THEME_ICONS[mode]||THEME_ICONS.system}</span><span>${label}</span>`;
  btn.title='Theme: '+label+' — click to change';
}
let themeMode=getStoredTheme()||'system';
applyTheme(themeMode);
byId('themeToggle').onclick=()=>{
  themeMode = themeMode==='system' ? 'light' : themeMode==='light' ? 'dark' : 'system';
  setStoredTheme(themeMode==='system'?null:themeMode);
  applyTheme(themeMode);
};

loadState().then(()=>{ undoStack=[]; redoStack=[]; lastSnapshot=snapshotAll(); _undoCoalesceT=Date.now(); updateUndoRedoButtons(); renderAll(); });
