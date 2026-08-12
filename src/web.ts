import Discord, { Client, Guild } from 'discord.js-selfbot-v13';
import http from 'http';
import path from 'path';
import { promises as fs } from 'fs';
import backup from './src/index';
import { ProgressEvent, CloneStage, setProgressHandler } from './utils/progress';
import { technicalLog } from './utils/logger';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');

let client: Client | null = null;
let busy = false;
let cleanerBusy = false;
let cleanMonitor = false;

type WebProgress = {
  running: boolean; percent: number; stage: string; status: string; current: number; total: number;
  recent: Array<{ name: string; ok: boolean }>; error?: string;
  result?: { source: string; destination: string; channels: number; roles: number; emojis: number; elapsedSeconds: number };
};
type CleanProgress = { running: boolean; percent: number; status: string; total: number; processed: number; deleted: number; errors: number; monitor: boolean; mode: 'messages'|'friends'|'leave' };
type LogItem = { time: string; tag: string; message: string; level: 'info'|'success'|'warn'|'error' };

const logs: LogItem[] = [];
function addLog(tag: string, message: string, level: LogItem['level']='info') {
  logs.push({ time: new Date().toLocaleTimeString('pt-BR', { hour12: false }), tag, message, level });
  if (logs.length > 180) logs.splice(0, logs.length - 180);
}

const ranges: Record<CloneStage, [number, number]> = {
  reading: [1, 10], cleaning: [11, 25], config: [26, 32], roles: [33, 50], channels: [51, 84], emojis: [85, 94], final: [95, 100],
};
let progress: WebProgress = { running:false, percent:0, stage:'Aguardando', status:'Pronto para iniciar', current:0, total:0, recent:[] };
let cleanProgress: CleanProgress = { running:false, percent:0, status:'Aguardando uma ação.', total:0, processed:0, deleted:0, errors:0, monitor:false, mode:'messages' };

function resetProgress(){ progress={running:false,percent:0,stage:'Aguardando',status:'Pronto para iniciar',current:0,total:0,recent:[]}; }
function resetCleanProgress(status='Aguardando uma ação.'){ cleanProgress={running:false,percent:0,status,total:0,processed:0,deleted:0,errors:0,monitor:cleanMonitor,mode:'messages'}; }
function handleProgress(event: ProgressEvent){
  if(event.type==='stage'){const [start]=ranges[event.stage];progress.stage=event.label||event.stage;progress.status='Processando...';progress.current=0;progress.total=Math.max(1,event.total||1);progress.percent=Math.max(progress.percent,start);progress.recent=[];addLog('CLONER',progress.stage,'info');}
  else if(event.type==='item'){const [start,end]=ranges[event.stage];progress.current=event.current??progress.current+1;progress.total=Math.max(1,event.total||progress.total||1);const ratio=Math.min(1,progress.current/progress.total);progress.percent=Math.max(progress.percent,Math.floor(start+(end-start)*ratio));progress.recent=[...progress.recent,{name:event.name,ok:event.ok!==false}].slice(-6);progress.status=event.ok===false?'Item ignorado; continuando...':'Clonando itens...';}
  else if(event.type==='stageComplete'){progress.percent=Math.max(progress.percent,ranges[event.stage][1]);progress.status='Etapa concluída';}
  else if(event.type==='retry') progress.status='Nova tentativa automática...';
  else if(event.type==='status') progress.status=event.label;
}

function createClient(){
  const next = new Discord.Client({ checkUpdate:false, partials:[] });
  next.on('messageCreate', async (message: any) => {
    try {
      if (!cleanMonitor || cleanerBusy || !next.user || message.author?.id !== next.user.id || String(message.content||'').trim() !== '!cl') return;
      addLog('CLEANER', `!cl detectado em ${channelLabel(message.channel)}`, 'success');
      try { await message.delete(); } catch {}
      void runCleaner('channel', message.channel);
    } catch (error) { technicalLog('clean-monitor', error); }
  });
  return next;
}

