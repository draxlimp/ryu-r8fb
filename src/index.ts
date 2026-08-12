import Discord from "discord.js-selfbot-v13";
import readlineSync from "readline-sync";
import gradient from "gradient-string";
import chalk from "chalk";
import { choiceinit, creatorname, setlang } from "./utils/func";
import transjson from "./utils/translations.json";
import { technicalLog } from "./utils/logger";

const APPLICATION_ID = "1524510038792864006";
const LARGE_IMAGE = "https://i.pinimg.com/originals/0a/78/d0/0a78d0ee26695554a22808a5a5470d0e.gif";
const STARTED_AT = new Date();


function isTransientNetworkError(error: any) {
  const text = `${error?.code ?? ''} ${error?.errno ?? ''} ${error?.message ?? ''}`.toLowerCase();
  return text.includes('premature close') || text.includes('err_stream_premature_close') || text.includes('econnreset') || text.includes('etimedout') || text.includes('socket hang up') || text.includes('fetch failed') || text.includes('network');
}

process.on('unhandledRejection', (reason: any) => {
  technicalLog(isTransientNetworkError(reason) ? 'network-unhandled' : 'unhandled-rejection', reason);
});

process.on('uncaughtException', (error: any) => {
  technicalLog(isTransientNetworkError(error) ? 'network-uncaught' : 'uncaught-exception', error);
  // Erros transitórios de stream/rede são recuperáveis e não devem derrubar o painel.
  // Para erros de programação reais, encerra de forma controlada em vez de despejar stack trace.
  if (!isTransientNetworkError(error)) {
    process.exit(1);
  }
});



