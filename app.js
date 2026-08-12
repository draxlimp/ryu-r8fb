const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
let guilds = [];
let pollTimer = null;
let cleanPollTimer = null;
let logsPollTimer = null;
let latencyTimer = null;
let newServerMode = false;
let currentLogs = [];
let connectedNow = false;
let wasCleaning = false;
let pickerKind = null;
let pickerItems = [];
let pickerStarted = false;
let pickerCounterRAF = 0;

function esc(v=''){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
async function request(url,options={},timeoutMs=30000){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const sessionToken=sessionStorage.getItem('ryu-session-token')||'';
    const res=await fetch(url,{cache:'no-store',headers:{'Content-Type':'application/json','Cache-Control':'no-cache',...(sessionToken?{'X-Ryu-Token':sessionToken}:{}),...(options.headers||{})},...options,signal:controller.signal});
    const type=(res.headers.get('content-type')||'').toLowerCase();
    if(!type.includes('application/json'))throw new Error('A API da Vercel respondeu de forma inválida. Faça um novo deploy do projeto.');
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.error||`Erro na API (${res.status})`);
    return data;
  }catch(err){
    if(err?.name==='AbortError')throw new Error('A operação demorou demais. Tente novamente.');
    throw err;
  }finally{clearTimeout(timer)}
}

let dialogResolver=null;
function toast(message,type='info',timeout=3200){
  const stack=$('#toastStack');if(!stack)return;
  const el=document.createElement('div');el.className=`toast ${type}`;
  const icon=type==='success'?'✓':type==='error'?'!':type==='warn'?'!':'i';
  el.innerHTML=`<span>${icon}</span><p>${esc(message)}</p>`;stack.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('show'));
  setTimeout(()=>{el.classList.remove('show');setTimeout(()=>el.remove(),220)},timeout);
}
function siteConfirm({title='Confirmar ação',text='Deseja continuar?',confirmText='Continuar',cancelText='Cancelar',danger=false,mini='CONFIRMAÇÃO'}={}){
  return new Promise(resolve=>{
    if(dialogResolver){dialogResolver(false);dialogResolver=null;}
    dialogResolver=resolve;
    $('#siteDialogMini').textContent=mini;$('#siteDialogTitle').textContent=title;$('#siteDialogText').textContent=text;
    $('#siteDialogConfirm').textContent=confirmText;$('#siteDialogCancel').textContent=cancelText;
    $('#siteDialogConfirm').classList.toggle('danger-button',danger);$('#siteDialogIcon').classList.toggle('danger',danger);
    $('#siteDialog').classList.remove('hidden');document.body.classList.add('modal-open');
  });
}
function closeSiteDialog(result=false){
  if($('#siteDialog')?.classList.contains('hidden'))return;
  $('#siteDialog').classList.add('hidden');document.body.classList.remove('modal-open');
  const resolve=dialogResolver;dialogResolver=null;if(resolve)resolve(Boolean(result));
}
$('#siteDialogCancel').addEventListener('click',()=>closeSiteDialog(false));
$('#siteDialogBackdrop').addEventListener('click',()=>closeSiteDialog(false));
$('#siteDialogConfirm').addEventListener('click',()=>closeSiteDialog(true));

