import type { Emoji, Guild, Role, VoiceChannel } from 'discord.js-selfbot-v13';
import type { BackupData, CategoryData, LoadOptions, TextChannelData, VoiceChannelData } from './types';
import { loadCategory, loadChannel, retryDiscordOperation } from './util';
import { emitProgress } from '../utils/progress';
import { technicalLog } from '../utils/logger';
/**
 * Restores the guild configuration
 */
export const loadConfig = async (guild: Guild, backupData: BackupData): Promise<Guild[]> => {
    const results: Guild[] = [];
    const tasks: Array<{ label: string; op: () => Promise<Guild> }> = [];

    if (backupData.name) tasks.push({ label: 'Nome do servidor', op: () => guild.setName(backupData.name) });

    if (backupData.iconBase64) tasks.push({ label: 'Ícone', op: () => guild.setIcon(Buffer.from(backupData.iconBase64, 'base64')) });
    else if (backupData.iconURL) tasks.push({ label: 'Ícone', op: () => guild.setIcon(backupData.iconURL) });
    else tasks.push({ label: 'Removendo ícone antigo', op: () => guild.setIcon(null) });

    if (backupData.splashBase64) tasks.push({ label: 'Splash', op: () => guild.setSplash(Buffer.from(backupData.splashBase64, 'base64')) });
    else if (backupData.splashURL) tasks.push({ label: 'Splash', op: () => guild.setSplash(backupData.splashURL) });
    else tasks.push({ label: 'Removendo splash antigo', op: () => guild.setSplash(null) });

    if (backupData.bannerBase64) tasks.push({ label: 'Banner', op: () => guild.setBanner(Buffer.from(backupData.bannerBase64, 'base64')) });
    else if (backupData.bannerURL) tasks.push({ label: 'Banner', op: () => guild.setBanner(backupData.bannerURL) });
    else tasks.push({ label: 'Removendo banner antigo', op: () => guild.setBanner(null) });

    if (backupData.verificationLevel) tasks.push({ label: 'Verificação', op: () => guild.setVerificationLevel(backupData.verificationLevel) });
    if (backupData.defaultMessageNotifications) tasks.push({ label: 'Notificações', op: () => guild.setDefaultMessageNotifications(backupData.defaultMessageNotifications) });
    if (backupData.explicitContentFilter && guild.features.includes('COMMUNITY')) {
        tasks.push({ label: 'Filtro de conteúdo', op: () => guild.setExplicitContentFilter(backupData.explicitContentFilter) });
    }

    const total = Math.max(1, tasks.length);
    let current = 0;
    emitProgress({ type: 'stage', stage: 'config', total, label: 'Aplicando configurações' });

    for (const task of tasks) {
        let ok = false;
        try {
            results.push(await retryDiscordOperation(task.label, task.op, 2, 200, 7_000));
            ok = true;
        } catch (error) {
            technicalLog(`config:${task.label}`, error);
        }
        current++;
        emitProgress({ type: 'item', stage: 'config', name: task.label, ok, current, total });
    }

    emitProgress({ type: 'stageComplete', stage: 'config' });
    return results;
};

/**
 * Restore the guild roles
 */
export const loadRoles = async (guild: Guild, backupData: BackupData): Promise<Role[]> => {
    const created: Role[] = [];
    const total = Math.max(1, backupData.roles.length);
    let current = 0;
    emitProgress({ type: 'stage', stage: 'roles', total, label: 'Criando cargos' });

    for (const roleData of backupData.roles) {
        let ok = false;
        try {
            if (roleData.isEveryone) {
                const everyoneRole = guild.roles.cache.get(guild.id);
                if (everyoneRole) {
                    const edited = await retryDiscordOperation(
                        'aplicar permissões do @everyone',
                        () => everyoneRole.edit({ permissions: BigInt(roleData.permissions) })
                    );
                    created.push(edited);
                    ok = true;
                }
            } else {
                const role = await retryDiscordOperation(
                    `criar cargo ${roleData.name}`,
                    async () => {
                        const existing = guild.roles.cache.find((r) => !r.managed && r.name === roleData.name);
                        if (existing) return existing;
                        return guild.roles.create({
                            name: roleData.name,
                            color: roleData.color,
                            hoist: roleData.hoist,
                            permissions: BigInt(roleData.permissions),
                            mentionable: roleData.mentionable
                        });
                    }
                );
                created.push(role);
                ok = true;
            }
        } catch (error) {
            technicalLog(`role:${roleData.name}`, error);
        }

        current++;
        emitProgress({ type: 'item', stage: 'roles', name: roleData.name, ok, current, total });
    }

    emitProgress({ type: 'stageComplete', stage: 'roles' });
    return created;
};

/**
 * Restore the guild channels
 */
