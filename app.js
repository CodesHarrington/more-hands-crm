(function(){
  "use strict";
  // ---------- Settings ----------
  const PIPES={
    Sales:{stages:["New","Contacted","Follow-up","Replied","Audit booked","Audit held","Quoted","Won","Not now","Lost"],
      prob:{"New":5,"Contacted":10,"Follow-up":10,"Replied":20,"Audit booked":40,"Audit held":60,"Quoted":75,"Won":100,"Not now":0,"Lost":0},won:"Won",closed:["Won","Not now","Lost"]},
    Partners:{stages:["Prospect","Contacted","Meeting","Active partner","Not interested"],
      prob:{"Prospect":10,"Contacted":20,"Meeting":50,"Active partner":100,"Not interested":0},won:"Active partner",closed:["Active partner","Not interested"]},
    Delivery:{stages:["Onboarding","Building","Live","Paused","Ended"],
      prob:{"Onboarding":100,"Building":100,"Live":100,"Paused":100,"Ended":100},won:"Live",closed:["Ended"]}
  };
  const LIFECYCLES=["Lead","Opportunity","Customer","Partner","Not now","Lost"];
  const SOURCES=["Lead Finder","Network","Referral","Website","Role questionnaire","Meta ad","LinkedIn","Event","Inbound","Other"];
  const OUTCOMES=["Connected","Left voicemail","No answer","Busy","Wrong number"];
  const TASK_TYPES=["Call","Email","To-do","Meeting"];
  const TABLES=["companies","contacts","deals","tasks","activities"];

  const $=id=>document.getElementById(id);
  const app=$("app");
  let sb=null,started=false,loaded=false,loadNote="Loading…";
  const DB={companies:[],contacts:[],deals:[],tasks:[],activities:[]};
  const UI={pipe:"Sales",owner:"All",dealView:"board",lifecycle:"All",taskTab:"Due",sort:{companies:["name",1],contacts:["name",1],deals:["close",1]},q:{companies:"",contacts:"",deals:""},tl:"All"};
  let me="Cody";try{me=localStorage.getItem("mh-me")||"Cody"}catch(e){}

  // ---------- Helpers ----------
  function el(tag,props,...kids){const n=document.createElement(tag);if(props)for(const k in props){const v=props[k];if(v==null||v===false)continue;if(k==="class")n.className=v;else if(k==="text")n.textContent=v;else if(k.startsWith("on"))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?"":v)}kids.flat().forEach(c=>{if(c==null||c===false)return;n.appendChild(typeof c==="string"?document.createTextNode(c):c)});return n}
  const TZ="Australia/Brisbane";
  const brisDate=d=>new Date(d.getTime()+10*3600e3).toISOString().slice(0,10); // Brisbane is UTC+10, no daylight saving
  const todayStr=()=>brisDate(new Date());
  const addDays=n=>brisDate(new Date(Date.now()+n*86400e3));
  const toIso=(date,time)=>date?new Date(date+"T"+(time||"09:00")+":00+10:00").toISOString():null;
  const dPart=iso=>iso?brisDate(new Date(iso)):"";
  const tPart=iso=>iso?new Date(new Date(iso).getTime()+10*3600e3).toISOString().slice(11,16):"";
  const fmtD=s=>{if(!s)return"";const p=String(s).slice(0,10).split("-").map(Number);if(p.length<3||!p[0])return s;return new Date(Date.UTC(p[0],p[1]-1,p[2])).toLocaleDateString("en-AU",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"})};
  const fmtDT=iso=>iso?new Date(iso).toLocaleString("en-AU",{weekday:"short",day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:TZ}):"";
  const fmtT=iso=>iso?new Date(iso).toLocaleTimeString("en-AU",{hour:"numeric",minute:"2-digit",timeZone:TZ}):"";
  const ago=iso=>{if(!iso)return"";const s=(Date.now()-new Date(iso).getTime())/1000;if(s<60)return"just now";if(s<3600)return Math.round(s/60)+" min ago";if(s<86400)return Math.round(s/3600)+" h ago";const d=Math.round(s/86400);return d===1?"yesterday":d+" days ago"};
  const daysSince=iso=>iso?Math.max(0,Math.floor((Date.now()-new Date(iso).getTime())/86400e3)):0;
  const money=n=>{n=Number(n)||0;return "$"+n.toLocaleString("en-AU",{maximumFractionDigits:0})};
  const safeUrl=u=>{u=(u||"").trim();if(!u)return"";if(!/^https?:\/\//i.test(u))u="https://"+u;return /^https:\/\//i.test(u)?u:""};
  const byId=(t,id)=>DB[t].find(r=>r.id===id);
  const cName=c=>c?([c.first_name,c.last_name].filter(Boolean).join(" ")||c.email||"(no name)"):"";
  const isOpenDeal=d=>!PIPES[d.pipeline]||!PIPES[d.pipeline].closed.includes(d.stage);
  const prob=d=>(PIPES[d.pipeline]&&PIPES[d.pipeline].prob[d.stage])||0;
  const taskState=t=>{if(t.done)return"done";if(!t.due_at)return"none";const d=dPart(t.due_at),td=todayStr();return d<td?"late":d===td?"due":"later"};
  const ownerOk=r=>UI.owner==="All"||r.owner===UI.owner;
  function toast(msg){const t=$("toast");t.textContent=msg;t.hidden=false;clearTimeout(toast._t);toast._t=setTimeout(()=>t.hidden=true,2600)}
  function copyBtn(text){return el("button",{type:"button",class:"copy",text:"Copy",onclick:e=>{e.stopPropagation();e.preventDefault();try{navigator.clipboard.writeText(text).then(()=>toast("Copied"),()=>toast(text))}catch(x){toast(text)}}})}
  function link(href,text){return el("a",{href,text})}
  function lc(v){return el("span",{class:"lc "+String(v||"").split(" ")[0],text:v||""})}
  function csv(rows,cols,name){
    const esc=v=>{v=v==null?"":String(v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
    const out=[cols.map(c=>esc(c[0])).join(",")].concat(rows.map(r=>cols.map(c=>esc(c[1](r))).join(","))).join("\n");
    const a=el("a",{href:URL.createObjectURL(new Blob([out],{type:"text/csv"})),download:name+"-"+todayStr()+".csv"});document.body.appendChild(a);a.click();a.remove();
  }
  function opts(list,sel){return list.map(o=>{const [v,t]=Array.isArray(o)?o:[o,o];return el("option",{value:v,text:t,selected:String(v)===String(sel)})})}

  // ---------- Data ----------
  async function loadTable(t){
    let q=sb.from(t).select("*");
    q=t==="activities"?q.order("occurred_at",{ascending:false}).limit(3000):q.order("created_at",{ascending:true}).limit(5000);
    const {data,error}=await q;
    if(error)throw error;DB[t]=data||[];
  }
  async function loadAll(){
    try{await Promise.all(TABLES.map(loadTable));loaded=true}catch(e){loadNote="Couldn't load the CRM: "+(e.message||e)}
    render();
  }
  const pendingReload=new Set();let reloadTimer=null;
  function listen(){
    const ch=sb.channel("crm-live");
    TABLES.forEach(t=>ch.on("postgres_changes",{event:"*",schema:"public",table:t},()=>{pendingReload.add(t);clearTimeout(reloadTimer);reloadTimer=setTimeout(flushReload,400)}));
    ch.subscribe();
  }
  async function flushReload(){
    const ts=[...pendingReload];pendingReload.clear();
    try{await Promise.all(ts.map(loadTable))}catch(e){}
    softRender();
  }
  function typing(){const a=document.activeElement;return a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&a.id!=="globalSearch"&&!a.closest(".searchwrap")}
  let renderPending=false;
  function softRender(){if(typing()||!$("modal").hidden){renderPending=true;return}render()}
  document.addEventListener("focusout",()=>{if(renderPending)setTimeout(()=>{if(!typing()&&$("modal").hidden){renderPending=false;render()}},60)});
  async function ins(t,row){row.created_by=row.created_by||me;const {data,error}=await sb.from(t).insert(row).select().single();if(error){toast("Couldn't save: "+error.message);throw error}await loadTable(t);return data}
  async function upd(t,id,patch){const {error}=await sb.from(t).update(patch).eq("id",id);if(error){toast("Couldn't save: "+error.message);return false}await loadTable(t);return true}
  async function del(t,id){const {error}=await sb.from(t).delete().eq("id",id);if(error){toast("Couldn't delete: "+error.message);return false}await loadTable(t);return true}
  async function logAct(a){
    const row=Object.assign({type:"Note",outcome:"",body:"",by_name:me,occurred_at:new Date().toISOString()},a);
    const {error}=await sb.from("activities").insert(row);if(error){toast("Couldn't log it: "+error.message);return false}
    if(row.company_id&&row.type!=="System")await sb.from("companies").update({last_touch:todayStr()}).eq("id",row.company_id);
    await Promise.all([loadTable("activities"),loadTable("companies")]);return true;
  }
  async function moveDeal(d,stage,pipe){
    pipe=pipe||d.pipeline;if(d.stage===stage&&d.pipeline===pipe)return;
    const fromStage=d.stage,fromPipe=d.pipeline,dealName=d.name;
    const ok=await upd("deals",d.id,{stage,pipeline:pipe});if(!ok)return;
    await logAct({company_id:d.company_id,deal_id:d.id,type:"Stage",body:dealName+": "+(pipe!==fromPipe?fromPipe+" "+fromStage+" → "+pipe+" "+stage:fromStage+" → "+stage)});
    const co=byId("companies",d.company_id);
    if(co){const lcNew=pipe==="Delivery"||stage==="Won"?"Customer":pipe==="Partners"&&stage==="Active partner"?"Partner":stage==="Lost"?(co.lifecycle==="Customer"?co.lifecycle:"Lost"):co.lifecycle==="Lead"&&PIPES[pipe].prob[stage]>=40?"Opportunity":co.lifecycle;
      if(lcNew!==co.lifecycle)await upd("companies",co.id,{lifecycle:lcNew})}
    toast(d.name+": "+stage);render();
  }
  async function completeTask(t){
    const wasDone=!!t.done;
    const ok=await upd("tasks",t.id,{done:!wasDone,done_at:wasDone?null:new Date().toISOString()});
    if(ok&&!wasDone){await logAct({company_id:t.company_id,contact_id:t.contact_id,deal_id:t.deal_id,type:"Task",body:"Completed: "+t.title});toast("Task done")}
    render();
  }

  // ---------- Routing ----------
  addEventListener("hashchange",()=>{closeMenus();render();scrollTo(0,0)});
  const go=h=>{location.hash=h};
  function render(){
    if(!sb||!started)return;
    const h=(location.hash||"").replace(/^#/,"")||"home";
    document.querySelectorAll("nav a").forEach(a=>a.setAttribute("aria-current",(h.split("-")[0]||"home")===a.dataset.view?"page":"false"));
    paintBadge();
    app.replaceChildren();
    if(!loaded){app.appendChild(el("p",{class:"note",text:loadNote}));return}
    if(h.startsWith("co-"))return renderCompany(h.slice(3));
    if(h.startsWith("ct-"))return renderContact(h.slice(3));
    if(h.startsWith("dl-"))return renderDeal(h.slice(3));
    ({deals:renderDeals,companies:renderCompanies,contacts:renderContacts,tasks:renderTasks}[h]||renderHome)();
  }
  function paintBadge(){const n=DB.tasks.filter(t=>t.owner===me&&["late","due"].includes(taskState(t))).length;const b=$("taskBadge");b.hidden=!n;b.textContent=String(n)}

  function ownerChips(){
    const bar=el("div",{class:"toolbar"});
    ["All","Cody","OJ"].forEach(o=>bar.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(o===UI.owner),text:o==="All"?"Everyone":o,onclick:()=>{UI.owner=o;render()}})));
    return bar;
  }
  function searchBox(key,ph){
    const s=el("input",{class:"search",type:"search",placeholder:ph,value:UI.q[key],"aria-label":ph,id:"q-"+key});
    s.addEventListener("input",()=>{UI.q[key]=s.value;const pos=s.selectionStart;render();const n=$("q-"+key);if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(e){}}});
    return s;
  }

  // ---------- Home ----------
  function renderHome(){
    const open=DB.deals.filter(isOpenDeal).filter(d=>d.pipeline!=="Delivery");
    const pipeTotal=open.reduce((s,d)=>s+Number(d.amount||0),0);
    const weighted=open.reduce((s,d)=>s+Number(d.amount||0)*prob(d)/100,0);
    const month=todayStr().slice(0,7);
    const wonMonth=DB.deals.filter(d=>d.stage==="Won"&&String(d.stage_changed_at||"").slice(0,7)===month);
    const myTasks=DB.tasks.filter(t=>t.owner===me&&!t.done);
    const late=myTasks.filter(t=>taskState(t)==="late"),due=myTasks.filter(t=>taskState(t)==="due");
    const weekAgo=Date.now()-7*86400e3;
    const acts=DB.activities.filter(a=>new Date(a.occurred_at).getTime()>weekAgo&&["Call","Email","Meeting"].includes(a.type));
    const hour=Number(new Date().toLocaleString("en-AU",{hour:"numeric",hour12:false,timeZone:TZ}));
    app.append(el("div",{class:"rec-head"},el("div",{},el("h1",{text:(hour<12?"Morning":hour<17?"Afternoon":"Evening")+", "+me}),el("div",{class:"sub",text:new Date().toLocaleDateString("en-AU",{weekday:"long",day:"numeric",month:"long",timeZone:TZ})}))));
    const kpi=(l,v,h,c,href)=>el(href?"a":"div",{class:"kpi "+(c||""),href:href||null,style:href?"text-decoration:none;color:inherit":null},el("span",{class:"l",text:l}),el("span",{class:"v",text:v}),h?el("span",{class:"h",text:h}):null);
    app.appendChild(el("div",{class:"kpis"},
      kpi("My tasks overdue",String(late.length),due.length+" due today",late.length?"late":"","#tasks"),
      kpi("Open deals",String(open.length),money(pipeTotal)+" in the pipeline",null,"#deals"),
      kpi("Weighted forecast",money(weighted),"by stage chance",null,"#deals"),
      kpi("Won this month",String(wonMonth.length),money(wonMonth.reduce((s,d)=>s+Number(d.amount||0),0))+" setup","won"),
      kpi("Calls, emails, meetings",String(acts.length),"last 7 days")));
    // Tasks
    const tasksPanel=el("section",{class:"panel"},el("div",{class:"panelhead"},el("h3",{text:"MY TASKS: OVERDUE AND TODAY"}),el("button",{type:"button",class:"btn small",text:"Add task",onclick:()=>taskModal({})})));
    const tl=late.concat(due).sort((a,b)=>String(a.due_at).localeCompare(String(b.due_at)));
    if(!tl.length)tasksPanel.appendChild(el("p",{class:"empty-mini",text:"Nothing due. Nice work."}));
    else tasksPanel.appendChild(el("div",{class:"list"},tl.map(taskRow)));
    // Pipeline by stage
    const P=PIPES.Sales;const sales=open.filter(d=>d.pipeline==="Sales");
    const stagesPanel=el("section",{class:"panel"},el("div",{class:"panelhead"},el("h3",{text:"SALES PIPELINE"}),link("#deals","Open board")));
    const maxN=Math.max(1,...P.stages.filter(s=>!P.closed.includes(s)).map(s=>sales.filter(d=>d.stage===s).length));
    P.stages.filter(s=>!P.closed.includes(s)).forEach(s=>{const ds=sales.filter(d=>d.stage===s);
      stagesPanel.appendChild(el("div",{style:"display:grid;grid-template-columns:110px minmax(0,1fr) 90px;gap:8px;align-items:center;font-size:13.5px"},el("span",{text:s}),el("div",{class:"bar"},el("span",{style:"width:"+(ds.length/maxN*100)+"%;background:var(--accent)"})),el("span",{style:"text-align:right;font-variant-numeric:tabular-nums",text:ds.length+" · "+money(ds.reduce((a,d)=>a+Number(d.amount||0),0))})))});
    // Closing soon
    const soon=open.filter(d=>d.close_date).sort((a,b)=>a.close_date.localeCompare(b.close_date)).slice(0,6);
    const soonPanel=el("section",{class:"panel"},el("h3",{text:"DEALS CLOSING SOON"}),soon.length?el("div",{class:"list"},soon.map(d=>el("div",{class:"li"},el("span",{class:"when "+(d.close_date<todayStr()?"late":""),text:fmtD(d.close_date)}),el("div",{class:"main"},link("#dl-"+d.id,d.name),el("div",{class:"sub",text:d.stage+" · "+money(d.amount)})),el("span",{class:"who",text:d.owner})))):el("p",{class:"empty-mini",text:"No open deals with a close date."}));
    // Recent activity
    const recent=DB.activities.slice(0,12);
    const feed=el("section",{class:"panel"},el("h3",{text:"RECENT ACTIVITY"}),recent.length?el("div",{class:"tl"},recent.map(a=>eventRow(a,true))):el("p",{class:"empty-mini",text:"Nothing logged yet."}));
    app.appendChild(el("div",{class:"home"},el("div",{style:"display:grid;gap:14px;min-width:0"},tasksPanel,soonPanel),el("div",{style:"display:grid;gap:14px;min-width:0"},stagesPanel,feed)));
  }
  function taskRow(t){
    const st=taskState(t);const co=byId("companies",t.company_id);const ct=byId("contacts",t.contact_id);
    return el("div",{class:"li"+(t.done?" done":"")},
      el("button",{type:"button",class:"check"+(t.done?" on":""),"aria-label":t.done?"Mark not done":"Mark done",title:t.done?"Mark not done":"Mark done",onclick:()=>completeTask(t)}),
      el("div",{class:"main"},el("a",{href:"#",text:t.title,onclick:e=>{e.preventDefault();taskModal(t)}}),
        el("div",{class:"sub"},t.type,t.due_at?" · ":"",t.due_at?el("span",{class:"when "+(st==="late"?"late":st==="due"?"due":""),text:st==="due"?"Today "+fmtT(t.due_at):fmtDT(t.due_at)}):null,co?" · ":"",co?link("#co-"+co.id,co.name):null,ct?" · "+cName(ct):"")),
      el("span",{class:"who",text:t.owner}));
  }

  // ---------- Deals ----------
  function renderDeals(){
    const P=PIPES[UI.pipe];
    const head=el("div",{class:"rec-head"},el("h1",{text:"Deals"}),el("div",{class:"toolbar"},
      el("span",{class:"viewtoggle"},["board","table"].map(v=>el("button",{type:"button","aria-pressed":String(UI.dealView===v),text:v==="board"?"Board":"Table",onclick:()=>{UI.dealView=v;render()}}))),
      el("button",{type:"button",class:"btn",text:"Export",onclick:()=>csv(rows(),[["Deal",d=>d.name],["Company",d=>(byId("companies",d.company_id)||{}).name],["Pipeline",d=>d.pipeline],["Stage",d=>d.stage],["Setup $",d=>d.amount],["Monthly $",d=>d.monthly],["Close date",d=>d.close_date],["Owner",d=>d.owner]],"deals")}),
      el("button",{type:"button",class:"btn primary",text:"New deal",onclick:()=>dealModal({pipeline:UI.pipe})})));
    const bar=el("div",{class:"toolbar"});
    Object.keys(PIPES).forEach(p=>bar.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(p===UI.pipe),text:p,onclick:()=>{UI.pipe=p;render()}})));
    bar.append(...ownerChips().childNodes,searchBox("deals","Search deals"));
    app.append(head,bar);
    function rows(){const s=UI.q.deals.toLowerCase();return DB.deals.filter(d=>d.pipeline===UI.pipe&&ownerOk(d)&&(!s||[d.name,(byId("companies",d.company_id)||{}).name].join(" ").toLowerCase().includes(s)))}
    const list=rows();
    if(UI.dealView==="table"){
      const tb=el("tbody");
      list.sort((a,b)=>String(a.close_date||"9").localeCompare(String(b.close_date||"9"))).forEach(d=>{const co=byId("companies",d.company_id);
        tb.appendChild(el("tr",{tabindex:"0",onclick:()=>go("dl-"+d.id),onkeydown:e=>{if(e.key==="Enter")go("dl-"+d.id)}},el("td",{},el("b",{text:d.name})),el("td",{text:co?co.name:""}),el("td",{},lc(d.stage)),el("td",{text:money(d.amount)}),el("td",{text:d.monthly?money(d.monthly)+"/mo":""}),el("td",{text:prob(d)+"%"}),el("td",{},d.close_date?el("span",{class:"when "+(isOpenDeal(d)&&d.close_date<todayStr()?"late":""),text:fmtD(d.close_date)}):null),el("td",{text:d.owner}),el("td",{text:daysSince(d.stage_changed_at)+" d"})))});
      app.appendChild(el("div",{class:"tablewrap"},el("table",{},el("thead",{},el("tr",{},["Deal","Company","Stage","Setup","Monthly","Chance","Close date","Owner","In stage"].map(t=>el("th",{scope:"col",text:t})))),tb)));
      if(!list.length)app.appendChild(el("p",{class:"note",text:"No deals in this pipeline yet."}));
      return;
    }
    const cols=el("div",{class:"cols"});
    P.stages.forEach(stage=>{
      const items=list.filter(d=>(P.stages.includes(d.stage)?d.stage:P.stages[0])===stage).sort((a,b)=>String(a.close_date||"9").localeCompare(String(b.close_date||"9")));
      const total=items.reduce((s,d)=>s+Number(d.amount||0),0),w=items.reduce((s,d)=>s+Number(d.amount||0)*prob(d)/100,0);
      const col=el("section",{class:"col","aria-label":stage},el("div",{class:"colhead"},el("div",{},el("b",{text:stage}),el("span",{class:"tot",text:money(total)+(UI.pipe!=="Delivery"?" · weighted "+money(w):"")})),el("span",{text:String(items.length)})));
      col.addEventListener("dragover",e=>{e.preventDefault();col.classList.add("over")});
      col.addEventListener("dragleave",()=>col.classList.remove("over"));
      col.addEventListener("drop",e=>{e.preventDefault();col.classList.remove("over");const d=byId("deals",e.dataTransfer.getData("text/plain"));if(d)moveDeal(d,stage)});
      items.forEach(d=>{const co=byId("companies",d.company_id);const late=isOpenDeal(d)&&d.close_date&&d.close_date<todayStr();
        const openT=DB.tasks.filter(t=>!t.done&&(t.deal_id===d.id||(!t.deal_id&&t.company_id===d.company_id)));
        const c=el("button",{type:"button",class:"card",draggable:"true",onclick:()=>go("dl-"+d.id)},
          el("div",{class:"t",text:d.name}),el("div",{class:"s",text:co?co.name:""}),
          el("div",{class:"f"},el("span",{class:"money",text:money(d.amount)+(d.monthly?" + "+money(d.monthly)+"/mo":"")}),
            d.close_date?el("span",{class:"when "+(late?"late":""),text:"Close "+fmtD(d.close_date)}):null,
            openT.length?el("span",{class:"when "+(openT.some(t=>taskState(t)==="late")?"late":""),text:openT.length+" task"+(openT.length>1?"s":"")}):el("span",{class:"when late",text:"No task"}),
            el("span",{class:"who",text:d.owner})),
          el("span",{class:"days",text:daysSince(d.stage_changed_at)+" days in stage"}));
        c.addEventListener("dragstart",e=>e.dataTransfer.setData("text/plain",d.id));
        col.appendChild(c);
      });
      cols.appendChild(col);
    });
    app.appendChild(el("div",{class:"board"},cols));
    app.appendChild(el("p",{class:"note",text:"Drag a deal to another column to move it (computer), or open it to change stage (phone). \"No task\" means nothing is scheduled to move it forward."}));
  }

  // ---------- Companies ----------
  function sortedBy(list,key,fns){const [k,dir]=UI.sort[key];const f=fns[k]||(r=>String(r[k]||"").toLowerCase());return list.sort((a,b)=>{const x=f(a),y=f(b);return x<y?-dir:x>y?dir:0})}
  function th(key,k,label){const [sk,dir]=UI.sort[key];return el("th",{scope:"col",tabindex:"0",text:label+(sk===k?(dir>0?" ↑":" ↓"):""),onclick:()=>{UI.sort[key]=[k,sk===k?-dir:1];render()},onkeydown:e=>{if(e.key==="Enter"){UI.sort[key]=[k,sk===k?-dir:1];render()}}})}
  const nextTask=cid=>DB.tasks.filter(t=>!t.done&&t.company_id===cid).sort((a,b)=>String(a.due_at||"9").localeCompare(String(b.due_at||"9")))[0];
  const lastAct=cid=>DB.activities.find(a=>a.company_id===cid&&a.type!=="System");
  function renderCompanies(){
    const s=UI.q.companies.toLowerCase();
    let list=DB.companies.filter(c=>ownerOk(c)&&(UI.lifecycle==="All"||c.lifecycle===UI.lifecycle)&&(!s||[c.name,c.area,c.industry,c.website,c.why].join(" ").toLowerCase().includes(s)));
    app.append(el("div",{class:"rec-head"},el("h1",{text:"Companies"}),el("div",{class:"toolbar"},
      el("button",{type:"button",class:"btn",text:"Export",onclick:()=>csv(list,[["Company",c=>c.name],["Lifecycle",c=>c.lifecycle],["Owner",c=>c.owner],["Industry",c=>c.industry],["Area",c=>c.area],["Phone",c=>c.phone],["Email",c=>c.email],["Website",c=>c.website],["Source",c=>c.source],["Last touch",c=>c.last_touch]],"companies")}),
      el("button",{type:"button",class:"btn primary",text:"New company",onclick:()=>companyModal()}))));
    const bar=el("div",{class:"toolbar"});
    ["All"].concat(LIFECYCLES).forEach(l=>bar.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(l===UI.lifecycle),text:l==="All"?"All stages":l,onclick:()=>{UI.lifecycle=l;render()}})));
    app.append(bar,el("div",{class:"toolbar"},...ownerChips().childNodes,searchBox("companies","Search name, area, industry")));
    if(!DB.companies.length){app.appendChild(emptyState("No companies yet","Add one with New company. The Lead Finder agent adds new businesses on Monday, Wednesday and Friday mornings."));return}
    list=sortedBy(list,"companies",{next:c=>{const t=nextTask(c.id);return t?String(t.due_at||"9"):"z"},last:c=>c.last_touch||""});
    const tb=el("tbody");
    list.forEach(c=>{const t=nextTask(c.id);const st=t?taskState(t):"";const deals=DB.deals.filter(d=>d.company_id===c.id&&isOpenDeal(d));
      tb.appendChild(el("tr",{tabindex:"0",onclick:()=>go("co-"+c.id),onkeydown:e=>{if(e.key==="Enter")go("co-"+c.id)}},
        el("td",{},el("b",{text:c.name}),c.rating==="HOT"?el("span",{class:"hot",text:" HOT"}):null,el("div",{class:"muted",text:[c.industry,c.area].filter(Boolean).join(" · ")})),
        el("td",{},lc(c.lifecycle)),el("td",{text:c.owner}),
        el("td",{text:deals.length?deals.length+" · "+money(deals.reduce((a,d)=>a+Number(d.amount||0),0)):""}),
        el("td",{},t?el("span",{class:"when "+(st==="late"?"late":st==="due"?"due":""),text:t.due_at?fmtD(dPart(t.due_at)):"No date"}):el("span",{class:"muted",text:"None"}),t?" "+t.title:""),
        el("td",{text:c.last_touch?fmtD(c.last_touch):""})))});
    app.appendChild(el("div",{class:"tablewrap"},el("table",{},el("thead",{},el("tr",{},th("companies","name","Company"),th("companies","lifecycle","Lifecycle"),th("companies","owner","Owner"),el("th",{scope:"col",text:"Open deals"}),th("companies","next","Next task"),th("companies","last","Last touch"))),tb)));
    app.appendChild(el("p",{class:"note",text:list.length+" of "+DB.companies.length+" companies"}));
  }

  // ---------- Contacts ----------
  function renderContacts(){
    const s=UI.q.contacts.toLowerCase();
    let list=DB.contacts.filter(c=>ownerOk(c)&&(!s||[cName(c),c.role,c.email,c.phone,(byId("companies",c.company_id)||{}).name].join(" ").toLowerCase().includes(s)));
    app.append(el("div",{class:"rec-head"},el("h1",{text:"Contacts"}),el("div",{class:"toolbar"},
      el("button",{type:"button",class:"btn",text:"Export",onclick:()=>csv(list,[["First name",c=>c.first_name],["Last name",c=>c.last_name],["Role",c=>c.role],["Company",c=>(byId("companies",c.company_id)||{}).name],["Email",c=>c.email],["Phone",c=>c.phone],["LinkedIn",c=>c.linkedin],["Owner",c=>c.owner]],"contacts")}),
      el("button",{type:"button",class:"btn primary",text:"New contact",onclick:()=>contactModal({})}))),
      el("div",{class:"toolbar"},...ownerChips().childNodes,searchBox("contacts","Search name, company, email, phone")));
    if(!DB.contacts.length){app.appendChild(emptyState("No contacts yet","Add people from a company's page, or with New contact."));return}
    list=sortedBy(list,"contacts",{name:c=>cName(c).toLowerCase(),company:c=>((byId("companies",c.company_id)||{}).name||"").toLowerCase()});
    const tb=el("tbody");
    list.forEach(c=>{const co=byId("companies",c.company_id);
      tb.appendChild(el("tr",{tabindex:"0",onclick:()=>go("ct-"+c.id),onkeydown:e=>{if(e.key==="Enter")go("ct-"+c.id)}},
        el("td",{},el("b",{text:cName(c)}),c.is_primary?el("span",{class:"muted",text:" · main contact"}):null),el("td",{text:c.role||""}),el("td",{text:co?co.name:""}),
        el("td",{},c.phone?el("span",{text:c.phone}):null,c.phone?copyBtn(c.phone):null),el("td",{},c.email?el("span",{text:c.email}):null,c.email?copyBtn(c.email):null),el("td",{text:c.owner})))});
    app.appendChild(el("div",{class:"tablewrap"},el("table",{},el("thead",{},el("tr",{},th("contacts","name","Name"),th("contacts","role","Role"),th("contacts","company","Company"),el("th",{scope:"col",text:"Phone"}),el("th",{scope:"col",text:"Email"}),th("contacts","owner","Owner"))),tb)));
    app.appendChild(el("p",{class:"note",text:list.length+" of "+DB.contacts.length+" contacts"}));
  }

  // ---------- Tasks ----------
  function renderTasks(){
    const tabs=[["Due","Overdue and today"],["Upcoming","Upcoming"],["None","No due date"],["Done","Completed"]];
    app.append(el("div",{class:"rec-head"},el("h1",{text:"Tasks"}),el("button",{type:"button",class:"btn primary",text:"New task",onclick:()=>taskModal({})})));
    const bar=el("div",{class:"toolbar"});tabs.forEach(([k,t])=>bar.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(UI.taskTab===k),text:t,onclick:()=>{UI.taskTab=k;render()}})));
    app.append(bar,ownerChips());
    const f={Due:t=>["late","due"].includes(taskState(t)),Upcoming:t=>taskState(t)==="later",None:t=>taskState(t)==="none",Done:t=>t.done}[UI.taskTab];
    let list=DB.tasks.filter(t=>ownerOk(t)&&f(t));
    list.sort((a,b)=>UI.taskTab==="Done"?String(b.done_at).localeCompare(String(a.done_at)):String(a.due_at||"9").localeCompare(String(b.due_at||"9")));
    if(UI.taskTab==="Done")list=list.slice(0,100);
    const p=el("section",{class:"panel"});
    if(!list.length)p.appendChild(el("p",{class:"empty-mini",text:UI.taskTab==="Due"?"Nothing overdue or due today.":"Nothing here."}));
    else p.appendChild(el("div",{class:"list"},list.map(taskRow)));
    app.appendChild(p);
  }

  // ---------- Timeline + composer (shared by records) ----------
  function eventRow(a,showCompany){
    const co=showCompany&&byId("companies",a.company_id);const ct=byId("contacts",a.contact_id);const dl=byId("deals",a.deal_id);
    const ty=a.type==="Task"?"Task":a.type;
    return el("div",{class:"ev"},el("div",{class:"dot "+ty,text:(ty[0]||"N")}),
      el("div",{},el("div",{class:"h"},el("b",{text:ty}),a.outcome?el("span",{class:"tag",text:a.outcome}):null,"  ",fmtDT(a.occurred_at),a.by_name?" · "+a.by_name:"",
        co?el("span",{}," · ",link("#co-"+co.id,co.name)):null,ct?" · "+cName(ct):"",dl&&!showCompany?el("span",{}," · ",link("#dl-"+dl.id,dl.name)):null),
        el("div",{class:"x",text:a.body})));
  }
  function timelinePanel(ctx){
    const filt=a=>(ctx.company_id?a.company_id===ctx.company_id:true)&&(ctx.contact_id?a.contact_id===ctx.contact_id:true)&&(ctx.deal_id?a.deal_id===ctx.deal_id||(!a.deal_id&&a.company_id===ctx.dealCompany):true);
    const all=DB.activities.filter(filt);
    let type="Note",outcome="";
    const tabs=el("div",{class:"tabs",role:"group","aria-label":"Log a"});
    const outSel=el("select",{id:"act-out","aria-label":"Call outcome"},opts([["","Outcome"]].concat(OUTCOMES),""));
    const outWrap=el("label",{hidden:true},"Outcome",outSel);
    ["Note","Call","Email","Meeting"].forEach(t=>tabs.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(t===type),text:t,onclick:()=>{type=t;outWrap.hidden=t!=="Call";tabs.querySelectorAll(".chip").forEach(c=>c.setAttribute("aria-pressed",String(c.textContent===t)))}})));
    const txt=el("textarea",{id:"act-text",placeholder:"What happened? e.g. Spoke to Dave, keen on the morning brief, call back Thursday"});
    const fu=el("input",{type:"checkbox",id:"act-fu"});const fuDate=el("select",{id:"act-fud","aria-label":"Follow-up when"},opts([[1,"tomorrow"],[2,"in 2 days"],[3,"in 3 days"],[7,"next week"]],1));
    const composer=el("div",{style:"display:grid;gap:8px"},tabs,txt,outWrap,el("label",{style:"display:flex;gap:6px;align-items:center;font-weight:500"},fu,"Also add a follow-up task ",fuDate),
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn primary",text:"Log it",onclick:async()=>{
        const v=txt.value.trim();if(!v){txt.focus();return}
        const ok=await logAct({company_id:ctx.company_id||ctx.dealCompany||ctx.logCompany||null,contact_id:ctx.contact_id||null,deal_id:ctx.deal_id||null,type,outcome:type==="Call"?outSel.value:"",body:v});
        if(!ok)return;
        if(fu.checked)await ins("tasks",{company_id:ctx.company_id||ctx.dealCompany||ctx.logCompany||null,contact_id:ctx.contact_id||null,deal_id:ctx.deal_id||null,title:"Follow up: "+v.slice(0,80),type:"Call",due_at:toIso(addDays(Number(fuDate.value)),"09:00"),owner:me});
        toast(type+" logged"+(fu.checked?" and follow-up added":""));render();
      }})));
    const fbar=el("div",{class:"tabs"});
    ["All","Note","Call","Email","Meeting","Task","Stage"].forEach(t=>fbar.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(UI.tl===t),text:t==="All"?"All":t+"s",onclick:()=>{UI.tl=t;render()}})));
    const shown=all.filter(a=>UI.tl==="All"||a.type===UI.tl);
    const tl=el("div",{class:"tl"});
    if(!shown.length)tl.appendChild(el("p",{class:"empty-mini",text:all.length?"Nothing of that type.":"No activity yet. Log a call, email or note above."}));
    shown.forEach(a=>tl.appendChild(eventRow(a,false)));
    return el("section",{class:"panel"},el("h3",{text:"LOG ACTIVITY"}),composer,el("h3",{text:"TIMELINE ("+all.length+")",style:"margin-top:8px"}),fbar,tl);
  }
  function tasksAssoc(filter,newDefaults){
    const ts=DB.tasks.filter(t=>!t.done&&filter(t)).sort((a,b)=>String(a.due_at||"9").localeCompare(String(b.due_at||"9")));
    return el("section",{class:"panel"},el("div",{class:"panelhead"},el("h3",{text:"TASKS ("+ts.length+")"}),el("button",{type:"button",class:"btn small",text:"Add",onclick:()=>taskModal(newDefaults)})),
      ts.length?el("div",{class:"list"},ts.map(taskRow)):el("p",{class:"empty-mini",text:"No open tasks. Add one so this doesn't go cold."}));
  }
  function emptyState(h,p){return el("div",{class:"empty"},el("h2",{text:h}),el("p",{class:"note",text:p}))}
  function field(id,label,val,type,list){
    if(type==="select"){const vals=list.map(o=>Array.isArray(o)?String(o[0]):String(o));const l=val!=null&&val!==""&&!vals.includes(String(val))?list.concat([val]):list;return el("label",{},label,el("select",{id},opts(l,val)))}
    if(type==="area")return el("label",{},label,el("textarea",{id},val||""));
    return el("label",{},label,el("input",{id,type:type||"text",value:val==null?"":String(val)}));
  }
  const val=id=>{const n=$(id);return n?n.value.trim():""};
  function delBtn(label,fn){return el("button",{type:"button",class:"btn danger",text:label,onclick:async e=>{const b=e.currentTarget;if(b.dataset.sure!=="1"){b.dataset.sure="1";b.textContent="Tap again to delete";return}await fn()}})}

  // ---------- Company record ----------
  function renderCompany(id){
    const c=byId("companies",id);
    if(!c){app.append(el("p",{class:"crumb"},link("#companies","← Companies")),el("p",{class:"note",text:"This company isn't here. It may have been deleted."}));return}
    const site=safeUrl(c.website);
    const lcSel=el("select",{id:"co-lc","aria-label":"Lifecycle"},opts(LIFECYCLES,c.lifecycle));lcSel.addEventListener("change",async()=>{if(await upd("companies",c.id,{lifecycle:lcSel.value})){await logAct({company_id:c.id,type:"Stage",body:"Lifecycle: "+c.lifecycle+" → "+lcSel.value});toast("Lifecycle: "+lcSel.value);render()}});
    const ownSel=el("select",{id:"co-own","aria-label":"Owner"},opts(["Cody","OJ"],c.owner));ownSel.addEventListener("change",async()=>{if(await upd("companies",c.id,{owner:ownSel.value})){toast("Owner: "+ownSel.value);render()}});
    app.append(el("p",{class:"crumb"},link("#companies","← Companies")),
      el("div",{class:"rec-head"},el("div",{},el("h1",{text:c.name}),el("div",{class:"sub"},[c.industry,c.area].filter(Boolean).join(" · ")||"No details yet",site?" · ":"",site?el("a",{class:"link",href:site,target:"_blank",rel:"noopener",text:c.website}):null,c.phone?" · "+c.phone:"")),
        el("div",{class:"rec-controls"},el("label",{},"Lifecycle",lcSel),el("label",{},"Owner",ownSel))));
    const about=el("section",{class:"panel"},el("h3",{text:"ABOUT"}),
      field("f-name","Company",c.name),el("div",{class:"two"},field("f-ind","Industry",c.industry),field("f-area","Area",c.area)),
      field("f-web","Website",c.website),el("div",{class:"two"},field("f-phone","Main phone",c.phone,"tel"),field("f-email","Main email",c.email,"email")),
      el("div",{class:"two"},field("f-emp","Staff",c.employees),field("f-src","Source",c.source,"select",[""].concat(SOURCES))),
      field("f-rating","Rating",c.rating,"select",[["","Not rated"],"HOT","WARM","COLD"]),
      field("f-why","Why they fit / their pain",c.why,"area"),field("f-sample","Free sample",c.sample),
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn primary",text:"Save details",onclick:async()=>{
        if(await upd("companies",c.id,{name:val("f-name")||c.name,industry:val("f-ind"),area:val("f-area"),website:val("f-web"),phone:val("f-phone"),email:val("f-email"),employees:val("f-emp"),source:val("f-src"),rating:val("f-rating"),why:val("f-why"),sample:val("f-sample")})){toast("Saved");render()}}}),
        delBtn("Delete company",async()=>{if(await del("companies",c.id)){await Promise.all(TABLES.map(loadTable));go("companies");toast("Deleted")}})),
      el("p",{class:"note",text:"Added "+fmtD(dPart(c.created_at))+(c.created_by?" by "+c.created_by:"")+(c.last_touch?" · last touch "+fmtD(c.last_touch):"")}));
    const contacts=DB.contacts.filter(x=>x.company_id===c.id);
    const deals=DB.deals.filter(d=>d.company_id===c.id);
    const side=el("div",{class:"side",style:"display:grid;gap:14px;min-width:0"},
      el("section",{class:"panel"},el("div",{class:"panelhead"},el("h3",{text:"CONTACTS ("+contacts.length+")"}),el("button",{type:"button",class:"btn small",text:"Add",onclick:()=>contactModal({company_id:c.id})})),
        contacts.length?el("div",{class:"assoc"},contacts.map(p=>el("a",{href:"#ct-"+p.id},el("b",{text:cName(p)+(p.is_primary?" (main)":"")}),el("span",{class:"x",text:[p.role,p.phone,p.email].filter(Boolean).join(" · ")})))):el("p",{class:"empty-mini",text:"No contacts yet."})),
      el("section",{class:"panel"},el("div",{class:"panelhead"},el("h3",{text:"DEALS ("+deals.length+")"}),el("button",{type:"button",class:"btn small",text:"Add",onclick:()=>dealModal({company_id:c.id})})),
        deals.length?el("div",{class:"assoc"},deals.map(d=>el("a",{href:"#dl-"+d.id},el("b",{text:d.name}),el("span",{class:"x"},d.pipeline+" · ",lc(d.stage)," · "+money(d.amount)+(d.monthly?" + "+money(d.monthly)+"/mo":""))))):el("p",{class:"empty-mini",text:"No deals yet."})),
      tasksAssoc(t=>t.company_id===c.id,{company_id:c.id}));
    app.appendChild(el("div",{class:"rec"},about,timelinePanel({company_id:c.id}),side));
  }

  // ---------- Contact record ----------
  function renderContact(id){
    const p=byId("contacts",id);
    if(!p){app.append(el("p",{class:"crumb"},link("#contacts","← Contacts")),el("p",{class:"note",text:"This contact isn't here. It may have been deleted."}));return}
    const co=byId("companies",p.company_id);
    app.append(el("p",{class:"crumb"},link("#contacts","← Contacts"),co?el("span",{}," · ",link("#co-"+co.id,co.name)):null),
      el("div",{class:"rec-head"},el("div",{},el("h1",{text:cName(p)}),el("div",{class:"sub"},[p.role,co&&co.name].filter(Boolean).join(" at ")||"")),
        el("div",{class:"quick"},p.phone?el("span",{class:"btn"},p.phone,copyBtn(p.phone)):null,p.email?el("span",{class:"btn"},p.email,copyBtn(p.email)):null)));
    const about=el("section",{class:"panel"},el("h3",{text:"ABOUT"}),
      el("div",{class:"two"},field("p-first","First name",p.first_name),field("p-last","Last name",p.last_name)),
      field("p-role","Role",p.role),field("p-co","Company",p.company_id||"","select",[["","No company"]].concat(DB.companies.map(x=>[x.id,x.name]))),
      el("div",{class:"two"},field("p-phone","Phone",p.phone,"tel"),field("p-email","Email",p.email,"email")),
      field("p-li","LinkedIn",p.linkedin),field("p-own","Owner",p.owner,"select",["Cody","OJ"]),
      el("label",{style:"display:flex;gap:6px;align-items:center;font-weight:500"},el("input",{type:"checkbox",id:"p-main",checked:p.is_primary}),"Main contact at this company"),
      field("p-notes","Notes",p.notes,"area"),
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn primary",text:"Save details",onclick:async()=>{
        if(await upd("contacts",p.id,{first_name:val("p-first"),last_name:val("p-last"),role:val("p-role"),company_id:val("p-co")||null,phone:val("p-phone"),email:val("p-email"),linkedin:val("p-li"),owner:val("p-own"),is_primary:$("p-main").checked,notes:val("p-notes")})){toast("Saved");render()}}}),
        delBtn("Delete contact",async()=>{if(await del("contacts",p.id)){go("contacts");toast("Deleted")}})));
    const deals=DB.deals.filter(d=>d.contact_id===p.id);
    const side=el("div",{class:"side",style:"display:grid;gap:14px;min-width:0"},
      co?el("section",{class:"panel"},el("h3",{text:"COMPANY"}),el("div",{class:"assoc"},el("a",{href:"#co-"+co.id},el("b",{text:co.name}),el("span",{class:"x"},lc(co.lifecycle)," · "+co.owner)))):null,
      el("section",{class:"panel"},el("div",{class:"panelhead"},el("h3",{text:"DEALS ("+deals.length+")"}),el("button",{type:"button",class:"btn small",text:"Add",onclick:()=>dealModal({company_id:p.company_id,contact_id:p.id})})),
        deals.length?el("div",{class:"assoc"},deals.map(d=>el("a",{href:"#dl-"+d.id},el("b",{text:d.name}),el("span",{class:"x",text:d.stage+" · "+money(d.amount)})))):el("p",{class:"empty-mini",text:"No deals linked to this person."})),
      tasksAssoc(t=>t.contact_id===p.id,{company_id:p.company_id,contact_id:p.id}));
    app.appendChild(el("div",{class:"rec"},about,timelinePanel({contact_id:p.id,logCompany:p.company_id}),side));
  }

  // ---------- Deal record ----------
  function renderDeal(id){
    const d=byId("deals",id);
    if(!d){app.append(el("p",{class:"crumb"},link("#deals","← Deals")),el("p",{class:"note",text:"This deal isn't here. It may have been deleted."}));return}
    const co=byId("companies",d.company_id),ct=byId("contacts",d.contact_id);const P=PIPES[d.pipeline]||PIPES.Sales;const idx=P.stages.indexOf(d.stage);
    app.append(el("p",{class:"crumb"},link("#deals","← Deals"),co?el("span",{}," · ",link("#co-"+co.id,co.name)):null),
      el("div",{class:"rec-head"},el("div",{},el("h1",{text:d.name}),el("div",{class:"sub",text:d.pipeline+" pipeline · "+money(d.amount)+(d.monthly?" + "+money(d.monthly)+"/mo":"")+" · "+prob(d)+"% chance · "+daysSince(d.stage_changed_at)+" days in "+d.stage})),
        d.pipeline==="Sales"&&d.stage==="Won"?el("button",{type:"button",class:"btn primary",text:"Start delivery",onclick:async()=>{const n=await ins("deals",{company_id:d.company_id,contact_id:d.contact_id,name:(co?co.name:"Client")+" - build",pipeline:"Delivery",stage:"Onboarding",amount:d.amount,monthly:d.monthly,owner:d.owner});await logAct({company_id:d.company_id,deal_id:n.id,type:"Stage",body:"Delivery started"});go("dl-"+n.id)}}):null));
    const sbar=el("div",{class:"stagebar",role:"group","aria-label":"Stage"});
    P.stages.forEach((s,i)=>sbar.appendChild(el("button",{type:"button",class:s===d.stage?(s===P.won?"won":["Lost","Not interested","Not now","Ended"].includes(s)?"lost":"now"):(i<idx&&!P.closed.includes(s)?"past":""),text:s,onclick:()=>moveDeal(d,s)})));
    app.appendChild(sbar);
    const about=el("section",{class:"panel"},el("h3",{text:"DEAL"}),
      field("d-name","Deal name",d.name),
      el("div",{class:"two"},field("d-amt","Setup $",d.amount,"number"),field("d-mo","Monthly $",d.monthly,"number")),
      el("div",{class:"two"},field("d-close","Close date",d.close_date||"","date"),field("d-own","Owner",d.owner,"select",["Cody","OJ"])),
      field("d-pipe","Pipeline",d.pipeline,"select",Object.keys(PIPES)),
      field("d-co","Company",d.company_id||"","select",[["","No company"]].concat(DB.companies.map(x=>[x.id,x.name]))),
      field("d-ct","Main contact",d.contact_id||"","select",[["","None"]].concat(DB.contacts.filter(x=>!d.company_id||x.company_id===d.company_id).map(x=>[x.id,cName(x)]))),
      field("d-lost","Lost reason (if lost)",d.lost_reason),
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn primary",text:"Save deal",onclick:async()=>{
        const pipe=val("d-pipe");const patch={name:val("d-name")||d.name,amount:Number(val("d-amt"))||0,monthly:Number(val("d-mo"))||0,close_date:val("d-close")||null,owner:val("d-own"),company_id:val("d-co")||null,contact_id:val("d-ct")||null,lost_reason:val("d-lost")};
        if(pipe!==d.pipeline){patch.pipeline=pipe;patch.stage=PIPES[pipe].stages[0]}
        if(await upd("deals",d.id,patch)){toast("Saved");render()}}}),
        delBtn("Delete deal",async()=>{if(await del("deals",d.id)){go("deals");toast("Deleted")}})));
    const side=el("div",{class:"side",style:"display:grid;gap:14px;min-width:0"},
      co?el("section",{class:"panel"},el("h3",{text:"COMPANY"}),el("div",{class:"assoc"},el("a",{href:"#co-"+co.id},el("b",{text:co.name}),el("span",{class:"x"},lc(co.lifecycle),co.phone?" · "+co.phone:"")))):null,
      ct?el("section",{class:"panel"},el("h3",{text:"MAIN CONTACT"}),el("div",{class:"assoc"},el("a",{href:"#ct-"+ct.id},el("b",{text:cName(ct)}),el("span",{class:"x",text:[ct.role,ct.phone,ct.email].filter(Boolean).join(" · ")})))):null,
      tasksAssoc(t=>t.deal_id===d.id||(!t.deal_id&&t.company_id===d.company_id),{company_id:d.company_id,contact_id:d.contact_id,deal_id:d.id}));
    app.appendChild(el("div",{class:"rec"},about,timelinePanel({deal_id:d.id,dealCompany:d.company_id}),side));
  }

  // ---------- Modals ----------
  function closeModal(){$("modal").hidden=true;$("scrim").hidden=true;if(renderPending){renderPending=false;render()}}
  $("scrim").addEventListener("click",closeModal);
  document.addEventListener("keydown",e=>{if(e.key==="Escape"){if(!$("modal").hidden)closeModal();closeMenus()}});
  function modal(title,body,saveText,onSave,extra){
    const m=$("modal");m.replaceChildren();const msg=el("p",{class:"status"});
    const save=el("button",{type:"button",class:"btn primary",text:saveText,onclick:async()=>{save.disabled=true;try{const r=await onSave(msg);if(r!==false)closeModal()}catch(e){msg.textContent="Couldn't save: "+(e.message||e)}finally{save.disabled=false}}});
    m.append(el("h2",{id:"modalTitle",text:title}),...body,msg,el("div",{class:"toolbar",style:"justify-content:space-between"},el("div",{class:"toolbar"},extra||null),el("div",{class:"toolbar"},el("button",{type:"button",class:"btn",text:"Cancel",onclick:closeModal}),save)));
    $("scrim").hidden=false;m.hidden=false;const f=m.querySelector("input,select,textarea");if(f)f.focus();
  }
  function companyModal(){
    modal("New company",[field("m-name","Company name",""),
      el("div",{class:"two"},field("m-ind","Industry",""),field("m-area","Area","")),
      el("div",{class:"two"},field("m-phone","Main phone","","tel"),field("m-web","Website","")),
      el("div",{class:"two"},field("m-lc","Lifecycle","Lead","select",LIFECYCLES),field("m-src","Source","Network","select",SOURCES)),
      field("m-own","Owner",me,"select",["Cody","OJ"]),
      el("h3",{text:"MAIN CONTACT (OPTIONAL)",style:"margin-top:6px"}),
      el("div",{class:"two"},field("m-first","First name",""),field("m-last","Last name","")),
      el("div",{class:"two"},field("m-role","Role","Owner"),field("m-cph","Phone","","tel")),field("m-cem","Email","","email"),
      el("label",{style:"display:flex;gap:6px;align-items:center;font-weight:500"},el("input",{type:"checkbox",id:"m-deal",checked:true}),"Also create a Sales deal")],
      "Create company",async msg=>{
        const name=val("m-name");if(!name){msg.textContent="Add the company name.";$("m-name").focus();return false}
        if(DB.companies.some(c=>c.name.toLowerCase()===name.toLowerCase())){msg.textContent="There's already a company with that name. Search for it instead.";return false}
        const owner=val("m-own");
        const co=await ins("companies",{name,industry:val("m-ind"),area:val("m-area"),phone:val("m-phone"),website:val("m-web"),lifecycle:val("m-lc"),source:val("m-src"),owner,last_touch:todayStr()});
        let ct=null;if(val("m-first")||val("m-cph")||val("m-cem"))ct=await ins("contacts",{company_id:co.id,first_name:val("m-first"),last_name:val("m-last"),role:val("m-role"),phone:val("m-cph"),email:val("m-cem"),owner,is_primary:true});
        if($("m-deal").checked)await ins("deals",{company_id:co.id,contact_id:ct?ct.id:null,name:name+" - setup",pipeline:"Sales",stage:"New",owner});
        await logAct({company_id:co.id,type:"System",body:"Company created"});
        go("co-"+co.id);toast("Created "+name);
      });
  }
  function contactModal(d){
    modal("New contact",[el("div",{class:"two"},field("m-first","First name",""),field("m-last","Last name","")),field("m-role","Role",""),
      field("m-co","Company",d.company_id||"","select",[["","No company"]].concat(DB.companies.map(x=>[x.id,x.name]))),
      el("div",{class:"two"},field("m-cph","Phone","","tel"),field("m-cem","Email","","email")),field("m-li","LinkedIn",""),field("m-own","Owner",me,"select",["Cody","OJ"])],
      "Create contact",async msg=>{
        if(!val("m-first")&&!val("m-last")&&!val("m-cem")){msg.textContent="Add a name or an email.";return false}
        const cid=val("m-co")||null;
        const n=await ins("contacts",{company_id:cid,first_name:val("m-first"),last_name:val("m-last"),role:val("m-role"),phone:val("m-cph"),email:val("m-cem"),linkedin:val("m-li"),owner:val("m-own"),is_primary:!!cid&&!DB.contacts.some(x=>x.company_id===cid)});
        toast("Added "+cName(n));render();
      });
  }
  function dealModal(d){
    const pipe=d.pipeline||"Sales";const co=byId("companies",d.company_id);
    const pSel=el("select",{id:"m-pipe"},opts(Object.keys(PIPES),pipe));const sSel=el("select",{id:"m-stage"},opts(PIPES[pipe].stages,PIPES[pipe].stages[0]));
    pSel.addEventListener("change",()=>sSel.replaceChildren(...opts(PIPES[pSel.value].stages,PIPES[pSel.value].stages[0])));
    modal("New deal",[field("m-co","Company",d.company_id||"","select",[["","Pick a company"]].concat(DB.companies.map(x=>[x.id,x.name]))),
      field("m-name","Deal name",co?co.name+" - setup":""),
      el("div",{class:"two"},el("label",{},"Pipeline",pSel),el("label",{},"Stage",sSel)),
      el("div",{class:"two"},field("m-amt","Setup $","500","number"),field("m-mo","Monthly $","0","number")),
      el("div",{class:"two"},field("m-close","Expected close","","date"),field("m-own","Owner",(co&&co.owner)||me,"select",["Cody","OJ"]))],
      "Create deal",async msg=>{
        const cid=val("m-co");if(!cid){msg.textContent="Pick the company this deal is with.";return false}
        const c=byId("companies",cid);
        const n=await ins("deals",{company_id:cid,contact_id:d.contact_id||((DB.contacts.find(x=>x.company_id===cid&&x.is_primary)||{}).id)||null,name:val("m-name")||(c.name+" - setup"),pipeline:pSel.value,stage:sSel.value,amount:Number(val("m-amt"))||0,monthly:Number(val("m-mo"))||0,close_date:val("m-close")||null,owner:val("m-own")});
        await logAct({company_id:cid,deal_id:n.id,type:"Stage",body:"Deal created: "+n.name+" ("+n.stage+")"});
        go("dl-"+n.id);toast("Deal created");
      });
  }
  function taskModal(t){
    const isNew=!t.id;
    const body=[field("m-title","Task",t.title||""),
      el("div",{class:"two"},field("m-type","Type",t.type||"Call","select",TASK_TYPES),field("m-pri","Priority",t.priority||"Normal","select",["High","Normal","Low"])),
      el("div",{class:"two"},field("m-date","Due date",t.due_at?dPart(t.due_at):addDays(1),"date"),field("m-time","Time",t.due_at?tPart(t.due_at):"09:00","time")),
      el("div",{class:"toolbar"},[["Today",0],["Tomorrow",1],["In 3 days",3],["Next week",7]].map(([l,n])=>el("button",{type:"button",class:"btn small",text:l,onclick:()=>{$("m-date").value=addDays(n)}}))),
      field("m-co","Company",t.company_id||"","select",[["","None"]].concat(DB.companies.map(x=>[x.id,x.name]))),
      field("m-own","Assigned to",t.owner||me,"select",["Cody","OJ"]),field("m-notes","Notes",t.notes||"","area")];
    modal(isNew?"New task":"Edit task",body,isNew?"Create task":"Save task",async msg=>{
      const title=val("m-title");if(!title){msg.textContent="What's the task?";$("m-title").focus();return false}
      const row={title,type:val("m-type"),priority:val("m-pri"),due_at:toIso(val("m-date"),val("m-time")),company_id:val("m-co")||null,owner:val("m-own"),notes:val("m-notes")};
      if(isNew){row.contact_id=t.contact_id||null;row.deal_id=t.deal_id||null;await ins("tasks",row);toast("Task added")}
      else if(!(await upd("tasks",t.id,row)))return false;else toast("Task saved");
      render();
    },isNew?null:[el("button",{type:"button",class:"btn",text:t.done?"Mark not done":"Mark done",onclick:async()=>{await completeTask(t);closeModal()}}),delBtn("Delete",async()=>{if(await del("tasks",t.id)){closeModal();render();toast("Deleted")}})]);
  }
  function passwordModal(intro){
    const p1=el("input",{id:"pw1",type:"password",autocomplete:"new-password",placeholder:"At least 8 characters"});
    const p2=el("input",{id:"pw2",type:"password",autocomplete:"new-password",placeholder:"Type it again"});
    modal("Set your password",[el("p",{class:"note",text:intro||"Pick the password you'll use to sign in from now on."}),el("label",{},"New password",p1),el("label",{},"Password again",p2)],"Save password",async msg=>{
      if(p1.value.length<8){msg.textContent="Use at least 8 characters.";return false}
      if(p1.value!==p2.value){msg.textContent="The two passwords don't match.";return false}
      const {error}=await sb.auth.updateUser({password:p1.value});
      if(error){msg.textContent="Couldn't save: "+error.message;return false}
      toast("Password saved");
    });
  }
  $("passBtn").addEventListener("click",()=>passwordModal());

  // ---------- Create menu, search, me ----------
  function closeMenus(){$("newMenu").hidden=true;$("newBtn").setAttribute("aria-expanded","false");$("searchResults").hidden=true}
  $("newBtn").addEventListener("click",e=>{e.stopPropagation();const m=$("newMenu");m.hidden=!m.hidden;$("newBtn").setAttribute("aria-expanded",String(!m.hidden))});
  document.querySelectorAll("[data-new]").forEach(b=>b.addEventListener("click",()=>{closeMenus();({company:companyModal,contact:()=>contactModal({}),deal:()=>dealModal({}),task:()=>taskModal({})})[b.dataset.new]()}));
  document.addEventListener("click",e=>{if(!e.target.closest(".newmenu")&&!e.target.closest(".searchwrap"))closeMenus()});
  const gs=$("globalSearch"),gr=$("searchResults");
  gs.addEventListener("input",()=>{
    const s=gs.value.trim().toLowerCase();gr.replaceChildren();if(!s){gr.hidden=true;return}
    const hits=[];
    DB.companies.forEach(c=>{if([c.name,c.area,c.industry,c.website,c.phone].join(" ").toLowerCase().includes(s))hits.push(["Company",c.name,[c.lifecycle,c.area].filter(Boolean).join(" · "),"co-"+c.id])});
    DB.contacts.forEach(c=>{if([cName(c),c.email,c.phone,c.role].join(" ").toLowerCase().includes(s))hits.push(["Contact",cName(c),[c.role,(byId("companies",c.company_id)||{}).name].filter(Boolean).join(" · "),"ct-"+c.id])});
    DB.deals.forEach(d=>{if(d.name.toLowerCase().includes(s))hits.push(["Deal",d.name,d.pipeline+" · "+d.stage,"dl-"+d.id])});
    if(!hits.length)gr.appendChild(el("p",{class:"empty-mini",style:"padding:8px",text:"No matches."}));
    hits.slice(0,12).forEach(h=>gr.appendChild(el("button",{type:"button",onclick:()=>{gs.value="";closeMenus();go(h[3])}},el("span",{class:"k",text:h[0]}),el("span",{class:"t",text:h[1]}),el("span",{class:"s",text:h[2]}))));
    gr.hidden=false;
  });
  gs.addEventListener("keydown",e=>{if(e.key==="Enter"){const b=gr.querySelector("button");if(b)b.click()}});
  function paintMe(){document.querySelectorAll("#meSeg button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.me===me)))}
  document.querySelectorAll("#meSeg button").forEach(b=>b.addEventListener("click",()=>{me=b.dataset.me;try{localStorage.setItem("mh-me",me)}catch(e){}paintMe();render()}));
  paintMe();

  // ---------- Sign-in ----------
  function gate(...kids){$("topbar").hidden=true;app.replaceChildren(el("div",{class:"gate"},el("section",{class:"panel"},el("div",{class:"brand"},el("i",{"aria-hidden":"true"}),"More Hands CRM"),...kids)))}
  function signInScreen(note){
    let mode="signin";
    const email=el("input",{id:"login-email",type:"email",autocomplete:"username",placeholder:"you@morehands.com.au"});
    const pass=el("input",{id:"login-pass",type:"password",autocomplete:"current-password",placeholder:"At least 8 characters"});
    const pass2=el("input",{id:"login-pass2",type:"password",autocomplete:"new-password",placeholder:"Type it again"});
    const pass2Label=el("label",{},"Password again",pass2);
    const msg=el("p",{class:"status",text:note||""});
    const btn=el("button",{type:"submit",class:"btn primary"});
    const title=el("h1"),intro=el("p",{class:"note"}),sw=el("button",{type:"button",class:"btn small"});
    function paint(){const c=mode==="create";title.textContent=c?"Set your password":"Sign in";intro.textContent=c?"First time here? Pick a password for the CRM. Only emails on the team list get in.":"For Cody and OJ only.";btn.textContent=c?"Create my password":"Sign in";sw.textContent=c?"I already have a password":"First time? Set your password";pass.setAttribute("autocomplete",c?"new-password":"current-password");pass2Label.hidden=!c;msg.textContent=""}
    sw.addEventListener("click",()=>{mode=mode==="create"?"signin":"create";paint();email.focus()});
    const form=el("form",{style:"display:grid;gap:10px"},el("label",{},"Your email",email),el("label",{},"Password",pass),pass2Label,btn,msg);
    form.addEventListener("submit",async e=>{e.preventDefault();
      const v=email.value.trim(),p=pass.value;
      if(!v){email.focus();return}
      if(p.length<8){msg.textContent="Use at least 8 characters.";pass.focus();return}
      if(mode==="create"&&p!==pass2.value){msg.textContent="The two passwords don't match.";pass2.focus();return}
      btn.disabled=true;msg.textContent=mode==="create"?"Setting up…":"Signing in…";
      let res;
      if(mode==="create"){res=await sb.auth.signUp({email:v,password:p});if(!res.error&&!res.data.session)res=await sb.auth.signInWithPassword({email:v,password:p})}
      else res=await sb.auth.signInWithPassword({email:v,password:p});
      btn.disabled=false;
      if(res.error){const m=res.error.message||"";
        msg.textContent=/already registered|already exists/i.test(m)?"You've already set a password. Tap \"I already have a password\" and sign in."
          :/invalid login/i.test(m)&&mode==="create"?"This email was already set up. Tap \"Email me a link to set my password\" below."
          :/invalid login/i.test(m)?"That email and password don't match. First time? Tap \"First time? Set your password\"."
          :/not confirmed/i.test(m)?"This account still needs confirming. Ask Cody to switch off email confirmation in Supabase."
          :"Couldn't sign in: "+m;return}
      start();
    });
    const reset=el("button",{type:"button",class:"btn small",text:"Email me a link to set my password",onclick:async()=>{
      const v=email.value.trim();if(!v){msg.textContent="Type your email first.";email.focus();return}
      reset.disabled=true;msg.textContent="Sending…";
      const {error}=await sb.auth.resetPasswordForEmail(v,{redirectTo:location.origin+location.pathname});
      reset.disabled=false;msg.textContent=error?(/rate|429|too many/i.test(error.message)?"Too many emails sent this hour. Try again in an hour.":"Couldn't send it: "+error.message):"Check your email and tap the link. It brings you back here to pick a password.";
    }});
    gate(title,intro,form,el("div",{class:"toolbar"},sw,reset));paint();email.focus();
  }
  function setupScreen(){gate(el("h1",{text:"Almost ready"}),el("p",{class:"note",text:"The CRM website is up, but it isn't connected to its database yet."}))}
  async function start(){
    const cfg=window.MH_CONFIG||{};
    if(!cfg.supabaseUrl||!cfg.supabaseAnonKey||!window.supabase){setupScreen();return}
    if(!sb){sb=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey,{auth:{flowType:"pkce",detectSessionInUrl:true,persistSession:true}});
      sb.auth.onAuthStateChange(ev=>{if(ev==="PASSWORD_RECOVERY")setTimeout(()=>passwordModal("You're signed in from the email link. Pick your password now."),300)})}
    const {data:{session}}=await sb.auth.getSession();
    if(location.search.includes("code="))history.replaceState(null,"",location.pathname+location.hash);
    if(!session){signInScreen();return}
    const {data:allowed,error}=await sb.rpc("is_allowed");
    if(error||!allowed){await sb.auth.signOut();signInScreen("That email isn't on the team list yet. Ask Cody to add it in Supabase, then sign in again.");return}
    if(started)return;started=true;
    $("topbar").hidden=false;
    const em=(session.user.email||"").toLowerCase();
    try{if(!localStorage.getItem("mh-me")){me=/oj|oliver/.test(em)?"OJ":"Cody";paintMe()}}catch(e){}
    render();await loadAll();listen();
    setInterval(()=>{if(!typing()&&$("modal").hidden)paintBadge()},60000);
  }
  $("signOutBtn").addEventListener("click",async()=>{await sb.auth.signOut();location.reload()});
  // ---------- Phone app: install + offline ----------
  if("serviceWorker" in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));
  let deferredInstall=null;
  window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferredInstall=e;showInstallBar()});
  const standalone=()=>window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;
  function showInstallBar(){
    if(standalone())return;try{if(localStorage.getItem("mh-install-dismissed"))return}catch(e){}
    if(document.querySelector(".installbar"))return;
    const ios=/iphone|ipad|ipod/i.test(navigator.userAgent);const mobile=/iphone|ipad|ipod|android/i.test(navigator.userAgent);
    if(!deferredInstall&&!(ios||mobile))return;
    const bar=el("div",{class:"installbar",role:"region","aria-label":"Install the app"},el("img",{src:"icons/icon-192.png",alt:""}),
      el("p",{},el("b",{text:"Put More Hands on your phone"}),deferredInstall?"Install it as an app: own icon, full screen, notifications.":ios?"In Safari tap Share, then Add to Home Screen.":"Open your browser menu, then Install app or Add to Home screen."),
      el("div",{class:"toolbar"},deferredInstall?el("button",{type:"button",text:"Install",onclick:async()=>{deferredInstall.prompt();await deferredInstall.userChoice.catch(()=>{});deferredInstall=null;bar.remove()}}):null,
        el("button",{type:"button",class:"x","aria-label":"Not now",text:"✕",onclick:()=>{try{localStorage.setItem("mh-install-dismissed","1")}catch(e){}bar.remove()}})));
    document.body.appendChild(bar);
  }
  setTimeout(showInstallBar,2500);

  start().catch(e=>{app.replaceChildren(el("p",{class:"note",text:"Something went wrong loading the CRM: "+(e&&e.message||e)}))});
})();