// Fundo sutil: pontos e linhas se movem sozinhos. Nada acompanha o mouse.
function setupAmbient(){
  const canvas=$('#ambientCanvas');
  const ctx=canvas?.getContext('2d');
  if(!ctx)return;
  let w=0,h=0,dpr=1,nodes=[];
  function resize(){
    dpr=Math.min(2,window.devicePixelRatio||1);w=innerWidth;h=innerHeight;
    canvas.width=w*dpr;canvas.height=h*dpr;canvas.style.width=w+'px';canvas.style.height=h+'px';ctx.setTransform(dpr,0,0,dpr,0,0);
    const count=Math.max(18,Math.min(48,Math.floor((w*h)/42000)));
    nodes=Array.from({length:count},()=>({x:Math.random()*w,y:Math.random()*h,vx:(Math.random()-.5)*.08,vy:(Math.random()-.5)*.08,r:Math.random()*1.1+.35}));
  }
  function frame(){
    ctx.clearRect(0,0,w,h);const light=document.body.classList.contains('light');
    for(const p of nodes){p.x+=p.vx;p.y+=p.vy;if(p.x<-20)p.x=w+20;if(p.x>w+20)p.x=-20;if(p.y<-20)p.y=h+20;if(p.y>h+20)p.y=-20;ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);ctx.fillStyle=light?'rgba(24,32,45,.24)':'rgba(255,255,255,.42)';ctx.fill();}
    for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){const a=nodes[i],b=nodes[j],dx=a.x-b.x,dy=a.y-b.y,d=Math.hypot(dx,dy);if(d<125){ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);const o=(1-d/125)*(light?.08:.13);ctx.strokeStyle=light?`rgba(24,32,45,${o})`:`rgba(255,255,255,${o})`;ctx.lineWidth=.6;ctx.stroke();}}
    requestAnimationFrame(frame);
  }
  addEventListener('resize',resize);resize();frame();
}
setupAmbient();

// Scrollytelling v8: dois objetos 3D suaves; o scroll move apenas os wrappers e a rotação 3D acontece no objeto interno.
function setupScrollytelling(){
  const story=$('#como-funciona');
  if(!story)return;
  const cards=$$('.discord-3d-card',story);
  const steps=$$('.story-step',story);
  const fill=$('#storyProgressFill');
  const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
  const lerp=(a,b,t)=>a+(b-a)*t;
  const keyframes=[
    [
      {x:-118,y:-58,z:32,rx:0,ry:0,rz:0,s:1.00,o:1},
      {x:118,y:64,z:14,rx:0,ry:0,rz:0,s:.94,o:.86}
    ],
    [
      {x:-122,y:-4,z:30,rx:0,ry:0,rz:0,s:1.00,o:1},
      {x:128,y:18,z:22,rx:0,ry:0,rz:0,s:.98,o:1}
    ],
    [
      {x:-108,y:18,z:22,rx:0,ry:0,rz:0,s:.98,o:1},
      {x:112,y:-12,z:24,rx:0,ry:0,rz:0,s:.98,o:1}
    ]
  ];
  function blend(a,b,t){const r={};for(const k of ['x','y','z','rx','ry','rz','s','o'])r[k]=lerp(a[k],b[k],t);return r}
  function stateFor(cardIndex,p){
    if(p<=.5)return blend(keyframes[0][cardIndex],keyframes[1][cardIndex],p/.5);
    return blend(keyframes[1][cardIndex],keyframes[2][cardIndex],(p-.5)/.5);
  }
  let ticking=false;
  function update(){
    ticking=false;
    if(document.body.classList.contains('authenticated'))return;
    const rect=story.getBoundingClientRect();
    const travel=Math.max(1,story.offsetHeight-innerHeight);
    const p=clamp(-rect.top/travel);
    if(fill)fill.style.width=`${Math.round(p*100)}%`;
    const active=p<.335?0:p<.67?1:2;
    steps.forEach((el,i)=>el.classList.toggle('active',i===active));
    const spread=innerWidth<640?.52:innerWidth<900?.72:1;
    cards.forEach((card,i)=>{
      const v=stateFor(i,p);
      card.style.transform=`translate3d(calc(-50% + ${v.x*spread}px),calc(-50% + ${v.y*spread}px),${v.z}px) rotateX(${v.rx}deg) rotateY(${v.ry}deg) rotateZ(${v.rz}deg) scale(${v.s})`;
      card.style.opacity=String(v.o);
    });
  }
  function schedule(){if(!ticking){ticking=true;requestAnimationFrame(update)}}
  addEventListener('scroll',schedule,{passive:true});
  addEventListener('resize',schedule);
  update();
}
setupScrollytelling();

const revealObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){entry.target.classList.add('visible');revealObserver.unobserve(entry.target)}},{threshold:.12});
$$('.reveal').forEach(el=>{if(!el.classList.contains('visible'))revealObserver.observe(el)});

