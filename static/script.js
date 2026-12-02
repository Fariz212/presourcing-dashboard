// ---------- storage keys & setup ----------
const API_URL = 'http://3.107.94.65:5000/api/presourcing';

let projects = [];
let team = [];
let activeTab = 'overview';
let openProjectId = null;
let modal = null; 
let modalScroll = 0;
let filters = { priority:'all', status:'all', waitingFor:'all', search:'', view:'all' };
let storageOk = true;
let activities = [];
let historyOpenProjectId = null;

function uid(p){ return p + '_' + Math.random().toString(36).slice(2,9); }
function nowIso(){ return new Date().toISOString(); }
function todayStr(){
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
}
function normalizeProject(project){
  const p = { ...project };
  p.status = ['ongoing','no_update','win','lose'].includes(p.status) ? p.status : 'ongoing';
  p.priority = ['Medium','High','Urgent'].includes(p.priority) ? p.priority : 'Medium';
  p.createdAt = p.createdAt || todayStr();
  p.updatedAt = p.updatedAt || null;
  p.lastActivityAt = p.lastActivityAt || p.updatedAt || null;
  p.closedAt = p.status === 'win' || p.status === 'lose' ? (p.closedAt || null) : null;
  p.sows = Array.isArray(p.sows) ? p.sows : [];
  p.sows.forEach(sow => {
    sow.boqs = Array.isArray(sow.boqs) ? sow.boqs : [];
    sow.boqs.forEach(boq => {
      boq.items = Array.isArray(boq.items) ? boq.items : [];
      boq.items.forEach(item => { item.picIds = Array.isArray(item.picIds) ? item.picIds : []; });
    });
  });
  if (p.status === 'no_update') {
    p.waiting = p.waiting || {
      stage:'non_rfi', waitingFor:'other', since:p.createdAt,
      lastFollowUpAt:null, nextFollowUpAt:null, note:''
    };
  } else {
    p.waiting = p.waiting || null;
  }
  return p;
}

// ---------- seed data (Fallback jika server mati) ----------
function seedData(){
  team = ['Budi','Sari','Andi','Rahma','Fajar'];
  projects = [
    {
      id: uid('proj'), name:'Project Pertamina — Security & Monitoring',
      requestorName:'Marcel', requestorDept:'SA G&P',
      priority:'High', status:'win', leadId:'Budi',
      sphMode:'item', projectSphAwal:null, projectSphFinal:null,
      createdAt:'2026-07-02', closedAt:'2026-07-22',
      sows:[{
        id:uid('sow'), name:'SoW Security & Monitoring',
        boqs:[{
          id:uid('boq'), name:'BoQ Utama',
          items:[
            {id:uid('item'), product:'CCTV', picIds:['Budi','Sari'], sphAwal:520000000, sphFinal:452000000},
            {id:uid('item'), product:'SDWAN', picIds:['Andi'], sphAwal:310000000, sphFinal:298000000},
            {id:uid('item'), product:'License Security', picIds:['Rahma'], sphAwal:145000000, sphFinal:145000000},
            {id:uid('item'), product:'Monitoring System', picIds:['Budi','Fajar'], sphAwal:210000000, sphFinal:187000000}
          ]
        }]
      }]
    },
    {
      id: uid('proj'), name:'Project Jakarta Commerce — Network Upgrade',
      requestorName:'Megati', requestorDept:'SA Jakarta Commerce',
      priority:'Urgent', status:'ongoing', leadId:'Andi',
      sphMode:'project', projectSphAwal:680000000, projectSphFinal:null,
      createdAt:'2026-08-15', closedAt:null,
      sows:[{
        id:uid('sow'), name:'SoW Network Upgrade',
        boqs:[{
          id:uid('boq'), name:'BoQ Core',
          items:[
            {id:uid('item'), product:'Router & Switching', picIds:['Andi'], sphAwal:null, sphFinal:null},
            {id:uid('item'), product:'Wifi Access Point', picIds:['Sari','Fajar'], sphAwal:null, sphFinal:null}
          ]
        }]
      }]
    }
  ];
}

// ---------- persistence ----------
async function loadAll(){
  try {
    const response = await fetch(API_URL);
    if (!response.ok) throw new Error("Gagal terhubung ke Backend");
    const data = await response.json();

    if (!data.projects || !data.team || (data.projects.length === 0 && data.team.length === 0)) {
      seedData();
      projects = projects.map(normalizeProject);
      await saveAll();
    } else {
      projects = (data.projects || []).map(normalizeProject);
      team = data.team || [];
    }
    storageOk = true;
  } catch(e) {
    console.error("Backend error/offline:", e);
    storageOk = false;
    if(projects.length === 0) {
      seedData();
      projects = projects.map(normalizeProject);
    }
  }

  try {
    const response = await fetch(API_URL + '/activities');
    if (!response.ok) throw new Error("Activity history tidak dapat dimuat");
    const data = await response.json();
    activities = Array.isArray(data.activities) ? data.activities : [];
  } catch(e) {
    activities = [];
    console.warn("Activity history offline/unavailable:", e);
  }
  render();
}

async function saveAll(){
  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projects: projects, team: team })
    });
    if (!response.ok) throw new Error("Gagal menyimpan ke Backend");
    storageOk = true;
  } catch(e) {
    console.error("Gagal menyimpan data:", e);
    storageOk = false;
  }
  render();
}

async function recordActivity(projectId, activityType, payload = {}){
  const activity = {
    activity_id:uid('act'),
    project_id:projectId,
    activity_type:activityType,
    payload,
    created_at:nowIso()
  };
  activities.push(activity);
  try {
    const response = await fetch(API_URL + '/activities', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(activity)
    });
    if (!response.ok) throw new Error('Gagal menyimpan activity history');
    const data = await response.json();
    if (data.activity) {
      activities = activities.map(item => item.activity_id === activity.activity_id ? data.activity : item);
    }
    return true;
  } catch(e) {
    console.warn('Activity disimpan lokal, sinkronisasi gagal:', e);
    return false;
  }
}

