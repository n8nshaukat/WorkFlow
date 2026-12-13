/* Synthetic, invented sample inputs (no real project data). Each mimics a source we expect people to upload. */
(function(root){
const F=[
{id:'msproject',label:'MS Project export',filename:'msproject-export.csv',
 note:'ID, Task Name, Duration "5 days", dd/mm dates with weekday, predecessors by row number, Resource Names, % Complete, Outline Level.',
 text:`ID,Task Name,Duration,Start,Finish,Predecessors,Resource Names,% Complete,Outline Level
1,Mobilisation,10 days,Mon 15/03/2027,Fri 26/03/2027,,,100%,1
2,Site setup,3 days,Mon 15/03/2027,Wed 17/03/2027,,Rigging Crew,100%,2
3,Equipment arrives,0 days,Thu 18/03/2027,Thu 18/03/2027,2,,100%,2
4,Install phase,12 days,Fri 19/03/2027,Mon 05/04/2027,3,"Rigging Crew,Crane Operator",40%,1
5,Lift module A,4 days,Fri 19/03/2027,Wed 24/03/2027,3,Crane Operator,60%,2
6,Lift module B,4 days,Thu 25/03/2027,Tue 30/03/2027,5FS+1 day,Crane Operator,20%,2
7,Hook-up,4 days,Wed 31/03/2027,Mon 05/04/2027,6,"Rigging Crew,Electrician",0%,2
8,Commissioning,6 days,Tue 06/04/2027,Tue 13/04/2027,4,Electrician,0%,1
`},
{id:'primavera',label:'Primavera P6 export',filename:'p6-export.csv',
 note:'Activity ID / Activity Name, Original Duration "10d", predecessors like A1020FS+2d, Resource ID, Activity % Complete.',
 text:`Activity ID,Activity Name,Original Duration,Start,Finish,Predecessors,Resource ID,Activity % Complete
A1000,Project start,0d,01-Mar-27,01-Mar-27,,,100
A1010,Engineering,10d,01-Mar-27,12-Mar-27,A1000,ENG,100
A1020,Procurement,15d,08-Mar-27,26-Mar-27,A1010SS+5d,PROC,70
A1030,Fabrication,20d,29-Mar-27,23-Apr-27,"A1020FS+2d,A1010",FAB,10
A1040,Delivery,5d,26-Apr-27,30-Apr-27,A1030,LOG,0
A1050,Project complete,0d,30-Apr-27,30-Apr-27,A1040,,0
`},
{id:'messy',label:'Messy sheet (title rows, odd headers)',filename:'messy-plan.csv',
 note:'Title rows above the table, headers on row 4 (Task / Planned Start / Planned Finish / Owner / Comments), text dates "12-Mar-27", a blank row and a footer note.',
 text:`Demo Build-out - master plan,,,,
Exported 2027-03-01,,,,
,,,,
Task,Planned Start,Planned Finish,Owner,Comments
Survey,12-Mar-27,16-Mar-27,Alice,Weather dependent
Foundations,17-Mar-27,30-Mar-27,Bob,
Steel erection,31-Mar-27,20-Apr-27,Bob and Chen,Needs crane
,,,,
Handover,21-Apr-27,21-Apr-27,Alice,
* dates subject to change,,,,
`},
{id:'nsd',label:'Name + Start + Duration (no Finish)',filename:'name-start-duration.csv',
 note:'Two of the three timing inputs → Finish is derived.',
 text:`Task,Start,Duration
Kick-off,2027-05-03,1
Design,2027-05-04,10
Build,2027-05-18,15
Test,2027-06-08,5
`},
{id:'nfd',label:'Name + Finish + Duration (no Start)',filename:'name-finish-duration.csv',
 note:'Two of three again, other combination → Start is derived backwards from Finish.',
 text:`Task,Finish,Duration
Design,2027-05-14,10
Build,2027-06-04,15
Test,2027-06-14,5
`},
{id:'ns',label:'Name + Start only',filename:'name-start-only.csv',
 note:'Only one of the three → partial: 1-day bars, clearly flagged.',
 text:`Task,Start
Kick-off,2027-05-03
Design review,2027-05-17
Go-live,2027-06-14
`},
{id:'nd_pred',label:'Name + Duration + Predecessors (no dates)',filename:'name-duration-preds.csv',
 note:'No dates at all, but Duration + Predecessors lets the app sequence tasks from a project start date you pick.',
 text:`Task,Duration,Predecessors,ID
Excavate,5d,,T1
Pour footings,3d,T1,T2
Frame walls,8d,T2,T3
Roof,6d,T3,T4
Fit-out,10d,"T3,T4",T5
`},
{id:'n',label:'Name only (a plain to-do list)',filename:'names-only.csv',
 note:'No timing at all → can be imported as an unscheduled list, then dragged onto the timeline.',
 text:`Task,Owner
Order materials,Dana
Book crane,Dana
Permit application,Eli
Safety induction,Eli
`},
{id:'pob',label:'Tracking data: POB by date (offshore)',filename:'pob-by-date.csv',
 note:'Mimics the file that was mis-read as a roster: effective date + people on board, no limit column. Recognised as tracking data; suggested lane "POB".',
 text:`Effective Date,POB,Change
2027-03-16 01:00,42,+6
2027-03-17 10:00,48,+6
2027-03-18 07:00,55,+7
2027-03-19 07:00,55,0
2027-03-22 07:00,61,+6
2027-03-29,70,+9
2027-04-03 08:00,66,-4
2027-04-09 08:00,58,-8
Notes: figures reflect crew on board at the effective date shown (not a daily series),,
`},
{id:'beds',label:'Tracking data: beds vs capacity (non-offshore)',filename:'bed-occupancy.csv',
 note:'Different project type, same flow: date + beds occupied + a capacity column whose limit changes mid-way (60 → 70). Breach days are flagged as soft warnings.',
 text:`Date,Beds Occupied,Bed Capacity
2027-03-01,40,60
2027-03-08,52,60
2027-03-15,58,60
2027-03-22,66,60
2027-03-29,63,60
2027-04-05,66,70
2027-04-12,71,70
2027-04-19,64,70
`},
{id:'roster',label:'Resource roster',filename:'resources.csv',
 note:'Optional separate resource list: name + capacity + shift.',
 text:`Resource,Capacity,Shift
Rigging Crew,6,Day
Crane Operator,2,Day
Electrician,4,Night
Surveyor,1,Day
`},
{id:'usdates',label:'US-style dates (mm/dd/yyyy)',filename:'us-dates.csv',
 note:'Tests date-order detection: 3/25/2027 forces month-first.',
 text:`Task Name,Start Date,End Date
Prep,3/1/2027,3/5/2027
Phase 1,3/8/2027,3/25/2027
Phase 2,3/26/2027,4/9/2027
`}
];
root.WF_FIXTURES=F;
if(typeof module!=='undefined') module.exports=F;
})(typeof window!=='undefined'?window:globalThis);