const savedTheme=localStorage.getItem('ryu-theme');
if(savedTheme==='light')document.body.classList.add('light');
$('.theme-button').addEventListener('click',()=>{
  document.body.classList.toggle('light');
  localStorage.setItem('ryu-theme',document.body.classList.contains('light')?'light':'dark');
});

function openAuth(){
  if(connectedNow){window.scrollTo({top:0,behavior:'smooth'});return;}
  $('#authModal').classList.remove('hidden');document.body.style.overflow='hidden';setTimeout(()=>$('#tokenInput').focus(),50);
}
function closeAuth(){
  $('#authModal').classList.add('hidden');document.body.style.overflow='';$('#loginMessage').textContent='';
}
$$('[data-start]').forEach(btn=>btn.addEventListener('click',openAuth));
$('#closeAuth').addEventListener('click',closeAuth);$('#authBackdrop').addEventListener('click',closeAuth);
$('#showToken').addEventListener('click',()=>{$('#tokenInput').type=$('#tokenInput').type==='password'?'text':'password'});

function showRecentAccount(){
  try{const a=JSON.parse(localStorage.getItem('ryu-recent-account')||'null');if(!a)return;const el=$('#recentAccount');el.classList.remove('hidden');el.innerHTML=`Última sessão: <strong>${esc(a.username)}</strong> <span>• ID ${esc(a.id)}</span><br><small>O token não foi salvo.</small>`;}catch{}
}
showRecentAccount();

function setConnected(connected,user){
  connectedNow=connected;
  document.body.classList.toggle('authenticated',connected);
  $$('.landing-only').forEach(el=>{el.classList.toggle('session-hidden',connected);el.setAttribute('aria-hidden',connected?'true':'false')});
  $('#painel').classList.toggle('hidden',!connected);
  $('#painel').setAttribute('aria-hidden',connected?'false':'true');
  $('#logoutBtn').classList.toggle('hidden',!connected);
  $('#latencyPill').classList.toggle('hidden',!connected);
  if(connected){window.scrollTo({top:0,left:0,behavior:'auto'});startLatencyPolling();}
  else stopLatencyPolling();
  if(user){
    $('#userName').textContent=user.username;$('#userMeta').textContent=`${user.guilds||0} servidores • ${user.id}`;
    const avatar=$('#userAvatar');avatar.textContent=(user.username||'R').slice(0,1).toUpperCase();avatar.style.backgroundImage=user.avatar?`url("${user.avatar}")`:'';
    localStorage.setItem('ryu-recent-account',JSON.stringify({username:user.username,id:user.id,at:Date.now()}));
  }
}

async function loadLatency(){
  if(!connectedNow)return;
  const pill=$('#latencyPill');
  try{
    const started=performance.now();const data=await request('/api/latency');const local=Math.max(0,Math.round(performance.now()-started));
    const value=local;
    $('#apiLatency').textContent=value;
    pill.classList.toggle('latency-mid',value>=120&&value<250);pill.classList.toggle('latency-high',value>=250);
  }catch{$('#apiLatency').textContent='--';pill.classList.add('latency-high')}
}
function startLatencyPolling(){stopLatencyPolling();loadLatency();latencyTimer=setInterval(loadLatency,4000)}
function stopLatencyPolling(){if(latencyTimer){clearInterval(latencyTimer);latencyTimer=null}}

async function loadStatus(){
  const token=sessionStorage.getItem('ryu-session-token');
  if(!token){setConnected(false,null);return;}
  try{
    const s=await request('/api/status',{},25000);
    if(!s?.connected||!s?.user?.id)throw new Error('Sessão inválida.');
    setConnected(true,s.user);
    await Promise.allSettled([loadGuilds(),loadStats(),loadLogs()]);
    switchTool('cloner');
  }catch{
    sessionStorage.removeItem('ryu-session-token');
    setConnected(false,null);
  }
}