// ---------- computations ----------
function allItems(proj){
  const out=[];
  (proj.sows||[]).forEach(s=> (s.boqs||[]).forEach(b=> (b.items||[]).forEach(it=> out.push(it))));
  return out;
}
function projectSph(proj){
  if(proj.sphMode==='project'){
    return { awal: proj.projectSphAwal, final: proj.projectSphFinal };
  }
  const items = allItems(proj);
  let awal=0, final=0, hasAwal=false, hasFinal=true;
  items.forEach(it=>{
    if(it.sphAwal!=null){ awal += Number(it.sphAwal); hasAwal=true; }
    if(it.sphFinal==null){ hasFinal=false; } else { final += Number(it.sphFinal); }
  });
  return { awal: hasAwal?awal:null, final: (hasFinal && items.length)?final:null };
}
function efficiencyPct(awal, final){
  if(awal==null || final==null || awal<=0) return null;
  return (awal-final)/awal*100;
}
function durationDays(proj){
  const start = new Date(proj.createdAt);
  const end = proj.closedAt ? new Date(proj.closedAt) : new Date();
  return Math.max(0, Math.round((end-start)/(1000*60*60*24)));
}
function uniquePicsInProject(proj){
  const set = new Set();
  if(proj.leadId) set.add(proj.leadId);
  allItems(proj).forEach(it=> (it.picIds||[]).forEach(p=>set.add(p)));
  return [...set];
}
function computePicStats(){
  const stats = {};
  team.forEach(m=> stats[m] = { leadCount:0, supportLoad:0, participationShare:0, winShare:0, effSum:0, effWeight:0 });
  projects.forEach(proj=>{
    if(proj.leadId && stats[proj.leadId]) stats[proj.leadId].leadCount++;
    const uniq = uniquePicsInProject(proj);
    if(isClosedProject(proj) && uniq.length){
      const share = 1/uniq.length;
      uniq.forEach(p=>{
        if(!stats[p]) return;
        stats[p].participationShare += share;
        if(proj.status==='win') stats[p].winShare += share;
      });
    }
    if(proj.sphMode==='item'){
      allItems(proj).forEach(it=>{
        const pics = it.picIds && it.picIds.length ? it.picIds : [];
        if(!pics.length) return;
        const share = 1/pics.length;
        const eff = efficiencyPct(it.sphAwal, it.sphFinal);
        pics.forEach(p=>{
          if(!stats[p]) return;
          stats[p].supportLoad += share;
          if(eff!=null){ stats[p].effSum += eff*share; stats[p].effWeight += share; }
        });
      });
    } else {
      const eff = efficiencyPct(proj.projectSphAwal, proj.projectSphFinal);
      allItems(proj).forEach(it=>{
        const pics = it.picIds && it.picIds.length ? it.picIds : [];
        if(!pics.length) return;
        const share = 1/pics.length;
        pics.forEach(p=>{
          if(!stats[p]) return;
          stats[p].supportLoad += share;
          if(eff!=null){ stats[p].effSum += eff*share; stats[p].effWeight += share; }
        });
      });
    }
  });
  return stats;
}
function isClosedProject(project){ return project.status === 'win' || project.status === 'lose'; }
function isActiveProject(project){ return project.status === 'ongoing' || project.status === 'no_update'; }
function dateAgeDays(value){
  if(!value) return null;
  const parsed = new Date(value);
  if(Number.isNaN(parsed.getTime())) return null;
  const date = new Date(parsed.getFullYear(),parsed.getMonth(),parsed.getDate());
  const today = new Date(todayStr() + 'T00:00:00');
  return Math.max(0, Math.floor((today - date) / 86400000));
}
function formatLocalDate(value){
  if(!value) return '—';
  const date=new Date(value);
  return Number.isNaN(date.getTime()) ? String(value).slice(0,10) : date.toLocaleDateString('id-ID');
}
function formatLocalDateTime(value){
  if(!value) return '—';
  const date=new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('id-ID',{
    day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  });
}
function waitingAgeDays(project){ return project.status === 'no_update' ? dateAgeDays(project.waiting && project.waiting.since) : null; }
function stagnationDays(project){ return dateAgeDays(project.lastActivityAt || project.updatedAt); }
function stagnationLevel(project){
  const age = stagnationDays(project);
  if(age == null || age <= 7) return 'normal';
  return age <= 14 ? 'warning' : 'critical';
}
function isFollowupOverdue(project){
  const next = project.waiting && project.waiting.nextFollowUpAt;
  return project.status === 'no_update' && !!next && next < todayStr();
}
function stageLabel(stage){
  return ({before_rfi:'Before RFI',after_rfi:'After RFI',non_rfi:'Non-RFI / Other'})[stage] || '—';
}
function waitingForLabel(value){
  return ({presales:'Presales',sales:'Sales',customer:'Customer',internal_presourcing:'Internal Presourcing',other:'Other'})[value] || '—';
}
function overallKpis(){
  const active = projects.filter(isActiveProject).length;
  const noUpdate = projects.filter(p=>p.status==='no_update').length;
  const closed = projects.filter(isClosedProject);
  const wins = closed.filter(p=>p.status==='win').length;
  const winRate = closed.length ? (wins/closed.length*100) : null;
  const effs = projects.map(p=>{ const s=projectSph(p); return efficiencyPct(s.awal,s.final); }).filter(e=>e!=null);
  const avgEff = effs.length ? effs.reduce((a,b)=>a+b,0)/effs.length : null;
  const durs = closed.map(p=>durationDays(p));
  const avgDur = durs.length ? Math.round(durs.reduce((a,b)=>a+b,0)/durs.length) : null;
  const followupOverdue = projects.filter(isFollowupOverdue).length;
  return { active, noUpdate, followupOverdue, winRate, avgEff, avgDur, total:projects.length };
}

function fmtIdr(n){
  if(n==null) return '—';
  return 'Rp ' + Math.round(n).toLocaleString('id-ID');
}
function fmtPct(n){ return n==null ? '—' : n.toFixed(1)+'%'; }
function tagPriority(p){
  const cls = p==='Urgent'?'tag-urgent':p==='High'?'tag-high':'tag-medium';
  return `<span class="tag ${cls}">${p}</span>`;
}
function tagStatus(s){
  const map = {
    ongoing:{cls:'tag-ongoing',label:'Berjalan'},
    no_update:{cls:'tag-no-update',label:'No Update'},
    win:{cls:'tag-win',label:'Menang'},
    lose:{cls:'tag-lose',label:'Kalah'}
  };
  const item = map[s] || map.ongoing;
  return `<span class="tag ${item.cls}">${item.label}</span>`;
}

// ---------- render ----------
function render(){
  const app = document.getElementById('app');
  const k = overallKpis();
  app.innerHTML = `
    <div class="hdr">
      <div>
        <h1>Presourcing Control</h1>
        <div class="sub">Monitoring beban, efisiensi, dan win rate tim presourcing lintas project${storageOk?' · <span style="color:var(--green)">Online (tersinkronisasi)</span>':' · <span style="color:var(--red)">Offline (koneksi database terputus)</span>'}</div>
      </div>
      <div class="tabs">
        ${tabBtn('overview','Overview')}
        ${tabBtn('projects','Project')}
        ${tabBtn('team','Tim &amp; Load')}
      </div>
    </div>

    <div class="kpirow">
      <div class="kpi"><div class="label">Project Aktif</div><div class="val">${k.active}</div></div>
      <div class="kpi"><div class="label">Win Rate Project</div><div class="val">${k.winRate==null?'—':k.winRate.toFixed(0)}<span class="unit">${k.winRate==null?'':'%'}</span></div></div>
      <div class="kpi"><div class="label">Rata-rata Efficiency</div><div class="val">${k.avgEff==null?'—':k.avgEff.toFixed(1)}<span class="unit">${k.avgEff==null?'':'%'}</span></div></div>
      <div class="kpi"><div class="label">Rata-rata Durasi (closed)</div><div class="val">${k.avgDur==null?'—':k.avgDur}<span class="unit">${k.avgDur==null?'':'hari'}</span></div></div>
    </div>

    <div id="tabcontent"></div>
  `;
  const content = document.getElementById('tabcontent');
  if(activeTab==='overview') content.innerHTML = renderOverview();
  if(activeTab==='projects') content.innerHTML = renderProjects();
  if(activeTab==='team') content.innerHTML = renderTeam();
  
  wireEvents();
  if(modal) renderModal();
}