export const loadChannels = async (guild: Guild, backupData: BackupData, options: LoadOptions): Promise<unknown[]> => {
    const loaded: unknown[] = [];
    const channelItems = backupData.channels.categories.reduce(
        (sum, category) => sum + 1 + category.children.length,
        0
    ) + backupData.channels.others.length;
    const total = Math.max(1, channelItems);
    let current = 0;
    emitProgress({ type: 'stage', stage: 'channels', total, label: 'Criando categorias e canais' });

    for (const categoryData of backupData.channels.categories) {
        let categoryOk = false;
        let createdCategory: any = null;
        try {
            createdCategory = await loadCategory(categoryData, guild);
            loaded.push(createdCategory);
            categoryOk = true;
        } catch (error) {
            technicalLog(`category:${categoryData.name}`, error);
        }
        current++;
        emitProgress({ type: 'item', stage: 'channels', name: `Categoria: ${categoryData.name}`, ok: categoryOk, current, total });

        if (createdCategory) {
            for (const channelData of categoryData.children) {
                let ok = false;
                try {
                    const channel = await loadChannel(channelData, guild, createdCategory, options);
                    if (channel) {
                        loaded.push(channel);
                        ok = true;
                    }
                } catch (error) {
                    technicalLog(`channel:${channelData.name}`, error);
                }
                current++;
                emitProgress({ type: 'item', stage: 'channels', name: `Canal: ${channelData.name}`, ok, current, total });
                    }
        } else {
            // Mantém o progresso coerente mesmo se uma categoria inteira não puder ser criada.
            current += categoryData.children.length;
        }
    }

    for (const channelData of backupData.channels.others) {
        let ok = false;
        try {
            const channel = await loadChannel(channelData, guild, undefined, options);
            if (channel) {
                loaded.push(channel);
                ok = true;
            }
        } catch (error) {
            technicalLog(`channel:${channelData.name}`, error);
        }
        current++;
        emitProgress({ type: 'item', stage: 'channels', name: `Canal: ${channelData.name}`, ok, current, total });
    }

    emitProgress({ type: 'stageComplete', stage: 'channels' });
    return loaded;
};

/**
 * Restore the afk configuration
 */
export const loadAFK = async (guild: Guild, backupData: BackupData): Promise<Guild[]> => {
    const results: Guild[] = [];
    if (!backupData.afk) return results;

    const voice = guild.channels.cache.find(
        (ch) => ch.name === backupData.afk.name && ch.type === 'GUILD_VOICE'
    ) as VoiceChannel | undefined;

    if (voice) {
        try {
            results.push(await retryDiscordOperation('aplicar canal AFK', () => guild.setAFKChannel(voice), 2, 200, 7_000));
        } catch (error) {
            technicalLog('afk-channel', error);
        }
    }

    try {
        results.push(await retryDiscordOperation('aplicar timeout AFK', () => guild.setAFKTimeout(backupData.afk.timeout), 2, 200, 7_000));
    } catch (error) {
        technicalLog('afk-timeout', error);
    }

    return results;
};

/**
 * Restore guild emojis
 */
export const loadEmojis = async (guild: Guild, backupData: BackupData): Promise<Emoji[]> => {
    const created: Emoji[] = [];
    const total = Math.max(1, backupData.emojis.length);
    let current = 0;
    emitProgress({ type: 'stage', stage: 'emojis', total, label: 'Criando emojis' });

    for (const emoji of backupData.emojis) {
        let ok = false;
        try {
            const item = await retryDiscordOperation(
                `criar emoji ${emoji.name}`,
                async () => {
                    const existing = guild.emojis.cache.find((e) => e.name === emoji.name);
                    if (existing) return existing;
                    return emoji.url
                        ? guild.emojis.create(emoji.url, emoji.name)
                        : guild.emojis.create(Buffer.from(emoji.base64, 'base64'), emoji.name);
                }
            );
            created.push(item);
            ok = true;
        } catch (error) {
            technicalLog(`emoji:${emoji.name}`, error);
        }
        current++;
        emitProgress({ type: 'item', stage: 'emojis', name: emoji.name, ok, current, total });
    }

    emitProgress({ type: 'stageComplete', stage: 'emojis' });
    return created;
};

/**
 * Restore guild bans
 */
export const loadBans = (guild: Guild, backupData: BackupData): Promise<string[]> => {
    const banPromises: Promise<string>[] = [];
    backupData.bans.forEach((ban) => {
        banPromises.push(
            guild.members.ban(ban.id, {
                reason: ban.reason
            }) as Promise<string> 
        );
    });
    return Promise.all(banPromises);
};

/**
 * Restore embedChannel configuration
 */
export const loadEmbedChannel = async (guild: Guild, backupData: BackupData): Promise<Guild[]> => {
    const results: Guild[] = [];
    if (!backupData.widget.channel) return results;

    const channel = guild.channels.cache.find((ch) => ch.name === backupData.widget.channel);
    if (!channel) return results;

    try {
        results.push(
            await retryDiscordOperation(
                'aplicar widget',
                () => guild.setWidgetSettings({ enabled: backupData.widget.enabled, channel }),
                2,
                200,
                7_000
            )
        );
    } catch (error) {
        technicalLog('widget', error);
    }
    return results;
};