$('#loginForm').addEventListener('submit',async(e)=>{
  e.preventDefault();const token=$('#tokenInput').value.trim();const msg=$('#loginMessage');
  if(!token){msg.textContent='Informe o token.';return}msg.textContent='Conectando...';
  try{
    const login=await request('/api/login',{method:'POST',body:JSON.stringify({token})},30000);
    sessionStorage.setItem('ryu-session-token',token);
    $('#tokenInput').value='';setConnected(true,login.user);msg.textContent='';closeAuth();
    await Promise.allSettled([loadGuilds(),loadStats(),loadLogs()]);switchTool('cloner');window.scrollTo({top:0,left:0,behavior:'auto'});toast('Sessão conectada com sucesso.','success');
  }catch(err){sessionStorage.removeItem('ryu-session-token');setConnected(false,null);msg.textContent=err.message}
});

$('#logoutBtn').addEventListener('click',async()=>{
  const ok=await siteConfirm({title:'Encerrar sessão?',text:'Você voltará para a tela inicial e precisará conectar novamente para acessar as ferramentas.',confirmText:'Sair da conta',danger:true,mini:'SESSÃO'});
  if(!ok)return;
  try{await request('/api/logout',{method:'POST',body:'{}'});}catch{} sessionStorage.removeItem('ryu-session-token');
  if(pollTimer)clearInterval(pollTimer);if(cleanPollTimer)clearInterval(cleanPollTimer);if(logsPollTimer)clearInterval(logsPollTimer);
  pollTimer=cleanPollTimer=logsPollTimer=null;
  closePicker(true);setConnected(false,null);switchTool('cloner');window.scrollTo({top:0,left:0,behavior:'auto'});toast('Sessão encerrada.','success');
});

async function loadStats(){
  try{
    const s=await request('/api/stats');
    $('#statGuilds').textContent=s.guilds??0;$('#statFriends').textContent=s.friends??0;$('#statDms').textContent=s.dms??0;$('#statRoles').textContent=s.roles??0;
    return s;
  }catch(err){
    $('#statGuilds').textContent='—';$('#statFriends').textContent='—';$('#statDms').textContent='—';$('#statRoles').textContent='—';
    throw err;
  }
}
$('#refreshStats').addEventListener('click',loadStats);

async function loadGuilds(){
  const src=$('#sourceSelect'),dst=$('#destinationSelect');
  try{
    const data=await request('/api/guilds',{},12000);guilds=data.guilds||[];
    src.innerHTML=guilds.length?guilds.map(g=>`<option value="${g.id}">${esc(g.name)} • ${g.channels} canais</option>`).join(''):'<option value="">Nenhum servidor</option>';
    const manageable=guilds.filter(g=>g.manageable);dst.innerHTML=manageable.length?manageable.map(g=>`<option value="${g.id}">${esc(g.name)}${g.owner?' • proprietário':''}</option>`).join(''):'<option value="">Nenhum destino disponível</option>';syncDestination();
    return guilds;
  }catch(err){
    guilds=[];src.innerHTML='<option value="">Falha ao carregar servidores</option>';dst.innerHTML='<option value="">API indisponível</option>';
    throw err;
  }
}
function syncDestination(){const source=$('#sourceSelect').value,dst=$('#destinationSelect');[...dst.options].forEach(o=>o.disabled=o.value===source);if(dst.selectedOptions[0]?.disabled){const next=[...dst.options].find(o=>!o.disabled);if(next)dst.value=next.value;}}
$('#sourceSelect').addEventListener('change',syncDestination);$('#refreshGuilds').addEventListener('click',async()=>{try{await loadGuilds();await loadStats()}catch(e){$('#cloneMessage').textContent=e.message}});
$('#toggleNewServer').addEventListener('click',()=>{newServerMode=!newServerMode;$('#newDestination').classList.toggle('hidden',!newServerMode);$('#destinationSelect').disabled=newServerMode;$('#toggleNewServer').textContent=newServerMode?'× Usar servidor de destino existente':'+ Criar um novo servidor de destino';});
$('#optRoles').addEventListener('change',()=>{if(!$('#optRoles').checked){$('#optPermissions').checked=false;$('#optPermissions').disabled=true}else $('#optPermissions').disabled=false});
$('#optChannels').addEventListener('change',()=>{if(!$('#optChannels').checked){$('#optCategories').checked=false;$('#optCategories').disabled=true}else $('#optCategories').disabled=false});