function tabBtn(id,label){
  return `<div class="tab ${activeTab===id?'active':''}" data-tab="${id}">${label}</div>`;
}

function renderOverview(){
  const byPriority = {Urgent:0, High:0, Medium:0};
  projects.forEach(p=> byPriority[p.priority] = (byPriority[p.priority]||0)+1);
  const urgentActive = projects.filter(p=>p.priority==='Urgent' && isActiveProject(p));
  return `
    <div class="panel">
      <div class="panel-hd"><h2>Distribusi prioritas</h2></div>
      <div class="panel-body">
        <div class="lb-row"><div class="lb-name">Urgent</div><div class="lb-bar-track"><div class="lb-bar-fill" style="width:${pct(byPriority.Urgent,projects.length)}%; background:var(--red)"></div></div><div class="lb-val">${byPriority.Urgent}</div></div>
        <div class="lb-row"><div class="lb-name">High</div><div class="lb-bar-track"><div class="lb-bar-fill" style="width:${pct(byPriority.High,projects.length)}%"></div></div><div class="lb-val">${byPriority.High}</div></div>
        <div class="lb-row"><div class="lb-name">Medium</div><div class="lb-bar-track"><div class="lb-bar-fill" style="width:${pct(byPriority.Medium,projects.length)}%; background:var(--slate)"></div></div><div class="lb-val">${byPriority.Medium}</div></div>
      </div>
    </div>
    <div class="panel">
      <div class="panel-hd"><h2>Perlu perhatian — project urgent yang masih berjalan</h2></div>
      <div class="panel-body">
        ${urgentActive.length===0 ? '<div class="empty">Tidak ada project urgent yang masih berjalan.</div>' :
          urgentActive.map(p=>`<div style="padding:6px 0; border-bottom:1px solid var(--border-soft); font-size:13px;">
            <strong>${p.name}</strong> · ${p.requestorName} (${p.requestorDept}) · berjalan ${durationDays(p)} hari
          </div>`).join('')}
      </div>
    </div>
  `;
}

function pct(n,total){ return total? (n/total*100).toFixed(0) : 0; }

function renderProjects(){
  const counts = {
    total:projects.length,
    ongoing:projects.filter(p=>p.status==='ongoing').length,
    noUpdate:projects.filter(p=>p.status==='no_update').length,
    overdue:projects.filter(isFollowupOverdue).length
  };
  const filtered = projects.filter(p=>{
    if(filters.priority!=='all' && p.priority!==filters.priority) return false;
    if(filters.status!=='all' && p.status!==filters.status) return false;
    if(filters.waitingFor!=='all' && (!p.waiting || p.waiting.waitingFor!==filters.waitingFor)) return false;
    if(filters.search){
      const haystack = [p.name,p.requestorName,p.requestorDept,p.leadId].join(' ').toLowerCase();
      if(!haystack.includes(filters.search.toLowerCase())) return false;
    }
    if(filters.view==='ongoing' && p.status!=='ongoing') return false;
    if(filters.view==='no_update' && p.status!=='no_update') return false;
    if(filters.view==='after_rfi' && !(p.status==='no_update' && p.waiting && p.waiting.stage==='after_rfi')) return false;
    if(filters.view==='overdue' && !isFollowupOverdue(p)) return false;
    if(filters.view==='closed' && !isClosedProject(p)) return false;
    return true;
  });

  const views = [
    ['all','All Projects'],['ongoing','Ongoing'],['no_update','No Update'],
    ['after_rfi','After RFI'],['overdue','Follow-up Overdue'],['closed','Closed']
  ];
  return `
    <div class="project-kpis">
      <div class="project-kpi"><div class="label">Total Projects</div><div class="value mono">${counts.total}</div></div>
      <div class="project-kpi"><div class="label">Ongoing</div><div class="value mono">${counts.ongoing}</div></div>
      <div class="project-kpi"><div class="label">No Update</div><div class="value mono">${counts.noUpdate}</div></div>
      <div class="project-kpi"><div class="label">Follow-up Overdue</div><div class="value mono">${counts.overdue}</div></div>
    </div>
    <div class="panel">
      <div class="panel-hd">
        <h2>Project Register</h2>
        <button class="btn-primary" id="btn-new-project">+ Project baru</button>
      </div>
      <div class="panel-body">
        <div class="project-views">
          ${views.map(([id,label])=>`<button class="mini-btn ${filters.view===id?'active':''}" data-view="${id}">${label}</button>`).join('')}
        </div>
        <div class="filters project-filters">
          <input id="f-search" type="search" value="${escAttr(filters.search)}" placeholder="Cari project / requestor / lead">
          <select id="f-priority">
            <option value="all">Semua prioritas</option>
            <option value="Urgent">Urgent</option><option value="High">High</option><option value="Medium">Medium</option>
          </select>
          <select id="f-status">
            <option value="all">Semua status</option>
            <option value="ongoing">Ongoing</option><option value="no_update">No Update</option>
            <option value="win">Win</option><option value="lose">Lose</option>
          </select>
          <select id="f-waiting-for">
            <option value="all">Semua waiting party</option>
            <option value="presales">Presales</option><option value="sales">Sales</option>
            <option value="customer">Customer</option><option value="internal_presourcing">Internal Presourcing</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div class="note">Idle warning: 8–14 hari tanpa aktivitas; critical: lebih dari 14 hari. Project lama tanpa timestamp aktivitas akan menampilkan “—” sampai ada update baru.</div>
        <div class="table-wrap">
          <table class="project-table">
            <thead><tr>
              <th>Project</th><th>Requestor</th><th>Lead</th><th>Priority</th><th>Status</th>
              <th>Waiting Context</th><th class="num">Waiting / Idle</th><th>Last Follow-up</th><th>Next Follow-up</th>
              <th class="num">SPH Awal</th><th class="num">SPH Final</th><th class="num">Efficiency</th><th class="num">Duration</th>
            </tr></thead>
            <tbody>
            ${filtered.map(p=>{
              const s=projectSph(p), eff=efficiencyPct(s.awal,s.final);
              const waiting=p.waiting||{};
              const age=p.status==='no_update' ? waitingAgeDays(p) : stagnationDays(p);
              const agingText=p.status==='no_update' ? (age==null?'—':age+'d waiting') : (age==null?'—':age+'d idle');
              const level=p.status==='no_update' ? (age!=null&&age>14?'critical':age!=null&&age>7?'warning':'normal') : stagnationLevel(p);
              const context=p.status==='no_update' ? `${waitingForLabel(waiting.waitingFor)} · ${stageLabel(waiting.stage)}` : '—';
              const last=formatLocalDate(waiting.lastFollowUpAt);
              const next=waiting.nextFollowUpAt || '—';
              return `<tr class="proj-row" data-open="${escAttr(p.id)}">
                <td><strong>${escHtml(p.name)}</strong><div class="note">${escHtml(p.leadId||'No lead')}</div></td>
                <td>${escHtml(p.requestorName||'—')}<div class="note">${escHtml(p.requestorDept||'')}</div></td>
                <td>${escHtml(p.leadId||'—')}</td>
                <td>${tagPriority(p.priority)}</td>
                <td>${tagStatus(p.status)}</td>
                <td>${escHtml(context)}${isFollowupOverdue(p)?'<div class="note overdue-text">Follow-up overdue</div>':''}</td>
                <td class="num"><span class="age-pill age-${level}">${agingText}</span></td>
                <td>${escHtml(last)}</td><td>${escHtml(next)}</td>
                <td class="num mono">${fmtIdr(s.awal)}</td>
                <td class="num mono">${fmtIdr(s.final)}</td>
                <td class="num mono">${fmtPct(eff)}</td>
                <td class="num mono">${durationDays(p)}h</td>
              </tr>
              ${openProjectId===p.id ? `<tr><td colspan="13">${renderProjectDetail(p)}</td></tr>` : ''}`;
            }).join('')}
            </tbody>
          </table>
        </div>
        ${filtered.length===0?'<div class="empty">Tidak ada project yang cocok dengan filter ini.</div>':''}
      </div>
    </div>
  `;
}

