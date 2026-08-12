import Discord, { Client, Guild } from 'discord.js-selfbot-v13';
import backup from '../src/src/index';

export const maxDuration = 60;

type ApiReq = any;
type ApiRes = any;

function send(res: ApiRes, status: number, data: any) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(data);
}

function tokenFrom(req: ApiReq) {
  const header = req.headers?.['x-ryu-token'];
  return String(Array.isArray(header) ? header[0] : header || req.body?.token || '').trim();
}

function pathFrom(req: ApiReq) {
  const p = req.query?.path;
  return (Array.isArray(p) ? p : [p].filter(Boolean)).join('/');
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, ms = 18000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Tempo limite ao conectar com a API do Discord.')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function createClient(token: string) {
  if (!token) throw new Error('Sessão não encontrada. Conecte novamente.');
  const client = new Discord.Client({ checkUpdate: false, partials: [] });
  await withTimeout(client.login(token), 20000);
  await client.guilds.fetch().catch(() => undefined);
  return client;
}

async function usingClient<T>(token: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = await createClient(token);
  try {
    return await run(client);
  } finally {
    try { client.destroy(); } catch {}
  }
}

function canManage(guild: Guild, client: Client) {
  if (guild.ownerId === client.user?.id) return true;
  try {
    const member = guild.members.cache.get(client.user!.id);
    return Boolean(member?.permissions.has('ADMINISTRATOR'));
  } catch {
    return false;
  }
}

function guildView(guild: Guild, client: Client) {
  return {
    id: guild.id,
    name: guild.name,
    icon: guild.iconURL({ dynamic: true, size: 128 }) || null,
    owner: guild.ownerId === client.user?.id,
    manageable: canManage(guild, client),
    channels: guild.channels.cache.size,
    roles: guild.roles.cache.size,
    emojis: guild.emojis.cache.size,
  };
}

function privateChannels(client: Client): any[] {
  const map = new Map<string, any>();
  for (const ch of (client as any).channels?.cache?.values?.() || []) {
    const type = String(ch?.type || '');
    if (type === 'DM' || type === 'GROUP_DM') map.set(String(ch.id), ch);
  }
  const extra = (client as any).privateChannels;
  if (extra?.values) for (const ch of extra.values()) map.set(String(ch.id), ch);
  else if (Array.isArray(extra)) for (const ch of extra) map.set(String(ch.id), ch);
  return [...map.values()];
}

