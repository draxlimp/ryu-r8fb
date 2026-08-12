import type {
    CategoryData,
    ChannelPermissionsData,
    CreateOptions,
    LoadOptions,
    MessageData,
    TextChannelData,
    ThreadChannelData,
    VoiceChannelData
} from './types';
import type {
    CategoryChannel,
    ChannelLogsQueryOptions,
    Collection,
    Guild,
    GuildChannelCreateOptions,
    Message,
    OverwriteData,
    Snowflake,
    TextChannel,
    VoiceChannel,
    NewsChannel,
    PremiumTier,
    ThreadChannel
} from 'discord.js-selfbot-v13';
import nodeFetch from 'node-fetch';
import { configOptions2, t } from '../utils/func'
import { emitProgress } from '../utils/progress';
import { technicalLog } from '../utils/logger';
const MaxBitratePerTier: Record<PremiumTier, number> = {
    NONE: 64000,
    TIER_1: 128000,
    TIER_2: 256000,
    TIER_3: 384000
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Modo conservador: mantém as chamadas em fila e dá um intervalo real entre elas.
// Isso prioriza estabilidade e respeito aos limites do Discord em vez de velocidade bruta.
const MIN_REQUEST_INTERVAL_MS = 1_350;
const REQUEST_JITTER_MS = 300;
const DEFAULT_RATE_LIMIT_WAIT_MS = 6_000;
let requestQueue: Promise<void> = Promise.resolve();
let globalCooldownUntil = 0;

function isRateLimitError(error: any): boolean {
    const status = Number(error?.status ?? error?.httpStatus ?? error?.response?.status ?? 0);
    const text = `${error?.code ?? ''} ${error?.message ?? ''} ${error?.rawError?.message ?? ''}`.toLowerCase();
    return status === 429 || text.includes('429') || text.includes('rate limit') || text.includes('rate_limit') || text.includes('too many requests');
}

function getRetryAfterMs(error: any, attempt: number): number {
    const raw =
        error?.retry_after ??
        error?.retryAfter ??
        error?.data?.retry_after ??
        error?.rawError?.retry_after ??
        error?.response?.data?.retry_after ??
        error?.response?.headers?.get?.('retry-after') ??
        error?.response?.headers?.['retry-after'];

    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
        // O Discord normalmente informa retry_after em segundos; alguns wrappers usam ms.
        const ms = parsed <= 120 ? parsed * 1000 : parsed;
        return Math.max(2_000, Math.min(120_000, Math.ceil(ms) + 750));
    }

    return Math.min(30_000, DEFAULT_RATE_LIMIT_WAIT_MS * Math.max(1, attempt));
}

async function runInRequestQueue<T>(operation: () => Promise<T>, timeoutMs: number, label: string): Promise<T> {
    let release!: () => void;
    const previous = requestQueue;
    requestQueue = new Promise<void>((resolve) => { release = resolve; });

    await previous;
    try {
        const cooldown = Math.max(0, globalCooldownUntil - Date.now());
        if (cooldown > 0) await sleep(cooldown);

        const jitter = Math.floor(Math.random() * REQUEST_JITTER_MS);
        await sleep(MIN_REQUEST_INTERVAL_MS + jitter);
        return await withOperationTimeout(label, operation, timeoutMs);
    } finally {
        release();
    }
}

class DiscordOperationTimeoutError extends Error {
    code = 'R8FB_OPERATION_TIMEOUT';
    constructor(public label: string, public timeoutMs: number) {
        super(`Timeout em ${label} após ${timeoutMs}ms`);
        this.name = 'DiscordOperationTimeoutError';
    }
}