function activityTypeLabel(type){
  return ({
    project_created:'Project created',
    project_updated:'Project details updated',
    project_deleted:'Project deleted',
    status_changed:'Status changed',
    no_update_started:'No Update started',
    waiting_context_changed:'Waiting context changed',
    follow_up_recorded:'Follow-up recorded',
    response_received:'Response received'
  })[type] || String(type||'Activity').replaceAll('_',' ');
}
function statusLabel(status){
  return ({ongoing:'Ongoing',no_update:'No Update',win:'Win',lose:'Lose'})[status] || status || '—';
}
function renderActivityHistory(projectId){
  const rows=activities.filter(a=>a.project_id===projectId)
    .sort((a,b)=>new Date(a.created_at)-new Date(b.created_at)).reverse().slice(0,30);
  if(!rows.length) return '<div class="empty">Belum ada activity history untuk project ini.</div>';
  return `<div class="activity-history">${rows.map(a=>{
    const payload=a.payload||{};
    let detail=payload.note || payload.reason || '';
    if(a.activity_type==='status_changed'){
      detail=`${statusLabel(payload.from)} → ${statusLabel(payload.to)}`;
    } else if(a.activity_type==='no_update_started'){
      detail=[waitingForLabel(payload.waiting_for),stageLabel(payload.stage),payload.reason].filter(Boolean).join(' · ');
    } else if(a.activity_type==='waiting_context_changed'){
      detail=`${waitingForLabel(payload.previous_waiting_for)} → ${waitingForLabel(payload.waiting_for)} · ${stageLabel(payload.stage)}`;
    } else if(a.activity_type==='response_received' && payload.previous_waiting){
      detail=`Response received from ${waitingForLabel(payload.previous_waiting.waitingFor)}`;
    } else if(a.activity_type==='follow_up_recorded'){
      detail=payload.note || (payload.next_follow_up_at ? `Next follow-up: ${payload.next_follow_up_at}` : 'Follow-up logged');
    }
    return `<div class="activity-row"><div class="activity-date mono">${escHtml(formatLocalDateTime(a.created_at))}</div><div><strong>${escHtml(activityTypeLabel(a.activity_type))}</strong>${detail?`<div class="note">${escHtml(detail)}</div>`:''}</div></div>`;
  }).join('')}</div>`;
}

function renderProjectDetail(p){
  const uniq = uniquePicsInProject(p);
  const waiting=p.waiting||{};
  return `
    <div class="detail-block">
      <div class="detail-toolbar">
        <div class="detail-meta">Lead Presource: <strong>${escHtml(p.leadId||'—')}</strong> · PIC terlibat: ${escHtml(uniq.join(', ')||'—')}</div>
        <div class="detail-actions">
          <button class="mini-btn" data-quick-update="${escAttr(p.id)}">Quick Update</button>
          <button class="mini-btn" data-record-followup="${escAttr(p.id)}">Record Follow-up</button>
          <button class="mini-btn" data-toggle-history="${escAttr(p.id)}">${historyOpenProjectId===p.id?'Hide History':'Activity History'}</button>
          <button class="mini-btn" data-edit-project="${escAttr(p.id)}">Edit Details</button>
          <button class="mini-btn danger" data-delete-project="${escAttr(p.id)}">Hapus</button>
        </div>
      </div>
      <div class="quick-context">
        <span>Status: ${tagStatus(p.status)}</span>
        ${p.status==='no_update' ? `<span>Waiting for: <strong>${escHtml(waitingForLabel(waiting.waitingFor))}</strong></span><span>Stage: <strong>${escHtml(stageLabel(waiting.stage))}</strong></span><span>Since: <strong>${escHtml(formatLocalDateTime(waiting.since))}</strong></span><span>Last follow-up: <strong>${escHtml(waiting.lastFollowUpAt||'—')}</strong></span>` : ''}
        <span>Last activity: <strong>${escHtml(formatLocalDateTime(p.lastActivityAt||p.updatedAt))}</strong></span>
      </div>
      ${historyOpenProjectId===p.id ? `<div class="history-panel"><h3>Activity History</h3>${renderActivityHistory(p.id)}</div>` : ''}
      ${(p.sows||[]).length ? (p.sows||[]).map(sow=>`
        <div class="sow-title">SoW: ${escHtml(sow.name||'—')}</div>
        ${(sow.boqs||[]).map(boq=>`
          <div class="boq-title">BoQ: ${escHtml(boq.name||'—')}</div>
          <div class="item-row hd"><div>Produk</div><div>Qty</div><div>Vendor</div><div>SPH Awal</div><div>SPH Final</div></div>
          ${(boq.items||[]).map(it=>{
            const eff=p.sphMode==='item'?efficiencyPct(it.sphAwal,it.sphFinal):null;
            return `<div class="item-row">
              <div><strong>${escHtml(it.product||'—')}</strong>${it.notes?`<div class="note">${escHtml(it.notes)}</div>`:''}<div>${(it.picIds||[]).map(x=>`<span class="pic-chip">${escHtml(x)}</span>`).join('')}</div></div>
              <div>${escHtml(it.qty==null?'—':String(it.qty))}</div>
              <div>${escHtml(it.vendor||'—')}</div>
              <div class="num mono">${p.sphMode==='item'?fmtIdr(it.sphAwal):'—'}</div>
              <div class="num mono">${p.sphMode==='item'?fmtIdr(it.sphFinal):'—'}<div class="note">${p.sphMode==='item'?fmtPct(eff):''}</div></div>
            </div>`;
          }).join('')}
        `).join('')}
      `).join('') : '<div class="empty">Detail SoW / BoQ / Item belum diisi. Detail teknis dapat ditambahkan saat informasi tersedia.</div>'}
      ${p.sphMode==='project' ? `<div class="note">SPH dicatat di level total project (tidak dipecah per item).</div>` : ''}
    </div>
  `;
}