async function readBody(req:http.IncomingMessage){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1_000_000)throw new Error('Payload muito grande');}if(!raw)return{};return JSON.parse(raw);}
function json(res:http.ServerResponse,status:number,data:unknown){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
function delay(ms:number){return new Promise(resolve=>setTimeout(resolve,ms));}
function canManage(guild:Guild,c:Client){if(guild.ownerId===c.user?.id)return true;try{const member=guild.members.cache.get(c.user!.id);return Boolean(member?.permissions.has('ADMINISTRATOR'));}catch{return false;}}
function guildView(guild:Guild,c:Client){return{id:guild.id,name:guild.name,icon:guild.iconURL({dynamic:true,size:128})||null,owner:guild.ownerId===c.user?.id,manageable:canManage(guild,c),channels:guild.channels.cache.size,roles:guild.roles.cache.size,emojis:guild.emojis.cache.size};}
function channelLabel(channel:any){try{return channel?.guild?`${channel.guild.name} / ${channel.name}`:(channel?.recipient?.username||channel?.name||'DM / grupo');}catch{return 'chat';}}

function privateChannels(c: Client): any[] {
  const map = new Map<string, any>();
  for (const ch of (c as any).channels?.cache?.values?.() || []) {
    const t=String((ch as any).type||''); if(t==='DM'||t==='GROUP_DM') map.set((ch as any).id,ch);
  }
  const extra=(c as any).privateChannels;
  if(extra?.values) for(const ch of extra.values()) map.set(ch.id,ch);
  else if(Array.isArray(extra)) for(const ch of extra) map.set(ch.id,ch);
  return [...map.values()];
}

async function fetchOwnMessages(channel:any,limit=500){
  const found:any[]=[];let before:string|undefined;let scanErrors=0;
  if(!channel?.messages?.fetch || !client?.user) return {found,scanErrors};
  while(found.length<limit){
    try{
      const batch=await channel.messages.fetch({limit:100,...(before?{before}:{})});
      const arr=[...batch.values()]; if(!arr.length)break;
      for(const m of arr) if(m.author?.id===client.user!.id) found.push(m);
      before=arr[arr.length-1]?.id; if(arr.length<100||!before)break;
    }catch{scanErrors++;break;}
  }
  return {found:found.slice(0,limit),scanErrors};
}

function updateClean(){
  cleanProgress.percent=cleanProgress.total?Math.min(100,Math.round((cleanProgress.processed/cleanProgress.total)*100)):(cleanProgress.running?8:0);
  cleanProgress.monitor=cleanMonitor;
}

async function runCleaner(scope:'servers'|'dms'|'all'|'channel', singleChannel?:any, selectedIds:string[]=[]){
  if(!client?.user||cleanerBusy)return;
  cleanerBusy=true; cleanProgress={running:true,percent:2,status:'Localizando suas mensagens...',total:0,processed:0,deleted:0,errors:0,monitor:cleanMonitor,mode:'messages'};
  const started=Date.now();addLog('CLEANER',`Iniciando limpeza: ${scope}`,'info');
  try{
    const selected=new Set(selectedIds.filter(Boolean));
    const channels:any[]=[];
    if(scope==='channel'&&singleChannel) channels.push(singleChannel);
    if(scope==='servers'||scope==='all'){
      for(const guild of client.guilds.cache.values()){
        if(scope==='servers'&&selected.size&&!selected.has(guild.id))continue;
        for(const ch of guild.channels.cache.values()){
          const t=String((ch as any).type||'');if((t==='GUILD_TEXT'||t==='GUILD_NEWS')&&(ch as any).messages?.fetch)channels.push(ch);
        }
      }
    }
    if(scope==='dms'||scope==='all'){
      const privates=privateChannels(client);
      channels.push(...(scope==='dms'&&selected.size?privates.filter(ch=>selected.has(ch.id)):privates));
    }
    const unique=[...new Map(channels.map(ch=>[ch.id,ch])).values()];
    const jobs:any[]=[];let scanErrors=0;let scannedChannels=0;
    for(const ch of unique){
      cleanProgress.status=`Analisando ${channelLabel(ch)}...`;const r=await fetchOwnMessages(ch,scope==='channel'?300:500);jobs.push(...r.found);scanErrors+=r.scanErrors;scannedChannels++;cleanProgress.percent=Math.min(28,Math.round((scannedChannels/Math.max(1,unique.length))*28));
    }
    const byId=[...new Map(jobs.map(m=>[m.id,m])).values()];cleanProgress.total=byId.length;cleanProgress.errors=scanErrors;cleanProgress.status=byId.length?'Apagando suas mensagens...':'Nenhuma mensagem encontrada.';updateClean();
    for(const msg of byId){try{await msg.delete();cleanProgress.deleted++;}catch{cleanProgress.errors++;}cleanProgress.processed++;updateClean();await delay(550);}
    cleanProgress.running=false;cleanProgress.percent=100;cleanProgress.status=`Concluído: ${cleanProgress.deleted} apagadas, ${cleanProgress.errors} erro(s).`;addLog('CLEANER',`Concluído em ${Math.round((Date.now()-started)/1000)}s • ${cleanProgress.deleted} apagadas • ${cleanProgress.errors} erros`,cleanProgress.errors?'warn':'success');
  }catch(error:any){technicalLog('web-cleaner',error);cleanProgress.running=false;cleanProgress.status=error?.message||'Erro na limpeza.';cleanProgress.errors++;addLog('CLEANER',cleanProgress.status,'error');}
  finally{cleanerBusy=false;cleanProgress.monitor=cleanMonitor;}
}


async function friendCatalog(){
  if(!client?.user)return [];
  const relationships:any=(client as any).relationships;if(!relationships)return [];
  await relationships.fetch?.().catch(()=>undefined);
  const cache=relationships.friendCache;
  const ids:string[]=cache?.keys?[...cache.keys()].map(String):[];
  const items:any[]=[];
  for(const id of ids){
    let user:any=cache?.get?.(id);if(user?.user)user=user.user;
    if(!user?.username)user=(client as any).users?.cache?.get?.(id);
    if(!user?.username)user=await (client as any).users?.fetch?.(id).catch(()=>null);
    const name=user?.globalName||user?.displayName||user?.username||`Usuário ${id}`;
    const icon=user?.displayAvatarURL?.({dynamic:true,size:128})||user?.avatarURL?.({dynamic:true,size:128})||null;
    const meta=user?.username?`@${user.username} • ${id}`:`ID ${id}`;
    items.push({id,name,icon,meta});
  }
  return items.sort((a,b)=>a.name.localeCompare(b.name));
}

function privateCatalog(){
  if(!client?.user)return [];
  return privateChannels(client).map((ch:any)=>{
    const recipient=ch?.recipient;const recipients=ch?.recipients;
    const groupNames=recipients?.values?[...recipients.values()].map((u:any)=>u.globalName||u.username).filter(Boolean):[];
    const name=recipient?.globalName||recipient?.username||ch?.name||(groupNames.length?groupNames.slice(0,3).join(', '):'Conversa privada');
    const icon=ch?.iconURL?.({dynamic:true,size:128})||recipient?.displayAvatarURL?.({dynamic:true,size:128})||recipient?.avatarURL?.({dynamic:true,size:128})||null;
    const isGroup=String(ch?.type||'')==='GROUP_DM';
    return{id:String(ch.id),name,icon,meta:`${isGroup?'Grupo':'DM'} • ${ch.id}`,badge:isGroup?'GRUPO':'DM'};
  }).sort((a:any,b:any)=>a.name.localeCompare(b.name));
}

function serverCatalog(forLeave=false){
  if(!client?.user)return [];
  return [...client.guilds.cache.values()].map(g=>({id:g.id,name:g.name,icon:g.iconURL({dynamic:true,size:128})||null,meta:`${g.channels.cache.size} canais • ${g.memberCount||0} membros`,badge:g.ownerId===client!.user!.id?'DONO':undefined,disabled:Boolean(forLeave&&g.ownerId===client!.user!.id)})).sort((a,b)=>a.name.localeCompare(b.name));
}

async function runFriendCleaner(selectedIds:string[]=[]){
  if(!client?.user||cleanerBusy)return;
  cleanerBusy=true;
  cleanProgress={running:true,percent:2,status:'Carregando amizades...',total:0,processed:0,deleted:0,errors:0,monitor:cleanMonitor,mode:'friends'};
  const started=Date.now();addLog('AMIZADES','Iniciando limpeza de amizades','info');
  try{
    const relationships:any=(client as any).relationships;
    if(!relationships)throw new Error('Gerenciador de amizades indisponível.');
    await relationships.fetch().catch(()=>undefined);
    const friendCache=relationships.friendCache;
    const allIds=friendCache?.keys?[...friendCache.keys()].map(String):[];
    const selected=new Set(selectedIds.filter(Boolean));
    const ids=selected.size?allIds.filter(id=>selected.has(id)):allIds;
    cleanProgress.total=ids.length;
    cleanProgress.status=ids.length?'Removendo amizades...':'Nenhuma amizade selecionada.';
    updateClean();
    for(const id of ids){
      try{const ok=await relationships.deleteFriend(id);if(ok===false)cleanProgress.errors++;else cleanProgress.deleted++;}catch{cleanProgress.errors++;}
      cleanProgress.processed++;updateClean();await delay(700);
    }
    cleanProgress.running=false;cleanProgress.percent=100;cleanProgress.status=`Concluído: ${cleanProgress.deleted} amizade(s) removida(s), ${cleanProgress.errors} erro(s).`;
    addLog('AMIZADES',`Concluído em ${Math.round((Date.now()-started)/1000)}s • ${cleanProgress.deleted} removidas • ${cleanProgress.errors} erros`,cleanProgress.errors?'warn':'success');
  }catch(error:any){technicalLog('web-friends-cleaner',error);cleanProgress.running=false;cleanProgress.status=error?.message||'Erro na limpeza de amizades.';cleanProgress.errors++;addLog('AMIZADES',cleanProgress.status,'error');
  }finally{cleanerBusy=false;cleanProgress.monitor=cleanMonitor;}
}

async function runLeaveServers(selectedIds:string[]=[]){
  if(!client?.user||cleanerBusy)return;
  cleanerBusy=true;cleanProgress={running:true,percent:2,status:'Carregando servidores...',total:0,processed:0,deleted:0,errors:0,monitor:cleanMonitor,mode:'leave'};
  const started=Date.now();addLog('SERVIDORES','Iniciando saída de servidores selecionados','info');
  try{
    const selected=new Set(selectedIds.filter(Boolean));
    const guilds=[...client.guilds.cache.values()].filter(g=>selected.size?selected.has(g.id):false);
    cleanProgress.total=guilds.length;cleanProgress.status=guilds.length?'Saindo dos servidores selecionados...':'Nenhum servidor selecionado.';updateClean();
    for(const guild of guilds){
      try{
        if(guild.ownerId===client.user.id)throw new Error('A conta é proprietária do servidor.');
        await guild.leave();cleanProgress.deleted++;addLog('SERVIDORES',`Saiu de ${guild.name}`,'success');
      }catch(error:any){cleanProgress.errors++;addLog('SERVIDORES',`Não foi possível sair de ${guild.name}`,'warn');}
      cleanProgress.processed++;updateClean();await delay(650);
    }
    cleanProgress.running=false;cleanProgress.percent=100;cleanProgress.status=`Concluído: ${cleanProgress.deleted} servidor(es) deixado(s), ${cleanProgress.errors} erro(s).`;
    addLog('SERVIDORES',`Concluído em ${Math.round((Date.now()-started)/1000)}s • ${cleanProgress.deleted} saídas • ${cleanProgress.errors} erros`,cleanProgress.errors?'warn':'success');
  }catch(error:any){technicalLog('web-leave-servers',error);cleanProgress.running=false;cleanProgress.status=error?.message||'Erro ao sair dos servidores.';cleanProgress.errors++;addLog('SERVIDORES',cleanProgress.status,'error');
  }finally{cleanerBusy=false;cleanProgress.monitor=cleanMonitor;}
}

function applyCloneSelection(snapshot:any, options:any){
  const enabled={channels:options?.channels!==false,roles:options?.roles!==false,categories:options?.categories!==false,permissions:options?.permissions!==false,emojis:options?.emojis!==false};
  if(!enabled.roles) snapshot.roles=[];
  if(!enabled.emojis) snapshot.emojis=[];
  if(!enabled.channels) snapshot.channels={categories:[],others:[]};
  if(enabled.channels&&!enabled.categories){snapshot.channels.others=[...snapshot.channels.others,...snapshot.channels.categories.flatMap((c:any)=>c.children||[])];snapshot.channels.categories=[];}
  if(!enabled.permissions){
    snapshot.roles=(snapshot.roles||[]).map((r:any)=>({...r,permissions:'0'}));
    snapshot.channels.categories=(snapshot.channels.categories||[]).map((c:any)=>({...c,permissions:[],children:(c.children||[]).map((ch:any)=>({...ch,permissions:[]}))}));
    snapshot.channels.others=(snapshot.channels.others||[]).map((ch:any)=>({...ch,permissions:[]}));
  }
  return enabled;
}

async function api(req:http.IncomingMessage,res:http.ServerResponse,pathname:string){
  if(pathname==='/api/status'&&req.method==='GET')return json(res,200,{connected:Boolean(client?.user),busy:busy||cleanerBusy,user:client?.user?{id:client.user.id,username:client.user.username,avatar:client.user.displayAvatarURL({dynamic:true,size:128}),guilds:client.guilds.cache.size}:null});

  if(pathname==='/api/latency'&&req.method==='GET'){if(!client?.user)return json(res,401,{error:'Não conectado.'});const latency=Math.max(0,Math.round(Number((client as any).ws?.ping||0)));return json(res,200,{latency});}

  if(pathname==='/api/login'&&req.method==='POST'){
    if(busy||cleanerBusy)return json(res,409,{error:'Há uma operação em andamento.'});
    try{
      const body=await readBody(req) as {token?:string};const token=String(body.token||'').trim();if(!token)return json(res,400,{error:'Informe o token.'});
      if(client){try{client.destroy();}catch{}client=null;}
      const next=createClient();await next.login(token);await next.guilds.fetch().catch(()=>undefined);client=next;resetProgress();resetCleanProgress();addLog('SISTEMA',`Conectado como ${next.user!.username}`,'success');addLog('SISTEMA',`${next.guilds.cache.size} servidores carregados`,'info');
      return json(res,200,{ok:true,user:{id:next.user!.id,username:next.user!.username,avatar:next.user!.displayAvatarURL({dynamic:true,size:128}),guilds:next.guilds.cache.size}});
    }catch(error:any){technicalLog('web-login',error);if(client){try{client.destroy();}catch{}}client=null;addLog('SISTEMA','Falha ao conectar sessão','error');return json(res,401,{error:'Não foi possível conectar. Verifique a credencial.'});}
  }

  if(pathname==='/api/logout'&&req.method==='POST'){
    if(busy||cleanerBusy)return json(res,409,{error:'Aguarde a operação terminar.'});if(client){try{client.destroy();}catch{}}client=null;cleanMonitor=false;resetProgress();resetCleanProgress();addLog('SISTEMA','Sessão encerrada','info');return json(res,200,{ok:true});
  }

  if(pathname==='/api/stats'&&req.method==='GET'){
    if(!client?.user)return json(res,401,{error:'Não conectado.'});
    await client.guilds.fetch().catch(()=>undefined);
    const relationships:any=(client as any).relationships;const friends=Number(relationships?.friendCache?.size ?? relationships?.cache?.filter?.((r:any)=>r.type===1)?.size ?? 0);
    const dms=privateChannels(client).length;const roles=[...client.guilds.cache.values()].reduce((sum,g)=>sum+g.roles.cache.filter(r=>!r.managed).size,0);
    return json(res,200,{guilds:client.guilds.cache.size,friends,dms,roles});
  }

  if(pathname==='/api/guilds'&&req.method==='GET'){
    if(!client?.user)return json(res,401,{error:'Não conectado.'});await client.guilds.fetch().catch(()=>undefined);const guilds=[...client.guilds.cache.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(g=>guildView(g,client!));return json(res,200,{guilds});
  }
  if(pathname==='/api/progress'&&req.method==='GET')return json(res,200,progress);
  if(pathname==='/api/logs'&&req.method==='GET')return json(res,200,{logs});

  if(pathname.startsWith('/api/clean/catalog/')&&req.method==='GET'){
    if(!client?.user)return json(res,401,{error:'Não conectado.'});
    const kind=pathname.split('/').pop()||'';
    if(kind==='servers')return json(res,200,{items:serverCatalog(false)});
    if(kind==='leave')return json(res,200,{items:serverCatalog(true)});
    if(kind==='dms')return json(res,200,{items:privateCatalog()});
    if(kind==='friends')return json(res,200,{items:await friendCatalog()});
    return json(res,400,{error:'Catálogo inválido.'});
  }

  if(pathname==='/api/clean/status'&&req.method==='GET'){cleanProgress.monitor=cleanMonitor;return json(res,200,cleanProgress);}
  if(pathname==='/api/clean/monitor'&&req.method==='POST'){
    if(!client?.user)return json(res,401,{error:'Não conectado.'});const body=await readBody(req) as {enabled?:boolean};cleanMonitor=Boolean(body.enabled);cleanProgress.monitor=cleanMonitor;addLog('CLEANER',cleanMonitor?'Monitor !cl ativado':'Monitor !cl desativado',cleanMonitor?'success':'info');return json(res,200,cleanProgress);
  }
  if(pathname==='/api/clean/start'&&req.method==='POST'){
    if(!client?.user)return json(res,401,{error:'Não conectado.'});if(busy||cleanerBusy)return json(res,409,{error:'Já existe uma operação em andamento.'});
    const body=await readBody(req) as {scope?:string;ids?:string[]};const scope=String(body.scope||'');const ids=Array.isArray(body.ids)?body.ids.map(String).filter(Boolean).slice(0,500):[];
    if(!['servers','dms','all','friends','leave'].includes(scope))return json(res,400,{error:'Escopo inválido.'});
    if(scope!=='all'&&!ids.length)return json(res,400,{error:'Selecione pelo menos um item.'});
    if(scope==='friends')void runFriendCleaner(ids);else if(scope==='leave')void runLeaveServers(ids);else void runCleaner(scope as 'servers'|'dms'|'all',undefined,ids);
    return json(res,202,{ok:true});
  }

  if(pathname==='/api/clone'&&req.method==='POST'){
    if(!client?.user)return json(res,401,{error:'Não conectado.'});if(busy||cleanerBusy)return json(res,409,{error:'Já existe uma operação em andamento.'});
    try{
      const body=await readBody(req) as {sourceId?:string;destinationId?:string;createName?:string;options?:any};const sourceId=String(body.sourceId||'');const destinationId=String(body.destinationId||'');const createName=String(body.createName||'').trim();const source=client.guilds.cache.get(sourceId);if(!source)return json(res,404,{error:'Servidor de origem não encontrado.'});
      let destination:Guild|undefined;if(createName)destination=await (client.guilds as any).create(createName) as Guild;else destination=client.guilds.cache.get(destinationId);if(!destination)return json(res,404,{error:'Servidor de destino não encontrado.'});if(destination.id===source.id)return json(res,400,{error:'Origem e destino precisam ser diferentes.'});if(!canManage(destination,client))return json(res,403,{error:'A conta não possui controle suficiente no servidor de destino.'});
      busy=true;progress={running:true,percent:1,stage:'Preparando',status:'Iniciando clonagem...',current:0,total:1,recent:[]};setProgressHandler(handleProgress);const startedAt=Date.now();addLog('CLONER',`Iniciando: ${source.name} → ${destination.name}`,'info');
      void(async()=>{
        try{
          handleProgress({type:'stage',stage:'reading',total:1,label:'Lendo servidor de origem'});
          const snapshot:any=await backup.create(source,{maxMessagesPerChannel:0,jsonSave:true,jsonBeautify:true,doNotBackup:[]});handleProgress({type:'stageComplete',stage:'reading'});
          const enabled=applyCloneSelection(snapshot,body.options||{});
          addLog('CLONER',`Opções: ${Object.entries(enabled).filter(([,v])=>v).map(([k])=>k).join(', ')}`,'info');
          await backup.load(snapshot,destination!,{clearGuildBeforeRestore:true,maxMessagesPerChannel:0});
          const channelCount=snapshot.channels.others.length+snapshot.channels.categories.reduce((sum:number,category:any)=>sum+category.children.length+1,0);
          progress.running=false;progress.percent=100;progress.stage='Concluído';progress.status='Clonagem concluída com sucesso.';progress.result={source:source.name,destination:destination!.name,channels:channelCount,roles:snapshot.roles.length,emojis:snapshot.emojis.length,elapsedSeconds:Math.round((Date.now()-startedAt)/1000)};addLog('CLONER',`Concluído em ${progress.result.elapsedSeconds}s`,'success');
        }catch(error:any){technicalLog('web-clone',error);progress.running=false;progress.stage='Erro';progress.status='Não foi possível concluir a clonagem.';progress.error=error?.message||'Erro inesperado';addLog('CLONER',progress.error,'error');}
        finally{setProgressHandler(null);busy=false;}
      })();
      return json(res,202,{ok:true,destination:{id:destination.id,name:destination.name}});
    }catch(error:any){busy=false;setProgressHandler(null);technicalLog('web-clone-start',error);addLog('CLONER',error?.message||'Não foi possível iniciar','error');return json(res,500,{error:error?.message||'Não foi possível iniciar.'});}
  }

  return json(res,404,{error:'Rota não encontrada.'});
}

const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.gif':'image/gif','.webp':'image/webp','.ico':'image/x-icon'};
async function staticFile(res:http.ServerResponse,pathname:string){const requested=pathname==='/'?'/index.html':pathname;const normalized=path.normalize(requested).replace(/^(\.\.(\/|\\|$))+/, '');const file=path.resolve(PUBLIC_DIR,'.'+normalized);if(!file.startsWith(PUBLIC_DIR)){res.writeHead(403);res.end('Forbidden');return;}try{const data=await fs.readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store, no-cache, must-revalidate','Pragma':'no-cache','Expires':'0'});res.end(data);}catch{const index=await fs.readFile(path.join(PUBLIC_DIR,'index.html'));res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store, no-cache, must-revalidate','Pragma':'no-cache','Expires':'0'});res.end(index);}}
const server=http.createServer(async(req,res)=>{const url=new URL(req.url||'/',`http://${req.headers.host||`${HOST}:${PORT}`}`);try{if(url.pathname.startsWith('/api/'))return await api(req,res,url.pathname);await staticFile(res,url.pathname);}catch(error:any){technicalLog('web-server',error);json(res,500,{error:'Erro interno.'});}});
server.listen(PORT,HOST,()=>{console.clear();console.log('\n  RYU TOOLS • WEB');console.log(`  http://${HOST}:${PORT}\n`);console.log('  Sessão local: a credencial fica somente em memória.');console.log('  Pressione CTRL+C para encerrar.\n');addLog('SISTEMA',`RYU TOOLS iniciado em http://${HOST}:${PORT}`,'success');});