export const client = new Discord.Client({
  checkUpdate: false,
  partials: [],
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function startLoading(text: string) {
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let index = 0;

  return setInterval(() => {
    const frame = frames[index++ % frames.length];
    process.stdout.write(`\r${gradient(["#8b5cf6", "#ec4899"])(`${frame} ${text}`)}`);
  }, 90);
}

function stopLoading(timer: NodeJS.Timeout) {
  clearInterval(timer);
  process.stdout.write("\r" + " ".repeat(100) + "\r");
}

async function startupWarning() {
  console.clear();
  creatorname(false);

  const frames = ["◐", "◓", "◑", "◒"];
  for (let i = 0; i < 16; i++) {
    process.stdout.write(
      `\r${gradient(["#7c3aed", "#ec4899"])(`${frames[i % frames.length]} Preparando painel R8FB...`)}`
    );
    await sleep(70);
  }
  process.stdout.write("\r" + " ".repeat(80) + "\r");

  console.log(chalk.magenta.bold("  ┌──────────────────────────────────────────────────────────┐"));
  console.log(chalk.magenta.bold("  │") + chalk.white.bold("              AVISO • R8FB CLONNER                       ") + chalk.magenta.bold("│"));
  console.log(chalk.magenta.bold("  ├──────────────────────────────────────────────────────────┤"));
  console.log(chalk.magenta.bold("  │") + chalk.white("  Este painel foi uma criação de @r8fb.                    ") + chalk.magenta.bold("│"));
  console.log(chalk.magenta.bold("  │") + chalk.yellow("  Automação em conta pessoal pode gerar limitações,        ") + chalk.magenta.bold("│"));
  console.log(chalk.magenta.bold("  │") + chalk.yellow("  encerramento de sessão ou banimento da conta.            ") + chalk.magenta.bold("│"));
  console.log(chalk.magenta.bold("  │") + chalk.gray("  Use somente sabendo desse risco.                         ") + chalk.magenta.bold("│"));
  console.log(chalk.magenta.bold("  └──────────────────────────────────────────────────────────┘\n"));

  const choice = readlineSync.question(
    gradient(["#8b5cf6", "#ec4899"])("  ENTER continuar  •  0 sair » ")
  ).trim();

  if (choice === "0") process.exit(0);
}

let presenceTimer: NodeJS.Timeout | null = null;
let presenceAssetTimer: NodeJS.Timeout | null = null;
let externalLargeImage: string | null = null;
let presenceApplying = false;

async function promiseTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function resolvePresenceImage(force = false) {
  if (externalLargeImage && !force) return externalLargeImage;
  try {
    const assets = await promiseTimeout(
      Discord.RichPresence.getExternal(client, APPLICATION_ID, LARGE_IMAGE),
      8_000,
      'rich-image'
    );
    const path = assets?.[0]?.external_asset_path;
    if (!path) throw new Error('Discord não retornou external_asset_path');
    externalLargeImage = path;
    return path;
  } catch (error) {
    technicalLog('rich-presence-image', error);
    return null;
  }
}

async function applyRichPresence(forceImageRefresh = false) {
  if (presenceApplying || !client.user) return false;
  presenceApplying = true;
  try {
    let resolvedImage = externalLargeImage;
    if (forceImageRefresh || !resolvedImage) {
      resolvedImage = await resolvePresenceImage(forceImageRefresh);
    }

    const buildPresence = (image?: string | null) => {
      const presence = new Discord.RichPresence(client)
        .setApplicationId(APPLICATION_ID)
        .setType('PLAYING')
        .setName('by r8fb clonner')
        .setDetails('by r8fb clonner')
        .setState('@r8fb')
        .setAssetsLargeText('by r8fb clonner')
        .setStartTimestamp(STARTED_AT);

      if (image) presence.setAssetsLargeImage(image);
      return presence;
    };

    const setPayload = (presence: any) => {
      const payload = {
        status: 'online' as const,
        afk: false,
        activities: [presence],
      };
      client.user.setPresence(payload);
    };

    // 1) Caminho externo resolvido pelo próprio Discord (preferencial).
    if (resolvedImage) {
      try {
        setPayload(buildPresence(resolvedImage));
        return true;
      } catch (error) {
        technicalLog('rich-presence-resolved-image', error);
      }
    }

    // 2) Algumas versões do fork aceitam a URL externa diretamente.
    try {
      setPayload(buildPresence(LARGE_IMAGE));
      return true;
    } catch (error) {
      technicalLog('rich-presence-direct-image', error);
    }

    // 3) Mantém o Rich ativo mesmo se somente o asset externo for recusado.
    setPayload(buildPresence(null));
    return true;
  } catch (error) {
    technicalLog('rich-presence', error);
    try {
      (client.user as any).setActivity('by r8fb clonner', { type: 'PLAYING' });
      return true;
    } catch (fallbackError) {
      technicalLog('rich-presence-fallback', fallbackError);
      return false;
    }
  } finally {
    presenceApplying = false;
  }
}

function keepRichPresenceAlive() {
  if (presenceTimer) clearInterval(presenceTimer);
  if (presenceAssetTimer) clearInterval(presenceAssetTimer);

  // Reaplica a atividade caso o gateway a substitua durante uma operação longa.
  presenceTimer = setInterval(() => {
    void applyRichPresence(false);
  }, 120_000);

  // Se o GIF não foi aceito na primeira tentativa, continua tentando resolver o asset
  // sem impedir o funcionamento do clonner.
  presenceAssetTimer = setInterval(async () => {
    if (!externalLargeImage) {
      const image = await resolvePresenceImage(true);
      if (image) void applyRichPresence(false);
    }
  }, 300_000);
}

async function login() {
  await startupWarning();

  console.clear();
  creatorname(false);

  console.log(
    chalk.gray("  Conecte sua conta para abrir o painel do clonner. O token não será salvo.\n")
  );

  const token = readlineSync.question(
    gradient(["#8b5cf6", "#ec4899"])("  Token da conta » "),
    { hideEchoBack: true }
  ).trim();

  if (!token) {
    console.log(chalk.red("\n  [ERRO] Token vazio."));
    process.exit(1);
  }

  const loading = startLoading("Conectando ao Discord...");

  try {
    await client.login(token);
  } catch (error: any) {
    stopLoading(loading);
    console.log(chalk.red(`  [ERRO] Não foi possível conectar: ${error?.message ?? "token inválido"}`));
    process.exit(1);
  }

  stopLoading(loading);
}

client.once("ready", async () => {
  setlang("pt");
  const richPresenceOk = await applyRichPresence(true);
  keepRichPresenceAlive();
  setTimeout(() => void applyRichPresence(false), 10_000);

  console.clear();
  creatorname(false);
  console.log(chalk.green(`  ✓ Conectado como ${client.user.username}`));
  console.log(chalk.gray(`  ID: ${client.user.id}`));
  console.log(
    richPresenceOk
      ? chalk.green("  ✓ Rich Presence ativado: by r8fb clonner")
      : chalk.yellow("  ! Não foi possível ativar o Rich Presence nesta sessão")
  );
  console.log();

  await sleep(650);
  await choiceinit(client);
});

client.once("finish", () => {
  if (presenceTimer) clearInterval(presenceTimer);
  if (presenceAssetTimer) clearInterval(presenceAssetTimer);
  try {
    client.user?.setActivity();
  } catch {}
});

process.on("SIGINT", () => {
  if (presenceTimer) clearInterval(presenceTimer);
  if (presenceAssetTimer) clearInterval(presenceAssetTimer);
  try {
    client.user?.setActivity();
    client.destroy();
  } catch {}
  process.exit(0);
});

login();

export type Translations = {
  en: { [key: string]: string };
  pt: { [key: string]: string };
};

export const translations: Partial<Translations> = transjson;