async function friendCatalog(client: Client) {
  const relationships: any = (client as any).relationships;
  if (!relationships) return [];
  await relationships.fetch?.().catch(() => undefined);
  const cache = relationships.friendCache;
  const ids: string[] = cache?.keys ? [...cache.keys()].map(String) : [];
  const items: any[] = [];
  for (const id of ids) {
    let user: any = cache?.get?.(id);
    if (user?.user) user = user.user;
    if (!user?.username) user = (client as any).users?.cache?.get?.(id);
    if (!user?.username) user = await (client as any).users?.fetch?.(id).catch(() => null);
    const name = user?.globalName || user?.displayName || user?.username || `Usuário ${id}`;
    const icon = user?.displayAvatarURL?.({ dynamic: true, size: 128 }) || user?.avatarURL?.({ dynamic: true, size: 128 }) || null;
    items.push({ id, name, icon, meta: user?.username ? `@${user.username} • ${id}` : `ID ${id}` });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

function privateCatalog(client: Client) {
  return privateChannels(client).map((ch: any) => {
    const recipient = ch?.recipient;
    const recipients = ch?.recipients;
    const groupNames = recipients?.values ? [...recipients.values()].map((u: any) => u.globalName || u.username).filter(Boolean) : [];
    const name = recipient?.globalName || recipient?.username || ch?.name || (groupNames.length ? groupNames.slice(0, 3).join(', ') : 'Conversa privada');
    const icon = ch?.iconURL?.({ dynamic: true, size: 128 }) || recipient?.displayAvatarURL?.({ dynamic: true, size: 128 }) || recipient?.avatarURL?.({ dynamic: true, size: 128 }) || null;
    const isGroup = String(ch?.type || '') === 'GROUP_DM';
    return { id: String(ch.id), name, icon, meta: `${isGroup ? 'Grupo' : 'DM'} • ${ch.id}`, badge: isGroup ? 'GRUPO' : 'DM' };
  }).sort((a: any, b: any) => a.name.localeCompare(b.name));
}

function serverCatalog(client: Client, forLeave = false) {
  return [...client.guilds.cache.values()].map((g) => ({
    id: g.id,
    name: g.name,
    icon: g.iconURL({ dynamic: true, size: 128 }) || null,
    meta: `${g.channels.cache.size} canais • ${g.memberCount || 0} membros`,
    badge: g.ownerId === client.user!.id ? 'DONO' : undefined,
    disabled: Boolean(forLeave && g.ownerId === client.user!.id),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

async function fetchOwnMessages(client: Client, channel: any, max = 40) {
  const found: any[] = [];
  let before: string | undefined;
  let pages = 0;
  if (!channel?.messages?.fetch || !client.user) return found;
  while (found.length < max && pages < 4) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
    if (!batch) break;
    const arr = [...batch.values()];
    if (!arr.length) break;
    for (const msg of arr) {
      if (msg.author?.id === client.user.id) found.push(msg);
      if (found.length >= max) break;
    }
    before = arr[arr.length - 1]?.id;
    pages += 1;
    if (arr.length < 100 || !before) break;
  }
  return found;
}

async function cleanServerMessages(client: Client, guildId: string) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) throw new Error('Servidor não encontrado.');
  const messages: any[] = [];
  for (const ch of guild.channels.cache.values()) {
    if (messages.length >= 40) break;
    const type = String((ch as any).type || '');
    if ((type === 'GUILD_TEXT' || type === 'GUILD_NEWS') && (ch as any).messages?.fetch) {
      messages.push(...await fetchOwnMessages(client, ch, Math.max(1, 40 - messages.length)));
    }
  }
  let deleted = 0, errors = 0;
  for (const msg of messages.slice(0, 40)) {
    try { await msg.delete(); deleted++; } catch { errors++; }
    await delay(180);
  }
  return { deleted, errors, scanned: messages.length, hasMore: messages.length >= 40 };
}

async function cleanDmMessages(client: Client, channelId: string) {
  const channel = privateChannels(client).find((ch: any) => String(ch.id) === String(channelId));
  if (!channel) throw new Error('Conversa não encontrada.');
  const messages = await fetchOwnMessages(client, channel, 40);
  let deleted = 0, errors = 0;
  for (const msg of messages.slice(0, 40)) {
    try { await msg.delete(); deleted++; } catch { errors++; }
    await delay(180);
  }
  return { deleted, errors, scanned: messages.length, hasMore: messages.length >= 40 };
}

async function removeFriend(client: Client, id: string) {
  const relationships: any = (client as any).relationships;
  if (!relationships) throw new Error('Gerenciador de amizades indisponível.');
  await relationships.fetch?.().catch(() => undefined);
  const result = await relationships.deleteFriend(id);
  return { deleted: result === false ? 0 : 1, errors: result === false ? 1 : 0, hasMore: false };
}

async function leaveGuild(client: Client, id: string) {
  const guild = client.guilds.cache.get(id);
  if (!guild) throw new Error('Servidor não encontrado.');
  if (guild.ownerId === client.user?.id) throw new Error('Você é proprietário desse servidor.');
  await guild.leave();
  return { deleted: 1, errors: 0, hasMore: false };
}

function applyCloneSelection(snapshot: any, options: any) {
  const enabled = {
    channels: options?.channels !== false,
    roles: options?.roles !== false,
    categories: options?.categories !== false,
    permissions: options?.permissions !== false,
    emojis: options?.emojis !== false,
  };
  if (!enabled.roles) snapshot.roles = [];
  if (!enabled.emojis) snapshot.emojis = [];
  if (!enabled.channels) snapshot.channels = { categories: [], others: [] };
  if (enabled.channels && !enabled.categories) {
    snapshot.channels.others = [...snapshot.channels.others, ...snapshot.channels.categories.flatMap((c: any) => c.children || [])];
    snapshot.channels.categories = [];
  }
  if (!enabled.permissions) {
    snapshot.roles = (snapshot.roles || []).map((r: any) => ({ ...r, permissions: '0' }));
    snapshot.channels.categories = (snapshot.channels.categories || []).map((c: any) => ({ ...c, permissions: [], children: (c.children || []).map((ch: any) => ({ ...ch, permissions: [] })) }));
    snapshot.channels.others = (snapshot.channels.others || []).map((ch: any) => ({ ...ch, permissions: [] }));
  }
  return enabled;
}

export default async function handler(req: ApiReq, res: ApiRes) {
  const route = pathFrom(req);
  const method = String(req.method || 'GET').toUpperCase();

  if (route === '_proxy-status') return send(res, 200, { ok: true, configured: true, mode: 'vercel-stateless' });
  if (route === 'latency' && method === 'GET') return send(res, 200, { latency: 0, mode: 'http' });
  if (route === 'logout' && method === 'POST') return send(res, 200, { ok: true });
  if (route === 'progress' && method === 'GET') return send(res, 200, { running: false, percent: 0, stage: 'Pronto', status: 'Modo Vercel', current: 0, total: 0, recent: [] });
  if (route === 'logs' && method === 'GET') return send(res, 200, { logs: [] });
  if (route === 'clean/status' && method === 'GET') return send(res, 200, { running: false, percent: 0, status: 'Pronto para executar.', total: 0, processed: 0, deleted: 0, errors: 0, monitor: false, mode: 'messages' });

  try {
    if (route === 'login' && method === 'POST') {
      const token = tokenFrom(req);
      if (!token) return send(res, 400, { error: 'Informe o token.' });
      const data = await usingClient(token, async (client) => ({
        ok: true,
        user: {
          id: client.user!.id,
          username: client.user!.username,
          avatar: client.user!.displayAvatarURL({ dynamic: true, size: 128 }),
          guilds: client.guilds.cache.size,
        },
      }));
      return send(res, 200, data);
    }

    const token = tokenFrom(req);
    if (!token) return send(res, 401, { error: 'Sessão expirada. Conecte novamente.' });

    if (route === 'status' && method === 'GET') {
      const data = await usingClient(token, async (client) => ({ connected: true, busy: false, user: {
        id: client.user!.id,
        username: client.user!.username,
        avatar: client.user!.displayAvatarURL({ dynamic: true, size: 128 }),
        guilds: client.guilds.cache.size,
      }}));
      return send(res, 200, data);
    }

    if (route === 'stats' && method === 'GET') {
      const data = await usingClient(token, async (client) => {
        const relationships: any = (client as any).relationships;
        await relationships?.fetch?.().catch(() => undefined);
        const friends = Number(relationships?.friendCache?.size ?? relationships?.cache?.filter?.((r: any) => r.type === 1)?.size ?? 0);
        const dms = privateChannels(client).length;
        const roles = [...client.guilds.cache.values()].reduce((sum, g) => sum + g.roles.cache.filter((r) => !r.managed).size, 0);
        return { guilds: client.guilds.cache.size, friends, dms, roles };
      });
      return send(res, 200, data);
    }

    if (route === 'guilds' && method === 'GET') {
      const data = await usingClient(token, async (client) => ({ guilds: [...client.guilds.cache.values()].sort((a, b) => a.name.localeCompare(b.name)).map((g) => guildView(g, client)) }));
      return send(res, 200, data);
    }

    if (route.startsWith('clean/catalog/') && method === 'GET') {
      const kind = route.split('/').pop() || '';
      const data = await usingClient(token, async (client) => {
        if (kind === 'servers') return { items: serverCatalog(client, false) };
        if (kind === 'leave') return { items: serverCatalog(client, true) };
        if (kind === 'dms') return { items: privateCatalog(client) };
        if (kind === 'friends') return { items: await friendCatalog(client) };
        throw new Error('Catálogo inválido.');
      });
      return send(res, 200, data);
    }

    if (route === 'clean/monitor' && method === 'POST') {
      return send(res, 200, { running: false, percent: 0, status: 'Na Vercel, o monitor !cl funciona somente durante uma execução ativa.', total: 0, processed: 0, deleted: 0, errors: 0, monitor: false, mode: 'messages' });
    }

    if (route === 'clean/start' && method === 'POST') {
      const scope = String(req.body?.scope || '');
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).filter(Boolean).slice(0, 50) : [];
      if (!['servers', 'dms', 'friends', 'leave'].includes(scope)) return send(res, 400, { error: 'Escopo inválido.' });
      if (!ids.length) return send(res, 400, { error: 'Selecione pelo menos um item.' });
      const result = await usingClient(token, async (client) => {
        let deleted = 0, errors = 0;
        const results: any[] = [];
        for (const id of ids) {
          try {
            const item = scope === 'servers' ? await cleanServerMessages(client, id)
              : scope === 'dms' ? await cleanDmMessages(client, id)
              : scope === 'friends' ? await removeFriend(client, id)
              : await leaveGuild(client, id);
            deleted += item.deleted || 0;
            errors += item.errors || 0;
            results.push({ id, ok: true, ...item });
          } catch (error: any) {
            errors += 1;
            results.push({ id, ok: false, deleted: 0, errors: 1, hasMore: false, error: error?.message || 'Falha na operação.' });
          }
        }
        return { ok: true, scope, total: ids.length, processed: ids.length, deleted, errors, results };
      });
      return send(res, 200, result);
    }

    if (route === 'clone' && method === 'POST') {
      const sourceId = String(req.body?.sourceId || '');
      const destinationId = String(req.body?.destinationId || '');
      const createName = String(req.body?.createName || '').trim();
      if (!sourceId) return send(res, 400, { error: 'Escolha o servidor de origem.' });
      const startedAt = Date.now();
      const result = await usingClient(token, async (client) => {
        const source = client.guilds.cache.get(sourceId);
        if (!source) throw new Error('Servidor de origem não encontrado.');
        let destination: Guild | undefined;
        if (createName) destination = await (client.guilds as any).create(createName) as Guild;
        else destination = client.guilds.cache.get(destinationId);
        if (!destination) throw new Error('Servidor de destino não encontrado.');
        if (destination.id === source.id) throw new Error('Origem e destino precisam ser diferentes.');
        if (!canManage(destination, client)) throw new Error('A conta não possui controle suficiente no servidor de destino.');

        const snapshot: any = await backup.create(source, { maxMessagesPerChannel: 0, jsonSave: false, jsonBeautify: false, doNotBackup: [] });
        applyCloneSelection(snapshot, req.body?.options || {});
        await backup.load(snapshot, destination, { clearGuildBeforeRestore: true, maxMessagesPerChannel: 0 });
        const channelCount = (snapshot.channels?.others?.length || 0) + (snapshot.channels?.categories || []).reduce((sum: number, category: any) => sum + (category.children?.length || 0) + 1, 0);
        return {
          ok: true,
          destination: { id: destination.id, name: destination.name },
          progress: {
            running: false, percent: 100, stage: 'Concluído', status: 'Clonagem concluída com sucesso.', current: 1, total: 1, recent: [],
            result: { source: source.name, destination: destination.name, channels: channelCount, roles: snapshot.roles?.length || 0, emojis: snapshot.emojis?.length || 0, elapsedSeconds: Math.round((Date.now() - startedAt) / 1000) },
          },
        };
      });
      return send(res, 200, result);
    }

    return send(res, 404, { error: 'Rota não encontrada.' });
  } catch (error: any) {
    const msg = String(error?.message || 'Erro interno.');
    const auth = /token|login|auth|401|credential/i.test(msg);
    return send(res, auth ? 401 : 500, { error: auth ? 'Não foi possível conectar. Verifique a credencial.' : msg });
  }
}