function renderProgress(p){
  const pct=Math.max(0,Math.min(100,p.percent||0));$('#percent').textContent=`${pct}%`;$('#progressFill').style.width=`${pct}%`;$('#progressStage').textContent=p.stage||'Aguardando';$('#progressStatus').textContent=p.status||'';
  $('#recentList').innerHTML=p.recent?.length?p.recent.map(i=>`<div class="recent-item ${i.ok?'':'fail'}"><b>${i.ok?'✓':'•'}</b><span>${esc(i.name)}</span></div>`).join(''):'<div class="empty">Nenhuma tarefa em andamento.</div>';
  $('#cloneBtn').disabled=Boolean(p.running);$('#cloneBtn').innerHTML=p.running?'Clonando...':'Iniciar Clonagem <span>→</span>';
  const box=$('#resultBox');if(p.result){box.classList.remove('hidden');box.innerHTML=`<strong>Clonagem concluída</strong><br>${esc(p.result.source)} → ${esc(p.result.destination)}<br>${p.result.channels} canais/categorias • ${p.result.roles} cargos • ${p.result.emojis} emojis • ${p.result.elapsedSeconds}s`;}else box.classList.add('hidden');
  if(p.error)$('#cloneMessage').textContent=p.error;if(!p.running&&pollTimer){clearInterval(pollTimer);pollTimer=null;loadLogs();loadStats();loadGuilds().catch(()=>{});}
}
async function pollProgress(){try{renderProgress(await request('/api/progress'));}catch{}}
function startPolling(){if(pollTimer)clearInterval(pollTimer);pollProgress();pollTimer=setInterval(pollProgress,800)}
$('#cloneBtn').addEventListener('click',async()=>{
  const msg=$('#cloneMessage');msg.textContent='';const body={sourceId:$('#sourceSelect').value,destinationId:newServerMode?'':$('#destinationSelect').value,createName:newServerMode?$('#newServerName').value.trim():'',options:{channels:$('#optChannels').checked,roles:$('#optRoles').checked,categories:$('#optCategories').checked,permissions:$('#optPermissions').checked,emojis:$('#optEmojis').checked}};
  if(!body.sourceId){msg.textContent='Escolha o servidor de origem.';return}if(newServerMode&&!body.createName){msg.textContent='Informe o nome do novo servidor.';return}if(!newServerMode&&!body.destinationId){msg.textContent='Escolha o servidor de destino.';return}
  const approved=await siteConfirm({title:'Iniciar clonagem?',text:'O servidor de destino será preparado antes de receber os itens selecionados. Confirme para continuar.',confirmText:'Iniciar clonagem',mini:'CLONAGEM'});if(!approved)return;
  try{
    $('#cloneBtn').disabled=true;$('#cloneBtn').innerHTML='Clonando...';
    let fake=4;renderProgress({running:true,percent:fake,stage:'Preparando',status:'Lendo e aplicando estrutura...',recent:[]});
    const timer=setInterval(()=>{fake=Math.min(92,fake+Math.max(1,Math.round((94-fake)*.08)));renderProgress({running:true,percent:fake,stage:fake<35?'Lendo origem':fake<70?'Criando estrutura':'Finalizando',status:'Processando na Vercel...',recent:[]})},700);
    const data=await request('/api/clone',{method:'POST',body:JSON.stringify(body)},65000);clearInterval(timer);renderProgress(data.progress||{running:false,percent:100,stage:'Concluído',status:'Clonagem concluída.',recent:[]});await Promise.allSettled([loadStats(),loadGuilds()]);toast('Clonagem concluída.','success')
  }catch(err){renderProgress({running:false,percent:0,stage:'Erro',status:err.message,recent:[],error:err.message});msg.textContent=err.message;toast(err.message,'error')}
});

function switchTool(name){
  $$('.tool-tab').forEach(b=>b.classList.toggle('active',b.dataset.tool===name));
  for(const tool of ['cloner','command','cleaner','logs'])$(`#${tool}Tool`).classList.toggle('hidden',name!==tool);
  if(name==='command'||name==='cleaner'){pollClean()}if(name==='logs')loadLogs();
}
$$('.tool-tab').forEach(b=>b.addEventListener('click',()=>switchTool(b.dataset.tool)));$$('[data-open-logs]').forEach(b=>b.addEventListener('click',()=>switchTool('logs')));