async function withOperationTimeout<T>(label: string, operation: () => Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | null = null;
    try {
        return await Promise.race([
            operation(),
            new Promise<T>((_, reject) => {
                timer = setTimeout(() => reject(new DiscordOperationTimeoutError(label, timeoutMs)), timeoutMs);
            })
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export function isTransientDiscordError(error: any): boolean {
    const text = `${error?.code ?? ''} ${error?.errno ?? ''} ${error?.message ?? ''}`.toLowerCase();
    return (
        isRateLimitError(error) ||
        text.includes('premature close') ||
        text.includes('err_stream_premature_close') ||
        text.includes('econnreset') ||
        text.includes('etimedout') ||
        text.includes('socket hang up') ||
        text.includes('fetch failed') ||
        text.includes('network') ||
        text.includes('r8fb_operation_timeout') ||
        text.includes('timeout em')
    );
}

export async function retryDiscordOperation<T>(
    label: string,
    operation: () => Promise<T>,
    attempts = 4,
    baseDelayMs = 900,
    timeoutMs = 12_000
): Promise<T> {
    let lastError: any;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            return await runInRequestQueue(operation, timeoutMs, label);
        } catch (error: any) {
            lastError = error;
            technicalLog(`attempt:${label}:${attempt}/${attempts}`, error);

            if (isRateLimitError(error)) {
                const waitMs = getRetryAfterMs(error, attempt);
                globalCooldownUntil = Math.max(globalCooldownUntil, Date.now() + waitMs);
                emitProgress({
                    type: 'status',
                    label: `Pausa automática de ${Math.ceil(waitMs / 1000)}s • respeitando limite do Discord...`
                });
            }

            if (attempt >= attempts || !isTransientDiscordError(error)) throw error;

            if (!isRateLimitError(error)) {
                emitProgress({ type: 'retry', name: label });
                await sleep(baseDelayMs * attempt);
            }
        }
    }
    throw lastError;
}

async function safeDiscordOperation<T>(
    label: string,
    operation: () => Promise<T>,
    attempts = 3,
    timeoutMs = 10_000
): Promise<T | null> {
    try {
        return await retryDiscordOperation(label, operation, attempts, 900, timeoutMs);
    } catch (error: any) {
        technicalLog(`skip:${label}`, error);
        return null;
    }
}

async function runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<void>
): Promise<void> {
    let index = 0;
    const count = Math.max(1, Math.min(concurrency, items.length || 1));
    const workers = Array.from({ length: count }, async () => {
        while (true) {
            const current = index++;
            if (current >= items.length) return;
            await worker(items[current]);
        }
    });
    await Promise.all(workers);
}

/**
 * Gets the permissions for a channel
 */
export function fetchChannelPermissions(channel: TextChannel | VoiceChannel | CategoryChannel | NewsChannel) {
    const permissions: ChannelPermissionsData[] = [];

    try {
        /* Debug: Fetching channel permissions */
        if (configOptions2.Debug) {
            console.log('[Debug] Fetching channel permissions...');
        }

        channel.permissionOverwrites.cache
            .filter((p) => p.type === 'role')
            .forEach((perm) => {
                const role = channel.guild.roles.cache.get(perm.id);
                if (role) {
                    permissions.push({
                        roleName: role.name,
                        allow: perm.allow.bitfield.toString(),
                        deny: perm.deny.bitfield.toString()
                    });

                    /* Debug: Permission fetched successfully for role */
                    if (configOptions2.Debug) {
                        console.log(`[Debug] Permission fetched successfully for role ${role.name}:`, permissions[permissions.length - 1]);
                    }
                }
            });

        /* Debug: Channel permissions fetched successfully */
        if (configOptions2.Debug) {
            console.log('[Debug] Channel permissions fetched successfully:', permissions);
        }
    } catch (error) {
        technicalLog(`permissions:${channel.name}`, error);
    }

    return permissions;
}


/**
 * Fetches the voice channel data that is necessary for the backup
 */
export async function fetchVoiceChannelData(channel: VoiceChannel) {
    return new Promise<VoiceChannelData>(async (resolve) => {
        let channelData: VoiceChannelData; 

        try {
            /* Debug: Fetching voice channel data */
            if (configOptions2.Debug) {
                console.log('[Debug] Fetching voice channel data...');
            }

            channelData = {
                type: 'GUILD_VOICE',
                name: channel.name,
                bitrate: channel.bitrate,
                userLimit: channel.userLimit,
                parent: channel.parent ? channel.parent.name : null,
                permissions: fetchChannelPermissions(channel)
            };

            /* Debug: Voice channel data fetched successfully */
            if (configOptions2.Debug) {
                console.log('[Debug] Voice channel data fetched successfully:', channelData);
            }

            resolve(channelData);
        } catch (error) {
            technicalLog(`voice:${channel.name}`, error);
            resolve(channelData);
        }
    });
}


export async function fetchChannelMessages(channel: TextChannel | NewsChannel | ThreadChannel, options: CreateOptions): Promise<MessageData[]> {
    const messageCount = isNaN(options.maxMessagesPerChannel) ? 10 : Math.max(0, options.maxMessagesPerChannel);
    if (messageCount <= 0) return [];

    const messages: MessageData[] = [];
    const fetchOptions: ChannelLogsQueryOptions = { limit: Math.min(100, messageCount) };
    let lastMessageId: Snowflake | undefined;

    while (messages.length < messageCount) {
        if (lastMessageId) fetchOptions.before = lastMessageId;

        let fetched: Collection<Snowflake, Message>;
        try {
            fetched = await retryDiscordOperation(
                `ler mensagens de ${channel.name}`,
                () => channel.messages.fetch(fetchOptions),
                3,
                900
            );
        } catch (error) {
            // Mensagens são opcionais. Uma falha de rede não deve abortar a estrutura do servidor.
            return messages;
        }

        if (!fetched.size) break;
        lastMessageId = fetched.last()?.id;
        if (!lastMessageId) break;

        for (const msg of fetched.values()) {
            if (!msg.author || messages.length >= messageCount) break;

            const files = await Promise.all(msg.attachments.map(async (a) => {
                let attach = a.url;
                if (a.url && options.saveImages === 'base64') {
                    try {
                        attach = (await nodeFetch(a.url).then((res) => res.buffer())).toString('base64');
                    } catch {}
                }
                return { name: a.name, attachment: attach };
            }));

            messages.push({
                username: msg.author.username,
                avatar: msg.author.displayAvatarURL(),
                content: msg.cleanContent,
                embeds: msg.embeds,
                files,
                pinned: msg.pinned
            });
        }

        if (fetched.size < fetchOptions.limit) break;
    }

    return messages;
}

/**
 * Fetches the text channel data that is necessary for the backup
 */
export async function fetchTextChannelData(channel: TextChannel | NewsChannel, options: CreateOptions) {
    return new Promise<TextChannelData>(async (resolve) => {
        const channelData: TextChannelData = {
            type: channel.type,
            name: channel.name,
            nsfw: channel.nsfw,
            rateLimitPerUser: channel.type === 'GUILD_TEXT' ? channel.rateLimitPerUser : undefined,
            parent: channel.parent ? channel.parent.name : null,
            topic: channel.topic,
            permissions: fetchChannelPermissions(channel),
            messages: [],
            isNews: channel.type === 'GUILD_NEWS',
            threads: []
        };

        // Debugging: Print channel data
        if (configOptions2.Debug) {
            console.log('[Debug] Fetching channel data...');
            console.log(channelData);
        }

        /* Threads continuam sendo clonadas; mensagens só são consultadas quando > 0. */
        const shouldFetchMessages = Number(options.maxMessagesPerChannel) > 0;
        if (channel.threads.cache.size > 0) {
            if (configOptions2.Debug) {
                console.log('[Debug] Fetching thread data...');
            }
            await Promise.all(channel.threads.cache.map(async (thread) => {
                const threadData: ThreadChannelData = {
                    type: thread.type,
                    name: thread.name,
                    archived: thread.archived,
                    autoArchiveDuration: thread.autoArchiveDuration,
                    locked: thread.locked,
                    rateLimitPerUser: thread.rateLimitPerUser,
                    messages: []
                };
                try {
                    threadData.messages = shouldFetchMessages
                        ? await fetchChannelMessages(thread, options)
                        : [];

                    // Debugging: Print thread data
                    if (configOptions2.Debug) {
                        console.log(`[Debug] Fetched ${threadData.messages.length} messages for thread ${thread.name}`);
                    }

                    channelData.threads.push(threadData);
                } catch (error) {
                    technicalLog(`thread:${thread.name}`, error);
                    channelData.threads.push(threadData);
                }
            }));
        }

        /* Fetch channel messages */
        try {
            if (configOptions2.Debug) {
                console.log('[Debug] Fetching channel messages...');
            }
           
            if (configOptions2.Debug) {
                console.log(`[Debug] Fetched ${channelData.messages.length} messages for channel ${channel.name}`);
            }
            resolve(channelData);
        } catch (error) {
            technicalLog(`messages:${channel.name}`, error);
            resolve(channelData);
        }
    });
}

/**
 * Creates a category for the guild
 */
export async function loadCategory(categoryData: CategoryData, guild: Guild) {
    const category = await retryDiscordOperation(
        `criar categoria ${categoryData.name}`,
        async () => {
            const existing = guild.channels.cache.find(
                (ch) => ch.type === 'GUILD_CATEGORY' && ch.name === categoryData.name
            ) as CategoryChannel | undefined;
            if (existing) return existing;
            return guild.channels.create(categoryData.name, { type: 'GUILD_CATEGORY' }) as Promise<CategoryChannel>;
        }
    );

    const finalPermissions: OverwriteData[] = [];
    categoryData.permissions.forEach((perm) => {
        const role = guild.roles.cache.find((r) => r.name === perm.roleName);
        if (role) {
            finalPermissions.push({ id: role.id, allow: BigInt(perm.allow), deny: BigInt(perm.deny) });
        }
    });

    await safeDiscordOperation(
        `aplicar permissões em ${categoryData.name}`,
        () => category.permissionOverwrites.set(finalPermissions) as any
    );
    return category;
}

/**
 * Create a channel and returns it
 */
export async function loadChannel(
    channelData: TextChannelData | VoiceChannelData,
    guild: Guild,
    category?: CategoryChannel,
    options?: LoadOptions
) {
    const loadOptions = options ?? ({ maxMessagesPerChannel: 0 } as LoadOptions);

    if (channelData.name.startsWith("ticket-") && configOptions2.ignoreTickets) {
        emitProgress({ type: 'status', stage: 'channels', label: `Ignorando ${channelData.name}` });
        return null;
    }

    const loadMessages = async (channel: TextChannel | ThreadChannel, messages: MessageData[]): Promise<void> => {
        if (!messages.length || !loadOptions.maxMessagesPerChannel) return;

        try {
            const webhook = await (channel as unknown as TextChannel).createWebhook('R8FB Backup', {
                avatar: channel.client.user.displayAvatarURL()
            });

            const selected = messages
                .filter((m) => m.content.length > 0 || m.embeds.length > 0 || m.files.length > 0)
                .reverse()
                .slice(-loadOptions.maxMessagesPerChannel);

            for (const msg of selected) {
                const sentMsg = await webhook.send({
                    content: msg.content,
                    username: msg.username,
                    avatarURL: msg.avatar,
                    embeds: msg.embeds,
                    files: msg.files,
                    allowedMentions: loadOptions.allowedMentions
                }).catch(() => null);

                if (msg.pinned && sentMsg) {
                    await (sentMsg as Message).pin().catch(() => {});
                }
            }

            await webhook.delete().catch(() => {});
        } catch {
            // Mensagens antigas são opcionais; a estrutura do canal continua sendo clonada.
        }
    };

    const createOptions: GuildChannelCreateOptions = {
        type: null,
        parent: category
    };

    if (channelData.type === 'GUILD_TEXT' || channelData.type === 'GUILD_NEWS') {
        createOptions.topic = (channelData as TextChannelData).topic;
        createOptions.nsfw = (channelData as TextChannelData).nsfw;
        createOptions.rateLimitPerUser = (channelData as TextChannelData).rateLimitPerUser;
        createOptions.type =
            (channelData as TextChannelData).isNews && guild.features.includes('NEWS') ? 'GUILD_NEWS' : 'GUILD_TEXT';
    } else if (channelData.type === 'GUILD_VOICE') {
        let bitrate = (channelData as VoiceChannelData).bitrate;
        const bitrates = Object.values(MaxBitratePerTier);
        while (bitrate > MaxBitratePerTier[guild.premiumTier]) {
            const tierIndex = Object.keys(MaxBitratePerTier).indexOf(guild.premiumTier);
            if (tierIndex <= 0) {
                bitrate = MaxBitratePerTier[guild.premiumTier];
                break;
            }
            bitrate = bitrates[tierIndex - 1];
        }
        createOptions.bitrate = bitrate;
        if ((channelData as VoiceChannelData).userLimit <= 99) {
            createOptions.userLimit = (channelData as VoiceChannelData).userLimit;
        }
        createOptions.type = 'GUILD_VOICE';
    }

    try {
        const channel = await retryDiscordOperation(`criar canal ${channelData.name}`, async () => {
            const existing = guild.channels.cache.find((ch) => {
                const sameParent = category ? ch.parentId === category.id : !ch.parentId;
                return ch.name === channelData.name && sameParent && ch.type === createOptions.type;
            });
            if (existing) return existing;
            return guild.channels.create(channelData.name, createOptions);
        });

        const finalPermissions: OverwriteData[] = [];
        channelData.permissions.forEach((perm) => {
            const role = guild.roles.cache.find((r) => r.name === perm.roleName);
            if (role) {
                finalPermissions.push({
                    id: role.id,
                    allow: BigInt(perm.allow),
                    deny: BigInt(perm.deny)
                });
            }
        });
        await safeDiscordOperation(`aplicar permissões em ${channelData.name}`, () => channel.permissionOverwrites.set(finalPermissions) as any);

        if (channelData.type === 'GUILD_TEXT') {
            const textData = channelData as TextChannelData;
            if (textData.threads.length > 0) {
                for (const threadData of textData.threads) {
                    emitProgress({ type: 'status', stage: 'channels', label: `Criando thread: ${threadData.name}` });
                    try {
                        const thread = await retryDiscordOperation(
                            `criar thread ${threadData.name}`,
                            () => (channel as TextChannel).threads.create({
                                name: threadData.name,
                                autoArchiveDuration: threadData.autoArchiveDuration
                            })
                        );
                        await loadMessages(thread, threadData.messages);
                    } catch (error) {
                        technicalLog(`thread-create:${threadData.name}`, error);
                    }
                }
            }

            await loadMessages(channel as TextChannel, textData.messages).catch(() => {});
        }

        return channel;
    } catch (error) {
        technicalLog(`load-channel:${channelData.name}`, error);
        return null;
    }
}

/**
 * Delete all roles, all channels, all emojis, etc... of a guild
 */
export async function clearGuild(guild: Guild) {
    const channels = [...guild.channels.cache.values()];
    const roles = [...guild.roles.cache.values()].filter((role) => !role.managed && role.id !== guild.id);
    const emojis = [...guild.emojis.cache.values()];
    const total = Math.max(1, channels.length + roles.length + emojis.length);
    let done = 0;

    emitProgress({ type: 'stage', stage: 'cleaning', total, label: 'Limpando servidor de destino' });

    const report = (name: string, ok: boolean) => {
        done++;
        emitProgress({ type: 'item', stage: 'cleaning', name, ok, current: done, total });
    };

    // Canais podem ser removidos em paralelo limitado. Isso reduz bastante o tempo sem
    // disparar dezenas de requests simultâneos.
    await runWithConcurrency(channels, 1, async (channel) => {
        const result = await safeDiscordOperation(
            `excluir canal ${channel.name}`,
            () => channel.delete() as any,
            2,
            6_500
        );
        report(`Canal: ${channel.name}`, Boolean(result));
    });

    await runWithConcurrency(roles, 1, async (role) => {
        const result = await safeDiscordOperation(
            `excluir cargo ${role.name}`,
            () => role.delete() as any,
            2,
            6_500
        );
        report(`Cargo: ${role.name}`, Boolean(result));
    });

    await runWithConcurrency(emojis, 1, async (emoji) => {
        const result = await safeDiscordOperation(
            `excluir emoji ${emoji.name ?? emoji.id}`,
            () => emoji.delete() as any,
            2,
            6_500
        );
        report(`Emoji: ${emoji.name ?? emoji.id}`, Boolean(result));
    });

    // Webhooks dos canais desaparecem junto com os próprios canais. Buscar webhooks,
    // integrações e executar uma longa sequência de resets aqui fazia a tela ficar em
    // 64/64 sem avançar. Os dados que precisam ser restaurados são aplicados na etapa
    // de configuração logo depois da limpeza.
    emitProgress({ type: 'stageComplete', stage: 'cleaning' });
}