function renderTeam(){
  const stats = computePicStats();
  const rows = team.map(m=>{
    const s = stats[m];
    const winRate = s.participationShare>0 ? (s.winShare/s.participationShare*100) : null;
    const avgEff = s.effWeight>0 ? (s.effSum/s.effWeight) : null;
    return {name:m, ...s, winRate, avgEff};
  }).sort((a,b)=>b.supportLoad-a.supportLoad);
  const maxLoad = Math.max(1, ...rows.map(r=>r.supportLoad));
  return `
    <div class="panel">
      <div class="panel-hd">
        <h2>Beban &amp; performa tim (fractional split)</h2>
        <button class="btn-ghost" id="btn-manage-team">Kelola anggota tim</button>
      </div>
      <div class="panel-body">
        <table>
          <thead><tr>
            <th>Anggota</th><th class="num">Lead Count</th><th class="num">Support Load</th><th class="num">Win Rate</th><th class="num">Avg Efficiency</th>
          </tr></thead>
          <tbody>
          ${rows.map(r=>`<tr>
            <td>${r.name}</td>
            <td class="num mono">${r.leadCount}</td>
            <td class="num mono">${r.supportLoad.toFixed(2)}</td>
            <td class="num mono">${fmtPct(r.winRate)}</td>
            <td class="num mono">${fmtPct(r.avgEff)}</td>
          </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
    <div class="panel">
      <div class="panel-hd"><h2>Support Load per anggota</h2></div>
      <div class="panel-body">
        ${rows.map(r=>`<div class="lb-row">
          <div class="lb-name">${r.name}</div>
          <div class="lb-bar-track"><div class="lb-bar-fill" style="width:${(r.supportLoad/maxLoad*100).toFixed(0)}%"></div></div>
          <div class="lb-val">${r.supportLoad.toFixed(2)}</div>
        </div>`).join('')}
      </div>
      <div class="panel-body" style="padding-top:0;">
        <div class="note">Support Load = jumlah kredit fractional dari item yang ditangani (1 ÷ jumlah PIC per item). Lead Count dihitung terpisah, tidak fractional.</div>
      </div>
    </div>
  `;
}

// ---------- events & wire ----------
function wireEvents(){
  document.querySelectorAll('[data-tab]').forEach(el=> el.onclick = ()=>{ activeTab=el.dataset.tab; openProjectId=null; render(); });
  const fp=document.getElementById('f-priority'); if(fp){fp.value=filters.priority;fp.onchange=()=>{filters.priority=fp.value;render();};}
  const fs=document.getElementById('f-status'); if(fs){fs.value=filters.status;fs.onchange=()=>{filters.status=fs.value;render();};}
  const fw=document.getElementById('f-waiting-for'); if(fw){fw.value=filters.waitingFor;fw.onchange=()=>{filters.waitingFor=fw.value;render();};}
  const fq=document.getElementById('f-search'); if(fq){fq.oninput=()=>{filters.search=fq.value;const pos=fq.selectionStart;render();const next=document.getElementById('f-search');if(next){next.focus();next.setSelectionRange(pos,pos);}};}
  document.querySelectorAll('[data-view]').forEach(el=>el.onclick=()=>{filters.view=el.dataset.view;render();});
  document.querySelectorAll('[data-open]').forEach(el=>el.onclick=()=>{const id=el.dataset.open;openProjectId=openProjectId===id?null:id;render();});
  const btnNew=document.getElementById('btn-new-project'); if(btnNew) btnNew.onclick=()=>openProjectModal(null);
  document.querySelectorAll('[data-edit-project]').forEach(el=>el.onclick=e=>{e.stopPropagation();openProjectModal(el.dataset.editProject);});
  document.querySelectorAll('[data-quick-update]').forEach(el=>el.onclick=e=>{e.stopPropagation();openQuickUpdate(el.dataset.quickUpdate);});
  document.querySelectorAll('[data-record-followup]').forEach(el=>el.onclick=e=>{e.stopPropagation();openFollowupModal(el.dataset.recordFollowup);});
  document.querySelectorAll('[data-toggle-history]').forEach(el=>el.onclick=e=>{e.stopPropagation();historyOpenProjectId=historyOpenProjectId===el.dataset.toggleHistory?null:el.dataset.toggleHistory;render();});
  document.querySelectorAll('[data-delete-project]').forEach(el=>el.onclick=async e=>{
    e.stopPropagation();
    if(confirm('Hapus project ini?')){
      const deleted=projects.find(p=>p.id===el.dataset.deleteProject);
      projects=projects.filter(p=>p.id!==el.dataset.deleteProject);
      if(deleted) await recordActivity(deleted.id,'project_deleted',{name:deleted.name});
      await saveAll();
    }
  });
  const btnTeam=document.getElementById('btn-manage-team'); if(btnTeam) btnTeam.onclick=()=>openTeamModal();
}

// ---------- modal functions ----------
function blankProject(){
  const now=nowIso();
  return {
    id:uid('proj'), name:'', requestorName:'', requestorDept:'',
    priority:'Medium', status:'ongoing', leadId:team[0]||'',
    sphMode:'item', projectSphAwal:null, projectSphFinal:null,
    createdAt:todayStr(), updatedAt:now, lastActivityAt:now, closedAt:null,
    waiting:null, sows:[]
  };
}
function openQuickUpdate(id){
  const p=projects.find(x=>x.id===id);
  if(!p) return;
  modal={type:'quick_update',data:JSON.parse(JSON.stringify(p))};
  render();
}
function openFollowupModal(id){
  const p=projects.find(x=>x.id===id);
  if(!p) return;
  modal={type:'followup',data:JSON.parse(JSON.stringify(p))};
  render();
}

function openProjectModal(id){
  modalScroll = 0; // Reset scroll
  const existing = id ? JSON.parse(JSON.stringify(projects.find(p=>p.id===id))) : blankProject();
  modal = { type:'project', data: existing, isNew: !id };
  render();
}
function openTeamModal(){ 
  modalScroll = 0; // Reset scroll
  modal = { type:'team', data:{ names: team.join(', ') } }; render(); 
}

function renderModal(){
  let root = document.getElementById('modal-root');
  if(!root){ root = document.createElement('div'); root.id='modal-root'; document.body.appendChild(root); }
  if(modal.type==='project') root.innerHTML = projectModalHtml(modal.data, modal.isNew);
  if(modal.type==='quick_update') root.innerHTML = quickUpdateModalHtml(modal.data);
  if(modal.type==='followup') root.innerHTML = followupModalHtml(modal.data);
  if(modal.type==='team') root.innerHTML = teamModalHtml(modal.data);
  wireModalEvents();
  // Kembalikan posisi scroll agar tidak mantul ke atas
  const m = document.querySelector('.modal');
  if(m) m.scrollTop = modalScroll;
}

function projectModalHtml(d, isNew){
  const currentStatus=tagStatus(d.status);
  return `
  <div class="overlay" id="ov">
    <div class="modal">
      <div class="modal-hd">
        <h3>${isNew?'Project baru':'Edit project details'}</h3>
        <button class="mini-btn" id="m-close" type="button">Tutup</button>
      </div>
      <div class="modal-body">
        <div class="note">Input awal hanya data inti. Detail SoW, BoQ, Item, dan SPH dapat dilengkapi kemudian.</div>
        <div class="field"><label>Nama project *</label><input id="m-name" value="${escAttr(d.name)}" placeholder="Nama project"></div>
        <div class="grid2">
          <div class="field"><label>Nama pemohon (SA) *</label><input id="m-req-name" value="${escAttr(d.requestorName)}" placeholder="Nama requestor"></div>
          <div class="field"><label>Departemen pemohon</label><input id="m-req-dept" value="${escAttr(d.requestorDept)}" placeholder="Departemen"></div>
        </div>
        <div class="grid2">
          <div class="field"><label>Prioritas *</label>
            <select id="m-priority">${['Medium','High','Urgent'].map(x=>`<option value="${x}" ${d.priority===x?'selected':''}>${x}</option>`).join('')}</select>
          </div>
          <div class="field"><label>Lead Presource *</label>
            <select id="m-lead"><option value="">Pilih Lead</option>${team.map(t=>`<option value="${escAttr(t)}" ${d.leadId===t?'selected':''}>${escHtml(t)}</option>`).join('')}</select>
          </div>
        </div>
        <div class="field"><label>Tanggal request masuk</label><input type="date" id="m-created" value="${d.createdAt||todayStr()}"></div>
        <div class="note">Status saat ini: ${currentStatus}. Perubahan status dilakukan melalui Quick Update agar waiting context dan riwayat tetap tercatat.</div>
        <details class="advanced-details">
          <summary>Detail teknis (opsional) — SoW, BoQ, Item, SPH</summary>
          <div class="advanced-body">
            <div class="field"><label>Mode pencatatan SPH</label>
              <select id="m-sphmode">
                <option value="item" ${d.sphMode==='item'?'selected':''}>Per item/produk (di dalam BoQ)</option>
                <option value="project" ${d.sphMode==='project'?'selected':''}>Total project saja</option>
              </select>
            </div>
            <div id="m-project-sph" style="${d.sphMode==='project'?'':'display:none'}">
              <div class="grid2">
                <div class="field"><label>SPH Awal (total)</label><input type="number" id="m-proj-awal" value="${d.projectSphAwal??''}"></div>
                <div class="field"><label>SPH Final (total)</label><input type="number" id="m-proj-final" value="${d.projectSphFinal??''}"></div>
              </div>
            </div>
            <div id="sows-container">${(d.sows||[]).map((sow,si)=>sowBlockHtml(sow,si)).join('')}</div>
            <button class="mini-btn" id="m-add-sow" type="button">+ Tambah SoW</button>
          </div>
        </details>
      </div>
      <div class="modal-ft">
        <button class="btn-ghost" id="m-cancel" type="button">Batal</button>
        <button class="btn-primary" id="m-save" type="button">Simpan Project</button>
      </div>
    </div>
  </div>`;
}
function quickUpdateModalHtml(p){
  const w=p.waiting||{};
  const isWaiting=p.status==='no_update';
  return `<div class="overlay" id="ov"><div class="modal compact-modal">
    <div class="modal-hd"><h3>Quick Update — ${escHtml(p.name)}</h3><button class="mini-btn" id="m-close" type="button">Tutup</button></div>
    <div class="modal-body">
      <div class="field"><label>Status project</label><select id="qu-status">
        <option value="ongoing" ${p.status==='ongoing'?'selected':''}>Ongoing</option>
        <option value="no_update" ${isWaiting?'selected':''}>No Update</option>
        <option value="win" ${p.status==='win'?'selected':''}>Win</option>
        <option value="lose" ${p.status==='lose'?'selected':''}>Lose</option>
      </select></div>
      <div id="qu-waiting-section" style="${isWaiting?'':'display:none'}">
        <div class="grid2">
          <div class="field"><label>Waiting Stage *</label><select id="qu-stage">
            <option value="">Pilih stage</option>
            <option value="before_rfi" ${w.stage==='before_rfi'?'selected':''}>Before RFI</option>
            <option value="after_rfi" ${w.stage==='after_rfi'?'selected':''}>After RFI</option>
            <option value="non_rfi" ${w.stage==='non_rfi'?'selected':''}>Non-RFI / Other</option>
          </select></div>
          <div class="field"><label>Waiting For *</label><select id="qu-waiting-for">
            <option value="">Pilih pihak</option>
            <option value="presales" ${w.waitingFor==='presales'?'selected':''}>Presales</option>
            <option value="sales" ${w.waitingFor==='sales'?'selected':''}>Sales</option>
            <option value="customer" ${w.waitingFor==='customer'?'selected':''}>Customer</option>
            <option value="internal_presourcing" ${w.waitingFor==='internal_presourcing'?'selected':''}>Internal Presourcing</option>
            <option value="other" ${w.waitingFor==='other'?'selected':''}>Other</option>
          </select></div>
        </div>
        <div class="field"><label>Alasan / konteks menunggu (opsional)</label><textarea id="qu-note" rows="2">${escHtml(w.note||'')}</textarea></div>
        <div class="field"><label>Next Follow-up (opsional)</label><input type="date" id="qu-next-followup" value="${w.nextFollowUpAt||''}"></div>
        <div class="note">Waiting Since diisi otomatis saat proyek pertama kali masuk No Update. Follow-up tidak mengubah status secara otomatis.</div>
      </div>
    </div>
    <div class="modal-ft"><button class="btn-ghost" id="m-cancel" type="button">Batal</button><button class="btn-primary" id="qu-save" type="button">Simpan Update</button></div>
  </div></div>`;
}
function followupModalHtml(p){
  const w=p.waiting||{};
  return `<div class="overlay" id="ov"><div class="modal compact-modal">
    <div class="modal-hd"><h3>Record Follow-up — ${escHtml(p.name)}</h3><button class="mini-btn" id="m-close" type="button">Tutup</button></div>
    <div class="modal-body">
      <div class="note">Status saat ini: ${tagStatus(p.status)}. Mencatat follow-up tidak otomatis mengubah status proyek.</div>
      <div class="field"><label>Catatan follow-up (opsional)</label><textarea id="fu-note" rows="3" placeholder="Contoh: Mengirim reminder ke Presales terkait quotation setelah RFI."></textarea></div>
      <div class="field"><label>Next Follow-up (opsional)</label><input type="date" id="fu-next" value="${w.nextFollowUpAt||''}"></div>
    </div>
    <div class="modal-ft"><button class="btn-ghost" id="m-cancel" type="button">Batal</button><button class="btn-primary" id="fu-save" type="button">Simpan Follow-up</button></div>
  </div></div>`;
}

function sowBlockHtml(sow, si){
  return `<div class="sow-block" data-sow-idx="${si}">
    <div class="field"><label>Nama SoW</label><input class="sow-name" data-si="${si}" value="${escAttr(sow.name)}" placeholder="SoW Security & Monitoring"></div>
    ${sow.boqs.map((boq,bi)=>boqBlockHtml(boq,si,bi)).join('')}
    <button class="mini-btn" data-add-boq="${si}" type="button">+ Tambah BoQ</button>
    <button class="mini-btn danger" data-del-sow="${si}" type="button" style="float:right;">Hapus SoW</button>
  </div>`;
}
function boqBlockHtml(boq, si, bi){
  return `<div class="boq-block" data-boq-idx="${bi}">
    <div class="field"><label>Nama BoQ</label><input class="boq-name" data-si="${si}" data-bi="${bi}" value="${escAttr(boq.name)}" placeholder="BoQ Utama"></div>
    ${boq.items.map((it,ii)=>itemBlockHtml(it,si,bi,ii)).join('')}
    <button class="mini-btn" data-add-item="${si}:${bi}" type="button">+ Tambah item/produk</button>
    <button class="mini-btn danger" data-del-boq="${si}:${bi}" type="button" style="float:right;">Hapus BoQ</button>
  </div>`;
}
function itemBlockHtml(it, si, bi, ii){
  return `<div class="item-block" data-item-idx="${ii}">
    <div style="display:grid; grid-template-columns: 2fr 0.5fr 1.5fr; gap:12px; margin-bottom:12px;">
      <div class="field" style="margin:0;"><label>Produk</label><input class="it-product" data-path="${si}:${bi}:${ii}" value="${escAttr(it.product)}" placeholder="CCTV"></div>
      <div class="field" style="margin:0;"><label>Qty</label><input type="number" class="it-qty" data-path="${si}:${bi}:${ii}" value="${it.qty??1}"></div>
      <div class="field" style="margin:0;"><label>Vendor</label><input class="it-vendor" data-path="${si}:${bi}:${ii}" value="${escAttr(it.vendor)}" placeholder="Nama Vendor"></div>
    </div>
    <div class="grid3">
      <div class="field"><label>SPH Awal item</label><input type="number" class="it-awal" data-path="${si}:${bi}:${ii}" value="${it.sphAwal??''}"></div>
      <div class="field"><label>SPH Final item</label><input type="number" class="it-final" data-path="${si}:${bi}:${ii}" value="${it.sphFinal??''}"></div>
      <div class="field"><label>PIC untuk item ini</label>
        <div class="pic-select">${team.map(t=>`<div class="pic-opt ${it.picIds.includes(t)?'on':''}" data-pic="${si}:${bi}:${ii}:${t}">${t}</div>`).join('')}</div>
      </div>
    </div>
    <div class="field"><label>Notes (Opsional)</label><input class="it-notes" data-path="${si}:${bi}:${ii}" value="${escAttr(it.notes)}" placeholder="Catatan tambahan..."></div>
    <button class="mini-btn danger" data-del-item="${si}:${bi}:${ii}" type="button">Hapus item</button>
  </div>`;
}
function escHtml(value){
  return String(value==null?'':value).replace(/[&<>"']/g, char => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[char]);
}
function escAttr(value){ return escHtml(value); }

function teamModalHtml(d){
  return `<div class="overlay" id="ov">
    <div class="modal" style="max-width:480px;">
      <div class="modal-hd">
        <h3>Kelola anggota tim presourcing</h3>
        <button class="mini-btn" id="m-close" type="button">Tutup</button>
      </div>
      <div class="modal-body">
        <div class="field"><label>Nama anggota, pisahkan dengan koma</label>
          <textarea id="m-team-names" rows="4">${escAttr(d.names)}</textarea>
        </div>
        <div class="note">Mengubah daftar ini tidak menghapus data project yang sudah ada.</div>
      </div>
      <div class="modal-ft">
        <button class="btn-ghost" id="m-cancel" type="button">Batal</button>
        <button class="btn-primary" id="m-save-team" type="button">Simpan</button>
      </div>
    </div>
  </div>`;
}

// ---------- FUNGSI SIMPAN SEMENTARA ----------
function syncModalData() {
  if(!modal || modal.type!=='project') return;
  const m=document.querySelector('.modal');
  if(m) modalScroll=m.scrollTop;
  const d=modal.data;
  d.name=val('m-name'); d.requestorName=val('m-req-name'); d.requestorDept=val('m-req-dept');
  d.priority=val('m-priority'); d.leadId=val('m-lead');
  d.createdAt=val('m-created')||todayStr();
  d.sphMode=val('m-sphmode')||d.sphMode||'item';
  d.sows=d.sows||[];
  if(d.sphMode==='project'){
    const awal=document.getElementById('m-proj-awal');
    const final=document.getElementById('m-proj-final');
    d.projectSphAwal=awal?numOrNull(awal.value):d.projectSphAwal;
    d.projectSphFinal=final?numOrNull(final.value):d.projectSphFinal;
  }
  document.querySelectorAll('.sow-name').forEach(el=>{if(d.sows[+el.dataset.si]) d.sows[+el.dataset.si].name=el.value;});
  document.querySelectorAll('.boq-name').forEach(el=>{const s=d.sows[+el.dataset.si];if(s&&s.boqs[+el.dataset.bi])s.boqs[+el.dataset.bi].name=el.value;});
  document.querySelectorAll('.it-qty,.it-vendor,.it-notes,.it-product,.it-awal,.it-final').forEach(el=>{
    const [si,bi,ii]=el.dataset.path.split(':').map(Number);
    const item=d.sows[si]&&d.sows[si].boqs[bi]&&d.sows[si].boqs[bi].items[ii];
    if(!item) return;
    if(el.classList.contains('it-qty')) item.qty=numOrNull(el.value);
    if(el.classList.contains('it-vendor')) item.vendor=el.value;
    if(el.classList.contains('it-notes')) item.notes=el.value;
    if(el.classList.contains('it-product')) item.product=el.value;
    if(el.classList.contains('it-awal')) item.sphAwal=numOrNull(el.value);
    if(el.classList.contains('it-final')) item.sphFinal=numOrNull(el.value);
  });
}

// ---------- wire modal events with safety checks ----------
function wireModalEvents(){
  if(!modal) return;
  const close=()=>{
    modal=null;
    const root=document.getElementById('modal-root');
    if(root) root.innerHTML='';
    render();
  };
  const c1=document.getElementById('m-close'); if(c1) c1.onclick=close;
  const c2=document.getElementById('m-cancel'); if(c2) c2.onclick=close;
  const overlay=document.getElementById('ov');
  if(overlay) overlay.onclick=e=>{if(e.target===overlay)close();};

  if(modal.type==='quick_update'){
    const status=document.getElementById('qu-status');
    const waitingSection=document.getElementById('qu-waiting-section');
    if(status) status.onchange=()=>{if(waitingSection) waitingSection.style.display=status.value==='no_update'?'':'none';};
    const save=document.getElementById('qu-save');
    if(save) save.onclick=async()=>{
      const draft=modal.data;
      const current=projects.find(p=>p.id===draft.id);
      if(!current) return;
      const nextStatus=val('qu-status');
      if(nextStatus==='no_update' && (!val('qu-stage') || !val('qu-waiting-for'))){
        alert('Waiting Stage dan Waiting For wajib diisi untuk status No Update.');
        return;
      }
      const previousStatus=current.status;
      const previousWaiting=current.waiting?{...current.waiting}:null;
      const now=nowIso();
      if(nextStatus==='no_update'){
        current.waiting={
          ...(previousStatus==='no_update' && previousWaiting ? previousWaiting : {}),
          stage:val('qu-stage'),
          waitingFor:val('qu-waiting-for'),
          since:previousStatus==='no_update' && previousWaiting ? previousWaiting.since : now,
          lastFollowUpAt:previousStatus==='no_update' && previousWaiting ? previousWaiting.lastFollowUpAt : null,
          nextFollowUpAt:val('qu-next-followup')||null,
          note:val('qu-note').trim()
        };
      } else {
        current.waiting=null;
      }
      current.status=nextStatus;
      const waitingDetailsChanged=nextStatus==='no_update' && (
        !previousWaiting ||
        previousWaiting.stage!==current.waiting.stage ||
        previousWaiting.waitingFor!==current.waiting.waitingFor ||
        (previousWaiting.note||'')!==(current.waiting.note||'') ||
        (previousWaiting.nextFollowUpAt||null)!==(current.waiting.nextFollowUpAt||null)
      );
      const statusChanged=previousStatus!==nextStatus;
      if(!statusChanged && !waitingDetailsChanged){
        modal=null;
        const unchangedRoot=document.getElementById('modal-root');
        if(unchangedRoot) unchangedRoot.innerHTML='';
        render();
        return;
      }
      if(nextStatus==='win'||nextStatus==='lose'){
        current.closedAt=statusChanged ? todayStr() : (current.closedAt||todayStr());
      } else {
        current.closedAt=null;
      }
      current.updatedAt=now;
      current.lastActivityAt=now;

      if(statusChanged){
        await recordActivity(current.id,'status_changed',{from:previousStatus,to:nextStatus});
      }
      if(previousStatus!=='no_update' && nextStatus==='no_update'){
        await recordActivity(current.id,'no_update_started',{
          stage:current.waiting.stage,waiting_for:current.waiting.waitingFor,
          since:current.waiting.since,reason:current.waiting.note
        });
      } else if(previousStatus==='no_update' && nextStatus==='ongoing'){
        await recordActivity(current.id,'response_received',{previous_waiting:previousWaiting});
      } else if(nextStatus==='no_update' && waitingDetailsChanged){
        await recordActivity(current.id,'waiting_context_changed',{
          previous_stage:previousWaiting?previousWaiting.stage:null,
          previous_waiting_for:previousWaiting?previousWaiting.waitingFor:null,
          stage:current.waiting.stage,waiting_for:current.waiting.waitingFor,
          note:current.waiting.note,next_follow_up_at:current.waiting.nextFollowUpAt
        });
      }
      modal=null;
      const root=document.getElementById('modal-root'); if(root) root.innerHTML='';
      await saveAll();
      render();
    };
    return;
  }

  if(modal.type==='followup'){
    const save=document.getElementById('fu-save');
    if(save) save.onclick=async()=>{
      const project=projects.find(p=>p.id===modal.data.id);
      if(!project) return;
      const note=val('fu-note').trim();
      const next=val('fu-next')||null;
      const now=nowIso();
      if(project.status==='no_update' && project.waiting){
        project.waiting.lastFollowUpAt=now;
        project.waiting.nextFollowUpAt=next;
      }
      project.updatedAt=now;
      project.lastActivityAt=now;
      await recordActivity(project.id,'follow_up_recorded',{
        note,next_follow_up_at:next,
        waiting_for:project.waiting?project.waiting.waitingFor:null
      });
      modal=null;
      const root=document.getElementById('modal-root'); if(root) root.innerHTML='';
      await saveAll();
      render();
    };
    return;
  }

  if(modal.type==='team'){
    const saveTeamBtn=document.getElementById('m-save-team');
    if(saveTeamBtn) saveTeamBtn.onclick=()=>{
      const names=document.getElementById('m-team-names').value.split(',').map(s=>s.trim()).filter(Boolean);
      team=names.length?names:team;
      modal=null; render(); saveAll();
    };
    return;
  }

  if(modal.type!=='project') return;
  const sphmode=document.getElementById('m-sphmode');
  if(sphmode) sphmode.onchange=()=>{syncModalData();modal.data.sphMode=sphmode.value;render();};

  const addSowBtn=document.getElementById('m-add-sow');
  if(addSowBtn) addSowBtn.onclick=()=>{
    syncModalData();
    modal.data.sows.push({id:uid('sow'),name:'',boqs:[{id:uid('boq'),name:'',items:[{id:uid('item'),product:'',qty:1,vendor:'',notes:'',picIds:[],sphAwal:null,sphFinal:null}]}]});
    render();
  };
  document.querySelectorAll('[data-add-boq]').forEach(el=>el.onclick=()=>{
    syncModalData(); const si=+el.dataset.addBoq;
    modal.data.sows[si].boqs.push({id:uid('boq'),name:'',items:[{id:uid('item'),product:'',qty:1,vendor:'',notes:'',picIds:[],sphAwal:null,sphFinal:null}]});
    render();
  });
  document.querySelectorAll('[data-add-item]').forEach(el=>{
    const [si,bi]=el.dataset.addItem.split(':').map(Number);
    el.onclick=()=>{syncModalData();modal.data.sows[si].boqs[bi].items.push({id:uid('item'),product:'',qty:1,vendor:'',notes:'',picIds:[],sphAwal:null,sphFinal:null});render();};
  });
  document.querySelectorAll('[data-del-sow]').forEach(el=>{
    const si=+el.dataset.delSow; el.onclick=()=>{syncModalData();modal.data.sows.splice(si,1);render();};
  });
  document.querySelectorAll('[data-del-boq]').forEach(el=>{
    const [si,bi]=el.dataset.delBoq.split(':').map(Number);
    el.onclick=()=>{syncModalData();modal.data.sows[si].boqs.splice(bi,1);render();};
  });
  document.querySelectorAll('[data-del-item]').forEach(el=>{
    const [si,bi,ii]=el.dataset.delItem.split(':').map(Number);
    el.onclick=()=>{syncModalData();modal.data.sows[si].boqs[bi].items.splice(ii,1);render();};
  });
  document.querySelectorAll('[data-pic]').forEach(el=>{
    const [si,bi,ii,name]=el.dataset.pic.split(':');
    el.onclick=()=>{
      syncModalData();
      const arr=modal.data.sows[+si].boqs[+bi].items[+ii].picIds;
      const idx=arr.indexOf(name);
      if(idx>=0) arr.splice(idx,1); else arr.push(name);
      render();
    };
  });

  const saveBtn=document.getElementById('m-save');
  if(saveBtn) saveBtn.onclick=async()=>{
    syncModalData();
    const d=modal.data;
    d.name=(d.name||'').trim();
    d.requestorName=(d.requestorName||'').trim();
    if(!d.name || !d.requestorName || !d.leadId){
      alert('Nama project, Requestor, dan Lead Presource wajib diisi.');
      return;
    }
    d.updatedAt=nowIso();
    d.lastActivityAt=d.updatedAt;
    if(modal.isNew){
      d.status='ongoing'; d.closedAt=null; d.waiting=null;
      projects.push(normalizeProject(d));
    } else {
      const idx=projects.findIndex(p=>p.id===d.id);
      if(idx>=0) projects[idx]=normalizeProject(d);
    }
    const eventType=modal.isNew?'project_created':'project_updated';
    const projectId=d.id;
    modal=null;
    const root=document.getElementById('modal-root'); if(root) root.innerHTML='';
    await recordActivity(projectId,eventType,{name:d.name});
    await saveAll();
    render();
  };
}

function val(id){ const el=document.getElementById(id); return el?el.value:''; }
function numOrNull(v){ return (v===''||v==null) ? null : Number(v); }

// Jalankan load data awal saat pertama kali script dimuat
loadAll();