function renderClean(p){
  const pct=Math.max(0,Math.min(100,p.percent||0));$('#cleanPercent').textContent=pct+'%';$('#cleanProgressFill').style.width=pct+'%';$('#cleanScanned').textContent=p.total||0;$('#cleanDeleted').textContent=p.deleted||0;$('#cleanErrors').textContent=p.errors||0;$('#cleanStatusCopy').textContent=p.status||'Aguardando uma ação.';
  const friends=p.mode==='friends',leave=p.mode==='leave';$('#cleanFoundLabel').textContent=friends?'Amizades':leave?'Servidores':'Encontradas';$('#cleanDoneLabel').textContent=friends?'Removidas':leave?'Saídas':'Apagadas';
  const state=$('#cleanerState');state.classList.toggle('running',Boolean(p.running));state.innerHTML=`<i></i> ${p.running?'EXECUTANDO':'PRONTO'}`;$('#cleanMonitor').checked=Boolean(p.monitor);$$('.clean-action').forEach(b=>b.disabled=Boolean(p.running));
  const dot=$('#commandStatusDot'),title=$('#commandStatusTitle'),copy=$('#commandStatusCopy');dot.classList.toggle('on',Boolean(p.monitor));title.textContent=p.monitor?'Monitor !cl ativo':'Monitor desativado';copy.textContent=p.monitor?'O sistema está aguardando você enviar !cl em um chat.':'Ative a opção acima para começar a monitorar o comando.';
  updatePickerProgress(p);
  if(wasCleaning&&!p.running){loadStats();loadLogs();loadGuilds().catch(()=>{})}wasCleaning=Boolean(p.running);
}
async function pollClean(){try{renderClean(await request('/api/clean/status'));}catch{}}
function startCleanPolling(){if(cleanPollTimer)clearInterval(cleanPollTimer);cleanPollTimer=setInterval(pollClean,700)}
$('#cleanMonitor').addEventListener('change',async(e)=>{e.target.checked=false;toast('Na Vercel o !cl não pode ficar monitorando continuamente com a página fechada. As limpezas manuais funcionam normalmente.','info',5200);renderClean({running:false,percent:0,status:'Use as opções de limpeza manual abaixo.',total:0,processed:0,deleted:0,errors:0,monitor:false,mode:'messages'});});

