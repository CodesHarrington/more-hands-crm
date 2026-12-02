(function(){
  "use strict";
  const PIPES={
    Sales:{stages:["New","Contacted","Follow-up","Replied","Audit booked","Audit held","Quoted","Won","Not now","Lost"],closed:["Won","Not now","Lost"]},
    Partners:{stages:["Prospect","Contacted","Meeting","Active partner","Not interested"],closed:["Not interested"]},
    Clients:{stages:["Onboarding","Building","Live","Paused","Ended"],closed:["Ended"]}
  };
  const pipeOf=l=>PIPES[l.pipeline]?l.pipeline:"Sales";
  const isClosed=l=>PIPES[pipeOf(l)].closed.includes(l.status);
  const $=id=>document.getElementById(id);
  const app=$("app");
  let sb=null,leads=[],loaded=false,loadNote="Loading…";
  let pipeline="Sales",owner="All",search="",sortKey="next",sortDir=1;
  let me="Cody";try{me=localStorage.getItem("mh-me")||"Cody"}catch(e){}

  // DOM helper: text is always set as text, never as HTML
  function el(tag,props,...kids){const n=document.createElement(tag);if(props)for(const k in props){const v=props[k];if(v==null||v===false)continue;if(k==="class")n.className=v;else if(k==="text")n.textContent=v;else if(k.startsWith("on"))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?"":v)}kids.flat().forEach(c=>{if(c==null||c===false)return;n.appendChild(typeof c==="string"?document.createTextNode(c):c)});return n}
  const ymd=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  const today=()=>ymd(new Date());
  const addDays=n=>{const d=new Date();d.setDate(d.getDate()+n);return ymd(d)};
  const fmt=iso=>{if(!iso)return"";const p=String(iso).split("-").map(Number);if(p.length<3||!p[0])return iso;return new Date(p[0],p[1]-1,p[2]).toLocaleDateString("en-AU",{weekday:"short",day:"numeric",month:"short"})};
  const dueState=l=>{if(isClosed(l)||!l.nextDate)return"";const t=today();return l.nextDate<t?"late":l.nextDate===t?"due":""};
  const money=n=>{n=Number(n)||0;return n?"$"+n.toLocaleString("en-AU"):""};
  const people=l=>Array.isArray(l.people)&&l.people.length?l.people:(l.contact||l.phone||l.email?[{name:l.contact||"",role:l.role||"",phone:l.phone||"",email:l.email||""}]:[]);
  const primary=list=>{const p=list[0]||{};return{contact:p.name||"",role:p.role||"",phone:p.phone||"",email:p.email||""}};
  const safeUrl=u=>{u=(u||"").trim();if(!u)return"";if(!/^https?:\/\//i.test(u))u="https://"+u;return /^https:\/\//i.test(u)?u:""};
  function toast(msg){const t=$("toast");t.textContent=msg;t.hidden=false;clearTimeout(toast._t);toast._t=setTimeout(()=>t.hidden=true,2400)}
  function copyBtn(text){return el("button",{type:"button",class:"copy",text:"Copy",onclick:e=>{e.stopPropagation();try{navigator.clipboard.writeText(text).then(()=>toast("Copied"),()=>toast(text))}catch(x){toast(text)}}})}
  function matchesSearch(l){if(!search)return true;const s=search.toLowerCase();return [l.business,l.area,l.industry,l.why,...people(l).map(p=>p.name+" "+p.email+" "+p.phone)].join(" ").toLowerCase().includes(s)}
  const matchesOwner=l=>owner==="All"||l.owner===owner;

  // ---------- Data (Supabase table "leads": id text, data jsonb, updated_at) ----------
  function upsertLocal(id,data){const i=leads.findIndex(l=>l.id===id);const row=Object.assign({id},data);if(i>=0)leads[i]=row;else leads.push(row)}
  async function save(id,patch){
    const cur=leads.find(l=>l.id===id);if(!cur){toast("That record has gone.");return false}
    const data=Object.assign({},cur,patch,{updatedAt:new Date().toISOString()});delete data.id;
    const {error}=await sb.from("leads").update({data,updated_at:new Date().toISOString()}).eq("id",id);
    if(error){toast("Couldn't save: "+error.message);return false}
    upsertLocal(id,data);render();return true;
  }
  async function createDoc(id,data){
    const {error}=await sb.from("leads").insert({id,data,updated_at:new Date().toISOString()});
    if(error)throw error;upsertLocal(id,data);
  }
  async function removeDoc(id){
    const {error}=await sb.from("leads").delete().eq("id",id);
    if(error)throw error;leads=leads.filter(l=>l.id!==id);
  }
  async function loadAll(){
    const {data,error}=await sb.from("leads").select("id,data").limit(5000);
    if(error){loadNote="Couldn't load the CRM: "+error.message;loaded=false;render();return}
    leads=(data||[]).map(r=>Object.assign({id:r.id},r.data||{}));loaded=true;render();
  }
  function listen(){
    sb.channel("leads-live").on("postgres_changes",{event:"*",schema:"public",table:"leads"},p=>{
      if(p.eventType==="DELETE"){const id=p.old&&p.old.id;leads=leads.filter(l=>l.id!==id)}
      else if(p.new&&p.new.id)upsertLocal(p.new.id,p.new.data||{});
      const a=document.activeElement;const typing=a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&a.id!=="searchBox";
      if(typing){render._pending=true;return}
      render();
    }).subscribe();
    document.addEventListener("focusout",()=>{if(render._pending){setTimeout(()=>{const a=document.activeElement;if(!a||!/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)){render._pending=false;render()}},50)}});
  }

  const line=(type,text)=>today()+" · "+me+" · "+type+": "+String(text).replace(/\n+/g," ");
  async function moveStage(l,stage,pipe){
    pipe=pipe||pipeOf(l);
    if(l.status===stage&&pipeOf(l)===pipe)return;
    const label=(pipe!==pipeOf(l)?pipeOf(l)+" "+l.status+" → "+pipe+" "+stage:l.status+" → "+stage);
    if(await save(l.id,{pipeline:pipe,status:stage,lastTouch:today(),notes:line("Stage",label)+(l.notes?"\n"+l.notes:"")}))toast(l.business+": "+stage);
  }
  const logActivity=(l,type,text)=>save(l.id,{lastTouch:today(),notes:line(type,text)+(l.notes?"\n"+l.notes:"")});

  // ---------- Routing ----------
  function route(){
    const h=(location.hash||"").replace(/^#/,"");
    document.querySelectorAll("nav a").forEach(a=>a.setAttribute("aria-current",(h||"pipeline")===a.dataset.view?"page":"false"));
    render();
  }
  addEventListener("hashchange",()=>{route();scrollTo(0,0)});
  function render(){
    if(!sb)return;
    const h=(location.hash||"").replace(/^#/,"")||"pipeline";
    app.replaceChildren();
    if(!loaded){app.appendChild(el("p",{class:"note",text:loadNote}));return}
    if(h.startsWith("r-"))return renderRecord(h.slice(2));
    if(h==="companies")return renderCompanies();
    if(h==="people")return renderPeople();
    if(h==="tasks")return renderTasks();
    return renderPipeline();
  }
  const open=id=>{location.hash="r-"+id};

  function filterBar(withPipes){
    const bar=el("div",{class:"toolbar"});
    if(withPipes)Object.keys(PIPES).forEach(p=>bar.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(p===pipeline),text:p,onclick:()=>{pipeline=p;render()}})));
    ["All","Cody","OJ"].forEach(o=>bar.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(o===owner),text:o==="All"?"Everyone":o,onclick:()=>{owner=o;render()}})));
    const s=el("input",{class:"search",type:"search",placeholder:"Search companies, people, area",value:search,"aria-label":"Search",id:"searchBox"});
    s.addEventListener("input",()=>{search=s.value;const pos=s.selectionStart;render();const n=$("searchBox");if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(e){}}});
    bar.appendChild(s);return bar;
  }
  function statsBar(){
    const sales=leads.filter(l=>pipeOf(l)==="Sales");
    const st=el("div",{class:"stats"});
    const add=(n,label,c)=>st.appendChild(el("span",{class:"stat "+(c||"")},el("b",{text:String(n)}),label));
    add(leads.filter(l=>dueState(l)==="late").length,"overdue","late");
    add(leads.filter(l=>dueState(l)==="due").length,"due today","due");
    add(sales.filter(l=>!isClosed(l)).length,"open deals");
    add(sales.filter(l=>l.status==="Audit booked").length,"audits booked");
    add(leads.filter(l=>pipeOf(l)==="Clients"&&!isClosed(l)).length,"clients","won");
    return st;
  }
  const emptyState=()=>el("div",{class:"empty"},el("h2",{text:"Nothing here yet"}),el("p",{class:"note",text:"Add a company with New. The Lead Finder agent adds new businesses on Monday, Wednesday and Friday mornings."}));

  function renderPipeline(){
    app.append(el("div",{class:"rec-head"},el("h1",{text:pipeline+" pipeline"}),statsBar()),filterBar(true));
    const P=PIPES[pipeline];
    const rows=leads.filter(l=>pipeOf(l)===pipeline&&matchesOwner(l)&&matchesSearch(l));
    const cols=el("div",{class:"cols"});
    P.stages.forEach(stage=>{
      const items=rows.filter(l=>(P.stages.includes(l.status)?l.status:P.stages[0])===stage).sort((a,b)=>(a.nextDate||"9999").localeCompare(b.nextDate||"9999"));
      const total=items.reduce((s,l)=>s+(Number(l.value)||0),0);
      const col=el("section",{class:"col","aria-label":stage},el("div",{class:"colhead"},el("b",{text:stage}),el("span",{text:items.length+(total?" · "+money(total):"")})));
      col.addEventListener("dragover",e=>{e.preventDefault();col.classList.add("over")});
      col.addEventListener("dragleave",()=>col.classList.remove("over"));
      col.addEventListener("drop",e=>{e.preventDefault();col.classList.remove("over");const id=e.dataTransfer.getData("text/plain");const l=leads.find(x=>x.id===id);if(l)moveStage(l,stage,pipeline)});
      items.forEach(l=>{
        const p=people(l)[0];const d=dueState(l);
        const c=el("button",{type:"button",class:"card",draggable:"true",onclick:()=>open(l.id)},
          el("div",{class:"t",text:l.business||"Unnamed"}),
          el("div",{class:"s",text:[p&&p.name,l.industry,l.area].filter(Boolean).join(" · ")}),
          el("div",{class:"f"},
            l.nextDate&&!isClosed(l)?el("span",{class:"when "+d,text:d==="late"?"Overdue":d==="due"?"Today":fmt(l.nextDate)}):null,
            l.value?el("span",{class:"money",text:money(l.value)+(l.monthly?" + "+money(l.monthly)+"/mo":"")}):null,
            l.rating==="HOT"?el("span",{class:"hot",text:"HOT"}):null,
            l.owner?el("span",{class:"who",text:l.owner}):null));
        c.addEventListener("dragstart",e=>e.dataTransfer.setData("text/plain",l.id));
        col.appendChild(c);
      });
      cols.appendChild(col);
    });
    app.appendChild(el("div",{class:"board"},cols));
    if(!leads.length)app.appendChild(emptyState());
    else app.appendChild(el("p",{class:"note",text:"Drag cards between columns on a computer, or open a card to change its stage."}));
  }

  function renderCompanies(){
    app.append(el("h1",{text:"Companies"}),filterBar(false));
    if(!leads.length){app.appendChild(emptyState());return}
    const rows=leads.filter(l=>matchesOwner(l)&&matchesSearch(l));
    const cols=[["business","Company"],["pipeline","Pipeline"],["status","Stage"],["owner","Owner"],["area","Area"],["industry","Industry"],["next","Next step"],["lastTouch","Last touch"]];
    const key=l=>sortKey==="next"?(isClosed(l)?"z":"")+(l.nextDate||"9999"):sortKey==="pipeline"?pipeOf(l):String(l[sortKey]||"").toLowerCase();
    rows.sort((a,b)=>key(a)<key(b)?-sortDir:key(a)>key(b)?sortDir:0);
    const sortBy=k=>{sortDir=sortKey===k?-sortDir:1;sortKey=k;render()};
    const thead=el("tr",{},cols.map(([k,t])=>el("th",{scope:"col",tabindex:"0",text:t+(sortKey===k?(sortDir>0?" ↑":" ↓"):""),onclick:()=>sortBy(k),onkeydown:e=>{if(e.key==="Enter")sortBy(k)}})));
    const tb=el("tbody");
    rows.forEach(l=>{const d=dueState(l);tb.appendChild(el("tr",{tabindex:"0",onclick:()=>open(l.id),onkeydown:e=>{if(e.key==="Enter")open(l.id)}},
      el("td",{},el("b",{text:l.business||"Unnamed"})),el("td",{text:pipeOf(l)}),
      el("td",{},el("span",{class:"pill"+(l.status==="Won"||l.status==="Live"?" won":isClosed(l)?" closed":""),text:l.status||""})),
      el("td",{text:l.owner||""}),el("td",{text:l.area||""}),el("td",{text:l.industry||""}),
      el("td",{},l.nextDate&&!isClosed(l)?el("span",{class:"when "+d,text:fmt(l.nextDate)}):null," ",l.next||""),
      el("td",{text:fmt(l.lastTouch)})))});
    app.appendChild(el("div",{class:"tablewrap"},el("table",{},el("thead",{},thead),tb)));
    app.appendChild(el("p",{class:"note",text:rows.length+" of "+leads.length+" companies"}));
  }

  function renderPeople(){
    app.append(el("h1",{text:"People"}),filterBar(false));
    const rows=[];leads.filter(matchesOwner).forEach(l=>people(l).forEach(p=>rows.push({p,l})));
    const s=search.toLowerCase();
    const shown=rows.filter(({p,l})=>!s||[p.name,p.role,p.email,p.phone,l.business].join(" ").toLowerCase().includes(s)).sort((a,b)=>(a.p.name||"").localeCompare(b.p.name||""));
    if(!shown.length){app.appendChild(leads.length?el("p",{class:"note",text:"No people match."}):emptyState());return}
    const tb=el("tbody");
    shown.forEach(({p,l})=>tb.appendChild(el("tr",{tabindex:"0",onclick:()=>open(l.id),onkeydown:e=>{if(e.key==="Enter")open(l.id)}},
      el("td",{},el("b",{text:p.name||"(no name)"})),el("td",{text:p.role||""}),el("td",{text:l.business||""}),
      el("td",{},p.phone?el("span",{text:p.phone}):null,p.phone?copyBtn(p.phone):null),
      el("td",{},p.email?el("span",{text:p.email}):null,p.email?copyBtn(p.email):null),
      el("td",{},el("span",{class:"pill",text:l.status||""})))));
    app.appendChild(el("div",{class:"tablewrap"},el("table",{},el("thead",{},el("tr",{},["Name","Role","Company","Phone","Email","Stage"].map(t=>el("th",{scope:"col",text:t})))),tb)));
  }

  function renderTasks(){
    app.append(el("h1",{text:"Tasks"}),filterBar(false));
    const open_=leads.filter(l=>!isClosed(l)&&matchesOwner(l)&&matchesSearch(l));
    const t=today(),wk=addDays(7);
    const groups=[["Overdue",open_.filter(l=>l.nextDate&&l.nextDate<t)],["Today",open_.filter(l=>l.nextDate===t)],["Next 7 days",open_.filter(l=>l.nextDate>t&&l.nextDate<=wk)],["Later",open_.filter(l=>l.nextDate>wk)],["No next step",open_.filter(l=>!l.nextDate)]];
    let any=false;
    groups.forEach(([name,list])=>{if(!list.length)return;any=true;
      list.sort((a,b)=>(a.nextDate||"").localeCompare(b.nextDate||""));
      const g=el("section",{class:"group"},el("h2",{text:name+" ("+list.length+")"}));
      list.forEach(l=>{const d=dueState(l);g.appendChild(el("button",{type:"button",class:"task",onclick:()=>open(l.id)},
        el("span",{class:"when "+d,text:l.nextDate?fmt(l.nextDate):"Set one"}),
        el("span",{class:"t"},el("b",{text:l.business||"Unnamed"}),"  ",l.next||"No next step"),
        el("span",{class:"who",text:l.owner||""})))});
      app.appendChild(g)});
    if(!any)app.appendChild(leads.length?el("p",{class:"note",text:"Nothing to chase. Nice."}):emptyState());
  }

  function parseLines(notes){return String(notes||"").split("\n").filter(Boolean).map(s=>{const p=s.split(" · ");let date=p[0],who="",type="Note",text="";
    if(p.length>=3){who=p[1];text=p.slice(2).join(" · ")}else{text=p.slice(1).join(" · ");const m=text.match(/^([^:]{1,40}):\s*(.*)$/);if(m&&!/^(Status|Call|Email|Meeting|Note|Stage)$/.test(m[1])){who=m[1];text=m[2]}}
    const m2=text.match(/^(Call|Email|Meeting|Note|Stage|Status):\s*([\s\S]*)$/);if(m2){type=m2[1]==="Status"?"Stage":m2[1];text=m2[2]}
    return{date,who,type,text}})}

  function renderRecord(id){
    const l=leads.find(x=>x.id===id);
    if(!l){app.append(el("p",{class:"crumb"},el("a",{href:"#companies",text:"← Companies"})),el("p",{class:"note",text:"This record isn't here. It may have been deleted."}));return}
    const pipe=pipeOf(l),P=PIPES[pipe];
    app.appendChild(el("p",{class:"crumb"},el("a",{href:"#pipeline",text:"← Pipeline"})," · ",el("a",{href:"#companies",text:"Companies"})));
    const pipeSel=el("select",{id:"r-pipe","aria-label":"Pipeline"},Object.keys(PIPES).map(p=>el("option",{value:p,text:p,selected:p===pipe})));
    const stageSel=el("select",{id:"r-stage","aria-label":"Stage"},P.stages.map(s=>el("option",{value:s,text:s,selected:s===l.status})));
    pipeSel.addEventListener("change",()=>moveStage(l,PIPES[pipeSel.value].stages[0],pipeSel.value));
    stageSel.addEventListener("change",()=>moveStage(l,stageSel.value,pipe));
    const ownSel=el("select",{id:"r-owner","aria-label":"Owner"},["Cody","OJ"].map(o=>el("option",{text:o,selected:o===l.owner})));
    ownSel.addEventListener("change",async()=>{if(await save(l.id,{owner:ownSel.value}))toast("Owner: "+ownSel.value)});
    const site=safeUrl(l.website);
    app.appendChild(el("div",{class:"rec-head"},
      el("div",{},el("h1",{text:l.business||"Unnamed"}),el("div",{class:"sub"},[l.industry,l.area].filter(Boolean).join(" · ")||"No details yet",site?" · ":"",site?el("a",{class:"link",href:site,target:"_blank",rel:"noopener",text:l.website}):null)),
      el("div",{class:"rec-controls"},el("label",{},"Pipeline",pipeSel),el("label",{},"Stage",stageSel),el("label",{},"Owner",ownSel),
        pipe==="Sales"&&l.status==="Won"?el("button",{type:"button",class:"btn",text:"Start as client",onclick:()=>moveStage(l,"Onboarding","Clients")}):null)));
    const grid=el("div",{class:"rec"});
    const f=(k,label,ph,type)=>type==="area"?el("label",{},label,el("textarea",{id:"a-"+k,placeholder:ph||""},l[k]||"")):el("label",{},label,el("input",{id:"a-"+k,placeholder:ph||"",value:l[k]==null?"":String(l[k]),type:type||"text"}));
    const about=el("section",{class:"panel"},el("h3",{text:"ABOUT"}),
      f("business","Company"),el("div",{class:"two"},f("industry","Industry"),f("area","Area")),f("website","Website","https://"),
      el("div",{class:"two"},f("phone","Main phone","","tel"),f("email","Main email","","email")),
      el("div",{class:"two"},el("label",{},"Source",el("select",{id:"a-source"},["Lead Finder","Network","Referral","Website","Meta ad","Event","Inbound","Other"].map(o=>el("option",{text:o,selected:o===l.source})))),
        el("label",{},"Rating",el("select",{id:"a-rating"},["","HOT","WARM","COLD"].map(o=>el("option",{value:o,text:o||"Not rated",selected:o===(l.rating||"")}))))),
      el("div",{class:"two"},f("value","Setup value $","","number"),f("monthly","Monthly $","","number")),
      f("why","Why they fit / their pain","","area"),f("sample","Free sample",""),
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn primary",text:"Save details",onclick:async()=>{
        const g=k=>$("a-"+k).value.trim();
        const body={business:g("business")||l.business,industry:g("industry"),area:g("area"),website:g("website"),phone:g("phone"),email:g("email"),source:$("a-source").value,rating:$("a-rating").value,value:Number(g("value"))||0,monthly:Number(g("monthly"))||0,why:g("why"),sample:g("sample")};
        if(await save(l.id,body))toast("Saved")}}),
        el("button",{type:"button",class:"btn",text:"Delete",onclick:async e=>{const b=e.currentTarget;if(b.dataset.sure!=="1"){b.dataset.sure="1";b.textContent="Tap again to delete";return}try{await removeDoc(l.id);location.hash="companies";toast("Deleted")}catch(x){toast("Couldn't delete: "+(x.message||"try again"))}}})));
    const plist=people(l);
    const ppl=el("section",{class:"panel"},el("h3",{text:"PEOPLE ("+plist.length+")"}));
    plist.forEach((p,i)=>ppl.appendChild(el("div",{class:"person"},el("div",{class:"n",text:p.name||"(no name)"}),p.role?el("div",{class:"r",text:p.role}):null,
      p.phone?el("div",{class:"c"},p.phone,copyBtn(p.phone)):null,p.email?el("div",{class:"c"},p.email,copyBtn(p.email)):null,
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn small",text:"Remove",onclick:async()=>{const next=plist.filter((_,j)=>j!==i);await save(l.id,Object.assign({people:next},primary(next)))}})))));
    const pn=el("input",{id:"p-name",placeholder:"Name"}),pr=el("input",{id:"p-role",placeholder:"Role"}),pp=el("input",{id:"p-phone",placeholder:"Phone",type:"tel"}),pe=el("input",{id:"p-email",placeholder:"Email",type:"email"});
    ppl.appendChild(el("details",{},el("summary",{text:"Add a person"}),el("div",{class:"two",style:"margin-top:8px"},pn,pr,pp,pe),
      el("button",{type:"button",class:"btn small",style:"margin-top:8px",text:"Add person",onclick:async()=>{if(!pn.value.trim()){pn.focus();return}const next=plist.concat([{name:pn.value.trim(),role:pr.value.trim(),phone:pp.value.trim(),email:pe.value.trim()}]);if(await save(l.id,Object.assign({people:next},primary(next))))toast("Added "+pn.value.trim())}})));
    const left=el("div",{style:"display:grid;gap:14px;min-width:0"},about,ppl);
    let type="Note";
    const tabs=el("div",{class:"tabs",role:"group","aria-label":"Activity type"});
    ["Note","Call","Email","Meeting"].forEach(t=>tabs.appendChild(el("button",{type:"button",class:"chip","aria-pressed":String(t===type),text:t,onclick:()=>{type=t;tabs.querySelectorAll(".chip").forEach(c=>c.setAttribute("aria-pressed",String(c.textContent===t)))}})));
    const txt=el("textarea",{id:"act-text",placeholder:"What happened? e.g. Spoke to Dave, keen on the morning brief, call back Thursday"});
    const tl=el("div",{class:"tl"});
    const lines=parseLines(l.notes);
    if(!lines.length)tl.appendChild(el("p",{class:"note",text:"No activity yet. Log a call, email or note above."}));
    lines.forEach(ev=>tl.appendChild(el("div",{class:"ev"},el("div",{class:"dot "+ev.type,text:ev.type[0]}),
      el("div",{},el("div",{class:"h"},el("b",{text:ev.type}),"  ",fmt(ev.date)||ev.date,ev.who?" · "+ev.who:""),el("div",{class:"x",text:ev.text})))));
    const mid=el("section",{class:"panel"},el("h3",{text:"ACTIVITY"}),tabs,txt,
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn primary",text:"Log activity",onclick:async()=>{const v=txt.value.trim();if(!v){txt.focus();return}if(await logActivity(l,type,v))toast(type+" logged")}})),tl);
    const nx=el("input",{id:"n-next",value:l.next||"",placeholder:"Call back, send quote, book audit"});
    const nd=el("input",{id:"n-date",type:"date",value:l.nextDate||""});
    const quick=el("div",{class:"toolbar"},[["Tomorrow",1],["In 3 days",3],["Next week",7]].map(([t,n])=>el("button",{type:"button",class:"btn small",text:t,onclick:()=>{nd.value=addDays(n)}})));
    const d=dueState(l);
    const side=el("section",{class:"panel side"},el("h3",{text:"NEXT STEP"}),
      l.nextDate&&!isClosed(l)?el("div",{},el("span",{class:"when "+d,text:d==="late"?"Overdue since "+fmt(l.nextDate):d==="due"?"Due today":fmt(l.nextDate)})):null,
      el("label",{},"What",nx),el("label",{},"When",nd),quick,
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn primary",text:"Save next step",onclick:async()=>{if(await save(l.id,{next:nx.value.trim(),nextDate:nd.value}))toast("Next step saved")}}),
        l.next?el("button",{type:"button",class:"btn",text:"Mark done",onclick:async()=>{if(await save(l.id,{next:"",nextDate:"",lastTouch:today(),notes:line("Note","Done: "+l.next)+(l.notes?"\n"+l.notes:"")}))toast("Done")}}):null),
      el("p",{class:"note",text:"Added "+(l.createdAt?fmt(String(l.createdAt).slice(0,10)):"")+(l.addedBy?" by "+l.addedBy:"")+(l.lastTouch?" · last touch "+fmt(l.lastTouch):"")}));
    grid.append(left,mid,side);app.appendChild(grid);
  }

  // ---------- New company ----------
  function closeModal(){$("modal").hidden=true;$("scrim").hidden=true}
  $("scrim").addEventListener("click",closeModal);
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("modal").hidden)closeModal()});
  $("newBtn").addEventListener("click",()=>{
    const m=$("modal");m.replaceChildren();
    const pipeSel=el("select",{id:"m-pipe"},Object.keys(PIPES).map(p=>el("option",{text:p,selected:p===pipeline})));
    const stageSel=el("select",{id:"m-stage"});
    const fill=()=>stageSel.replaceChildren(...PIPES[pipeSel.value].stages.map(s=>el("option",{text:s})));fill();pipeSel.addEventListener("change",fill);
    const inp=(id,ph,type)=>el("input",{id,placeholder:ph||"",type:type||"text"});
    const biz=inp("m-biz","Coastline Electrical");
    const msg=el("p",{class:"status"});
    m.append(el("h2",{id:"modalTitle",text:"New company"}),el("label",{},"Company",biz),
      el("div",{class:"two"},el("label",{},"Pipeline",pipeSel),el("label",{},"Stage",stageSel)),
      el("div",{class:"two"},el("label",{},"Contact name",inp("m-name")),el("label",{},"Role",inp("m-role","Owner"))),
      el("div",{class:"two"},el("label",{},"Phone",inp("m-phone","","tel")),el("label",{},"Email",inp("m-email","","email"))),
      el("div",{class:"two"},el("label",{},"Industry",inp("m-ind","Electrician")),el("label",{},"Area",inp("m-area","Gold Coast"))),
      el("div",{class:"two"},el("label",{},"Owner",el("select",{id:"m-owner"},["Cody","OJ"].map(o=>el("option",{text:o,selected:o===me})))),
        el("label",{},"Source",el("select",{id:"m-source"},["Network","Referral","Website","Lead Finder","Meta ad","Event","Inbound","Other"].map(o=>el("option",{text:o}))))),
      msg,el("div",{class:"toolbar"},el("button",{type:"button",class:"btn",text:"Cancel",onclick:closeModal}),
        el("button",{type:"button",class:"btn primary",text:"Create",onclick:async()=>{
          const name=biz.value.trim();if(!name){msg.textContent="Add the company name.";biz.focus();return}
          const v=k=>$(k).value.trim();const now=new Date().toISOString();
          const ppl=v("m-name")||v("m-phone")||v("m-email")?[{name:v("m-name"),role:v("m-role"),phone:v("m-phone"),email:v("m-email")}]:[];
          let slug=name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,80)||"company";
          if(leads.some(l=>l.id===slug))slug+="-"+Date.now().toString(36);
          const body=Object.assign({business:name,pipeline:pipeSel.value,status:stageSel.value,owner:$("m-owner").value,source:$("m-source").value,industry:v("m-ind"),area:v("m-area"),people:ppl,rating:"",next:"",nextDate:"",why:"",sample:"",value:0,monthly:0,createdAt:now,updatedAt:now,lastTouch:today(),addedBy:me,notes:line("Note","Created")},primary(ppl));
          try{await createDoc(slug,body);closeModal();location.hash="r-"+slug;render()}catch(e){msg.textContent="Couldn't create: "+(e.message||"try again")}
        }})));
    $("scrim").hidden=false;m.hidden=false;biz.focus();
  });

  function paintMe(){document.querySelectorAll("#meSeg button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.me===me)))}
  document.querySelectorAll("#meSeg button").forEach(b=>b.addEventListener("click",()=>{me=b.dataset.me;try{localStorage.setItem("mh-me",me)}catch(e){}paintMe()}));
  paintMe();

  // ---------- Sign-in ----------
  function gate(...kids){$("topbar").hidden=true;app.replaceChildren(el("div",{class:"gate"},el("section",{class:"panel"},el("div",{class:"brand"},el("i",{"aria-hidden":"true"}),"More Hands CRM"),...kids)))}
  function signInScreen(note,firstTime){
    let mode=firstTime?"create":"signin";
    const email=el("input",{id:"login-email",type:"email",autocomplete:"username",placeholder:"you@morehands.com.au"});
    const pass=el("input",{id:"login-pass",type:"password",autocomplete:"current-password",placeholder:"At least 8 characters"});
    const pass2=el("input",{id:"login-pass2",type:"password",autocomplete:"new-password",placeholder:"Type it again"});
    const pass2Label=el("label",{},"Password again",pass2);
    const msg=el("p",{class:"status",text:note||""});
    const btn=el("button",{type:"submit",class:"btn primary"});
    const title=el("h1");const intro=el("p",{class:"note"});
    const sw=el("button",{type:"button",class:"btn small"});
    function paint(){
      const c=mode==="create";
      title.textContent=c?"Set your password":"Sign in";
      intro.textContent=c?"First time here? Pick a password for the CRM. Only emails on the team list get in.":"For Cody and OJ only.";
      btn.textContent=c?"Create my password":"Sign in";
      sw.textContent=c?"I already have a password":"First time? Set your password";
      pass.setAttribute("autocomplete",c?"new-password":"current-password");
      pass2Label.hidden=!c;msg.textContent="";
    }
    sw.addEventListener("click",()=>{mode=mode==="create"?"signin":"create";paint();email.focus()});
    const form=el("form",{style:"display:grid;gap:10px"},el("label",{},"Your email",email),el("label",{},"Password",pass),pass2Label,btn,msg);
    form.addEventListener("submit",async e=>{e.preventDefault();
      const v=email.value.trim(),p=pass.value;
      if(!v){email.focus();return}
      if(p.length<8){msg.textContent="Use at least 8 characters.";pass.focus();return}
      if(mode==="create"&&p!==pass2.value){msg.textContent="The two passwords don't match.";pass2.focus();return}
      btn.disabled=true;msg.textContent=mode==="create"?"Setting up…":"Signing in…";
      let res;
      if(mode==="create"){
        res=await sb.auth.signUp({email:v,password:p});
        if(!res.error&&!res.data.session)res=await sb.auth.signInWithPassword({email:v,password:p});
      }else res=await sb.auth.signInWithPassword({email:v,password:p});
      btn.disabled=false;
      if(res.error){
        const m=res.error.message||"";
        msg.textContent=/already registered|already exists/i.test(m)?"You've already set a password. Tap \"I already have a password\" and sign in."
          :/invalid login/i.test(m)&&mode==="create"?"This email was already set up (maybe with an emailed link). Tap \"Email me a link to set my password\" below."
          :/invalid login/i.test(m)?"That email and password don't match. First time? Tap \"First time? Set your password\"."
          :/not confirmed/i.test(m)?"This account still needs confirming. Ask Cody to switch off email confirmation in Supabase."
          :"Couldn't sign in: "+m;
        return;
      }
      start();
    });
    const reset=el("button",{type:"button",class:"btn small",text:"Email me a link to set my password",onclick:async()=>{
      const v=email.value.trim();if(!v){msg.textContent="Type your email first.";email.focus();return}
      reset.disabled=true;msg.textContent="Sending…";
      const {error}=await sb.auth.resetPasswordForEmail(v,{redirectTo:location.origin+location.pathname});
      reset.disabled=false;
      msg.textContent=error?(/rate|429|too many/i.test(error.message)?"Too many emails sent this hour. Try again in an hour.":"Couldn't send it: "+error.message):"Check your email and tap the link. It brings you back here to pick a password.";
    }});
    gate(title,intro,form,el("div",{class:"toolbar"},sw,reset));paint();email.focus();
  }

  // Set or change your password while signed in (also opens after a "set my password" email link)
  function passwordModal(intro){
    const m=$("modal");m.replaceChildren();
    const p1=el("input",{id:"pw1",type:"password",autocomplete:"new-password",placeholder:"At least 8 characters"});
    const p2=el("input",{id:"pw2",type:"password",autocomplete:"new-password",placeholder:"Type it again"});
    const msg=el("p",{class:"status"});
    m.append(el("h2",{id:"modalTitle",text:"Set your password"}),el("p",{class:"note",text:intro||"Pick the password you'll use to sign in from now on."}),
      el("label",{},"New password",p1),el("label",{},"Password again",p2),msg,
      el("div",{class:"toolbar"},el("button",{type:"button",class:"btn",text:"Cancel",onclick:closeModal}),
        el("button",{type:"button",class:"btn primary",text:"Save password",onclick:async()=>{
          if(p1.value.length<8){msg.textContent="Use at least 8 characters.";p1.focus();return}
          if(p1.value!==p2.value){msg.textContent="The two passwords don't match.";p2.focus();return}
          msg.textContent="Saving…";
          const {error}=await sb.auth.updateUser({password:p1.value});
          if(error){msg.textContent="Couldn't save: "+error.message;return}
          closeModal();toast("Password saved. Use it next time you sign in.");
        }})));
    $("scrim").hidden=false;m.hidden=false;p1.focus();
  }
  $("passBtn").addEventListener("click",()=>passwordModal());
  function setupScreen(){
    gate(el("h1",{text:"Almost ready"}),el("p",{class:"note",text:"The CRM website is up, but it isn't connected to its database yet. Cody's setting that up. Once it's done, this page becomes the sign-in screen."}));
  }
  let started=false;
  async function start(){
    const cfg=window.MH_CONFIG||{};
    if(!cfg.supabaseUrl||!cfg.supabaseAnonKey||!window.supabase){setupScreen();return}
    if(!sb){
      sb=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey,{auth:{flowType:"pkce",detectSessionInUrl:true,persistSession:true}});
      sb.auth.onAuthStateChange(ev=>{if(ev==="PASSWORD_RECOVERY")setTimeout(()=>passwordModal("You're signed in from the email link. Pick your password now."),300)});
    }
    const {data:{session}}=await sb.auth.getSession();
    if(location.search.includes("code="))history.replaceState(null,"",location.pathname+location.hash);
    if(!session){signInScreen();return}
    const {data:allowed,error}=await sb.rpc("is_allowed");
    if(error||!allowed){await sb.auth.signOut();signInScreen("That email isn't on the team list yet. Ask Cody to add it in Supabase, then sign in again.");return}
    if(started)return;started=true;
    $("topbar").hidden=false;
    const em=(session.user.email||"").toLowerCase();
    try{if(!localStorage.getItem("mh-me")){me=/oj|oliver/.test(em)?"OJ":"Cody";paintMe()}}catch(e){}
    route();await loadAll();listen();
  }
  $("signOutBtn").addEventListener("click",async()=>{await sb.auth.signOut();location.reload()});
  start().catch(e=>{app.replaceChildren(el("p",{class:"note",text:"Something went wrong loading the CRM: "+(e&&e.message||e)}))});
})();