const pickerConfig={
  servers:{mini:'MENSAGENS',title:'Mensagens de servidores',subtitle:'Escolha em quais servidores deseja limpar suas próprias mensagens.',count:'servidores',confirm:'Limpar selecionados',danger:false},
  dms:{mini:'CONVERSAS',title:'DMs e grupos',subtitle:'Escolha as conversas privadas que deseja limpar.',count:'conversas',confirm:'Limpar selecionadas',danger:false},
  friends:{mini:'AMIZADES',title:'Limpar amizades',subtitle:'Escolha exatamente quais amizades deseja remover.',count:'amizades',confirm:'Remover selecionadas',danger:true},
  leave:{mini:'SERVIDORES',title:'Sair de servidores',subtitle:'Escolha os servidores dos quais deseja sair.',count:'servidores',confirm:'Sair dos selecionados',danger:true}
};
function avatarMarkup(item){
  if(item.icon)return `<img src="${esc(item.icon)}" alt="">`;
  return `<span>${esc((item.name||'?').slice(0,2).toUpperCase())}</span>`;
}
function renderPickerList(){
  const list=$('#pickerList');
  if(!pickerItems.length){list.innerHTML='<div class="picker-empty">Nenhum item disponível.</div>';return;}
  list.innerHTML=pickerItems.map((item,i)=>`<label class="picker-item ${item.disabled?'disabled':''}"><input type="checkbox" data-picker-id="${esc(item.id)}" ${item.disabled?'disabled':''}><span class="picker-check"></span><span class="picker-avatar">${avatarMarkup(item)}</span><span class="picker-copy"><strong>${esc(item.name)}</strong><small>${esc(item.meta||item.id||'')}</small></span>${item.badge?`<em>${esc(item.badge)}</em>`:''}</label>`).join('');
  $$('#pickerList input[type=checkbox]').forEach(input=>input.addEventListener('change',updatePickerSelection));
}
function selectedPickerIds(){return $$('#pickerList input[type=checkbox]:checked').map(i=>i.dataset.pickerId)}
function updatePickerSelection(){
  const selected=selectedPickerIds().length;$('#pickerSelected').textContent=`${selected} selecionado${selected===1?'':'s'}`;$('#pickerConfirm').disabled=selected===0;
  const allowed=$$('#pickerList input[type=checkbox]:not(:disabled)');$('#selectAllPicker').textContent=selected===allowed.length&&allowed.length?'Desmarcar todos':'Selecionar todos';
}
function animateCounter(to,duration=620){
  cancelAnimationFrame(pickerCounterRAF);const el=$('#pickerCount');const from=Number(el.textContent)||0;const start=performance.now();
  function tick(now){const t=Math.min(1,(now-start)/duration);const eased=1-Math.pow(1-t,3);el.textContent=Math.round(from+(to-from)*eased);if(t<1)pickerCounterRAF=requestAnimationFrame(tick)}
  pickerCounterRAF=requestAnimationFrame(tick);
}
async function openPicker(kind){
  const cfg=pickerConfig[kind];if(!cfg)return;pickerKind=kind;pickerStarted=false;pickerItems=[];
  $('#pickerMini').textContent=cfg.mini;$('#pickerTitle').textContent=cfg.title;$('#pickerSubtitle').textContent='Carregando itens...';$('#pickerCount').textContent='0';$('#pickerCountLabel').textContent=cfg.count;$('#pickerReady').classList.add('hidden');$('#pickerRunning').classList.add('hidden');$('#pickerDoneBtn').classList.add('hidden');$('#pickerConfirm').classList.toggle('danger-button',cfg.danger);$('#pickerConfirm').textContent=cfg.confirm;
  $('#cleanPickerModal').classList.remove('hidden');document.body.style.overflow='hidden';
  try{
    const data=await request(`/api/clean/catalog/${kind}`);pickerItems=data.items||[];renderPickerList();$('#pickerSubtitle').textContent=cfg.subtitle;animateCounter(pickerItems.length,850);setTimeout(()=>{$('#pickerReady').classList.remove('hidden');updatePickerSelection()},520);
  }catch(err){$('#pickerSubtitle').textContent=err.message;$('#pickerList').innerHTML='';$('#pickerReady').classList.remove('hidden');$('#pickerConfirm').disabled=true;toast(err.message,'error');}
}
function closePicker(force=false){
  if(pickerStarted&&!force&&!$('#pickerDoneBtn').classList.contains('hidden')){} // finished, allow close
  $('#cleanPickerModal').classList.add('hidden');document.body.style.overflow='';pickerKind=null;pickerItems=[];pickerStarted=false;
}
$('#closePicker').addEventListener('click',()=>closePicker());$('#pickerBackdrop').addEventListener('click',()=>closePicker());$('#pickerDoneBtn').addEventListener('click',()=>closePicker());
$('#selectAllPicker').addEventListener('click',()=>{const allowed=$$('#pickerList input[type=checkbox]:not(:disabled)');const all=allowed.length&&allowed.every(i=>i.checked);allowed.forEach(i=>i.checked=!all);updatePickerSelection()});
$$('.clean-action').forEach(btn=>btn.addEventListener('click',()=>openPicker(btn.dataset.clean)));
$('#pickerConfirm').addEventListener('click',async()=>{
  const ids=selectedPickerIds();if(!pickerKind||!ids.length)return;const cfg=pickerConfig[pickerKind];pickerStarted=true;
  $('#pickerReady').classList.add('hidden');$('#pickerRunning').classList.remove('hidden');$('#pickerDoneBtn').classList.add('hidden');$('#pickerRunningTitle').textContent=pickerKind==='leave'?'Saindo dos servidores...':pickerKind==='friends'?'Removendo amizades...':'Executando limpeza...';$('#pickerRunningStatus').textContent='Preparando os itens selecionados.';$('#pickerProgressFill').style.width='2%';$('#pickerCountLabel').textContent=pickerKind==='friends'?'amizades restantes':pickerKind==='leave'?'servidores restantes':'itens restantes';animateCounter(ids.length,250);
  let totalDeleted=0,totalErrors=0,processed=0;
  try{
    for(const id of ids){
      let passes=0,hasMore=true;
      do{
        const data=await request('/api/clean/start',{method:'POST',body:JSON.stringify({scope:pickerKind,ids:[id]})},65000);
        const item=data.results?.[0]||{};totalDeleted+=Number(item.deleted||0);totalErrors+=Number(item.errors||0);hasMore=Boolean(item.hasMore)&&(pickerKind==='servers'||pickerKind==='dms');passes++;
        $('#pickerRunningStatus').textContent=hasMore?'Ainda há mensagens nesse item; continuando...':`${processed+1} de ${ids.length} item(ns) concluído(s).`;
      }while(hasMore&&passes<8);
      processed++;const pct=Math.round((processed/ids.length)*100);$('#pickerProgressFill').style.width=pct+'%';animateCounter(Math.max(0,ids.length-processed),280);
    }
    $('#pickerRunningTitle').textContent='Concluído';$('#pickerRunningStatus').textContent=`${totalDeleted} ação(ões) concluída(s) • ${totalErrors} erro(s).`;$('#pickerProgressFill').style.width='100%';animateCounter(0,320);$('#pickerDoneBtn').classList.remove('hidden');
    await Promise.allSettled([loadStats(),loadGuilds()]);toast('Operação concluída.','success');
  }catch(err){$('#pickerRunningTitle').textContent='Não foi possível concluir';$('#pickerRunningStatus').textContent=err.message;$('#pickerDoneBtn').classList.remove('hidden');toast(err.message,'error');}
});
function updatePickerProgress(p){
  if(!pickerStarted||$('#cleanPickerModal').classList.contains('hidden'))return;
  const pct=Math.max(0,Math.min(100,p.percent||0));$('#pickerProgressFill').style.width=pct+'%';$('#pickerRunningStatus').textContent=p.status||'Executando...';
  if(p.total>0){const remaining=Math.max(0,(p.total||0)-(p.processed||0));$('#pickerCountLabel').textContent=p.mode==='friends'?'amizades restantes':p.mode==='leave'?'servidores restantes':'mensagens restantes';animateCounter(remaining,300)}
  if(!p.running&&pickerStarted&&pct>=100){animateCounter(0,360);$('#pickerRunningTitle').textContent='Concluído';$('#pickerDoneBtn').classList.remove('hidden');$('#pickerProgressFill').style.width='100%';}
}

function renderLogs(logs){currentLogs=logs||[];const term=$('#terminalLogs');term.innerHTML=currentLogs.length?currentLogs.map(l=>`<div class="log-line ${esc(l.level||'info')}"><span class="log-time">${esc(l.time)}</span><span class="log-tag">[${esc(l.tag)}]</span><span class="log-text">${esc(l.message)}</span></div>`).join(''):'<div class="terminal-empty">Aguardando eventos...</div>';term.scrollTop=term.scrollHeight;const recent=currentLogs.slice(-4);$('#quickLogList').innerHTML=recent.length?recent.map(l=>`<span class="${l.level==='error'?'err':'ok'}">${esc(l.time)} [${esc(l.tag)}] ${esc(l.message)}</span>`).join(''):'<span>Nenhuma atividade ainda.</span>';}
async function loadLogs(){try{renderLogs((await request('/api/logs')).logs||[])}catch{}}
function startLogsPolling(){if(logsPollTimer)clearInterval(logsPollTimer);logsPollTimer=setInterval(loadLogs,1800)}
$('#clearLogs').addEventListener('click',()=>renderLogs([]));

addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  if(!$('#siteDialog').classList.contains('hidden'))closeSiteDialog(false);
  else if(!$('#cleanPickerModal').classList.contains('hidden'))closePicker();
  else if(!$('#authModal').classList.contains('hidden'))closeAuth();
});

loadStatus();pollProgress();
