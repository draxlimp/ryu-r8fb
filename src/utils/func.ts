import gradient from "gradient-string";
import backup from "../src/index";
import boxen from "boxen";
import { translations } from "../index";
import readlineSync from "readline-sync";
import chalk from "chalk";
import { Client, Guild } from "discord.js-selfbot-v13";
import { ProgressEvent, CloneStage, setProgressHandler } from "./progress";

let langat: "pt" | "en" = "pt";
const sessionStartedAt = Date.now();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const configOptions2: any = {
  ignoreTickets: false,
  Debug: false,
};

export const configOptions: any = {
  maxMessagesPerChannel: 0,
  jsonSave: true,
  jsonBeautify: true,
  doNotBackup: [],
};

export function setlang(lang: "en" | "pt") {
  langat = lang;
}

export function t(key: string): string {
  return translations?.[langat]?.[key] || key;
}

export function creatorname(clear = true) {
  if (clear) console.clear();

  const ascii = `
                                       dP                                              
                                       88                                              
88d888b. dP    dP dP    dP    .d8888b. 88 .d8888b. 88d888b. 88d888b. .d8888b. 88d888b. 
88'  \`88 88    88 88    88    88'  \`"" 88 88'  \`88 88'  \`88 88'  \`88 88ooood8 88'  \`88 
88       88.  .88 88.  .88    88.  ... 88 88.  .88 88    88 88    88 88.  ... 88       
dP       \`8888P88 \`88888P'    \`88888P' dP \`88888P' dP    dP dP    dP \`88888P' dP       
              .88                                                                      
          d8888P`;

  console.log(gradient(["#7c3aed", "#c026d3", "#ec4899"])(ascii));
  console.log(chalk.gray("                         CLONNER • by @r8fb\n"));
}

function uptime() {
  const total = Math.floor((Date.now() - sessionStartedAt) / 1000);
  const h = Math.floor(total / 3600).toString().padStart(2, "0");
  const m = Math.floor((total % 3600) / 60).toString().padStart(2, "0");
  const s = (total % 60).toString().padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function panel(client: Client) {
  const content = [
    `${chalk.white("Conta")}       ${chalk.magenta(client.user.username)}`,
    `${chalk.white("Servidores")}  ${chalk.magenta(String(client.guilds.cache.size))}`,
    `${chalk.white("Online")}      ${chalk.magenta(uptime())}`,
    "",
    `${chalk.bold("[ ENTER ]")} ${chalk.white("Iniciar clonagem")}`,
    `${chalk.dim("[   0   ] Sair")}`,
  ].join("\n");

  return boxen(content, {
    title: " R8FB CLONNER ",
    titleAlignment: "center",
    padding: 1,
    margin: { top: 0, bottom: 1, left: 2, right: 0 },
    borderStyle: "round",
    borderColor: "magenta",
  });
}

export async function choiceinit(client: Client) {
  creatorname();
  console.log(panel(client));

  const choice = readlineSync.question(
    gradient(["#8b5cf6", "#ec4899"])("  ENTER iniciar  •  0 sair » ")
  ).trim().toLowerCase();

  if (choice === "0" || choice === "sair" || choice === "exit") {
    try {
      client.user?.setActivity();
      client.destroy();
    } catch {}
    process.exit(0);
  }

  await Cloner(client, configOptions, 1, false);
}

function ask(question: string): Promise<string> {
  return Promise.resolve(readlineSync.question(question).trim());
}

function canFullyManage(guild: Guild, client: Client) {
  if (guild.ownerId === client.user.id) return true;
  try {
    const member = guild.members.cache.get(client.user.id);
    return Boolean(member?.permissions.has("ADMINISTRATOR"));
  } catch {
    return false;
  }
}

function serverLine(guild: Guild, index: number, extra = "") {
  return `${chalk.magenta(String(index + 1).padStart(2, "0"))}  ${chalk.white(guild.name)} ${chalk.gray(`(${guild.id})`)}${extra}`;
}

async function chooseGuild(
  client: Client,
  title: string,
  filter?: (guild: Guild) => boolean,
  excludeId?: string
): Promise<Guild | null> {
  await client.guilds.fetch().catch(() => {});

  const guilds = [...client.guilds.cache.values()]
    .filter((guild) => !excludeId || guild.id !== excludeId)
    .filter((guild) => (filter ? filter(guild) : true))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (!guilds.length) return null;

  creatorname();
  console.log(chalk.bold.white(`  ${title}\n`));
  guilds.forEach((guild, index) => console.log(`  ${serverLine(guild, index)}`));
  console.log(chalk.dim("\n  0   Voltar ao painel\n"));

  while (true) {
    const answer = await ask(gradient(["#8b5cf6", "#ec4899"])("  Escolha pelo número » "));
    if (answer === "0") return null;

    const selected = Number(answer);
    if (Number.isInteger(selected) && selected >= 1 && selected <= guilds.length) {
      return guilds[selected - 1];
    }
    console.log(chalk.red("  [ERRO] Escolha um número válido ou 0 para voltar."));
  }
}

async function createDestinationGuild(client: Client, source: Guild): Promise<Guild | null> {
  creatorname();
  console.log(chalk.bold.white("  CRIAR NOVO SERVIDOR DE DESTINO\n"));
  console.log(chalk.gray("  O servidor novo será criado e usado imediatamente como destino do clone.\n"));

  const defaultName = `${source.name} • Clone`;
  const answer = await ask(
    gradient(["#8b5cf6", "#ec4899"])(`  Nome do servidor [${defaultName}] » `)
  );
  const name = answer || defaultName;

  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let frame = 0;
  const timer = setInterval(() => {
    process.stdout.write(`\r${gradient(["#8b5cf6", "#ec4899"])(`${frames[frame++ % frames.length]} Criando servidor...`)}`);
  }, 90);

  try {
    const guild = await (client.guilds as any).create(name);
    clearInterval(timer);
    process.stdout.write("\r" + " ".repeat(90) + "\r");
    console.log(chalk.green(`  ✓ Servidor criado: ${guild.name}`));
    await new Promise((resolve) => setTimeout(resolve, 700));
    return guild as Guild;
  } catch (error: any) {
    clearInterval(timer);
    process.stdout.write("\r" + " ".repeat(90) + "\r");
    console.log(chalk.red("  Não foi possível criar o servidor automaticamente nesta sessão."));
    console.log(chalk.yellow("  Crie o servidor no Discord e selecione-o na lista."));
    await ask(chalk.gray("\n  Pressione ENTER para voltar à seleção..."));
    return null;
  }
}

async function chooseDestinationGuild(client: Client, source: Guild): Promise<Guild | null> {
  while (true) {
    await client.guilds.fetch().catch(() => {});

    const guilds = [...client.guilds.cache.values()]
      .filter((guild) => guild.id !== source.id)
      .filter((guild) => canFullyManage(guild, client))
      .sort((a, b) => a.name.localeCompare(b.name));

    creatorname();
    console.log(chalk.bold.white("  2/2 • ESCOLHA O SERVIDOR DE DESTINO\n"));
    console.log(`${chalk.magenta("01")}  ${chalk.bold.white("＋ CRIAR UM SERVIDOR NOVO")}`);
    guilds.forEach((guild, index) => {
      console.log(`  ${serverLine(guild, index + 1)}`);
    });
    console.log(chalk.dim("\n  0   Voltar ao painel\n"));

    const answer = await ask(gradient(["#8b5cf6", "#ec4899"])("  Escolha pelo número » "));
    if (answer === "0") return null;

    const selected = Number(answer);
    if (selected === 1) {
      const created = await createDestinationGuild(client, source);
      if (created) return created;
      continue;
    }

    const guildIndex = selected - 2;
    if (Number.isInteger(selected) && guildIndex >= 0 && guildIndex < guilds.length) {
      return guilds[guildIndex];
    }

    console.log(chalk.red("  [ERRO] Escolha uma opção válida ou 0 para voltar."));
  }
}

const STAGE_RANGE: Record<CloneStage, [number, number]> = {
  reading: [1, 10],
  cleaning: [11, 25],
  config: [26, 32],
  roles: [33, 50],
  channels: [51, 84],
  emojis: [85, 94],
  final: [95, 100],
};

const STAGE_TITLE: Record<CloneStage, string> = {
  reading: "LENDO SERVIDOR DE ORIGEM",
  cleaning: "LIMPANDO SERVIDOR DE DESTINO",
  config: "APLICANDO CONFIGURAÇÕES",
  roles: "CRIANDO CARGOS",
  channels: "CRIANDO CATEGORIAS E CANAIS",
  emojis: "CRIANDO EMOJIS",
  final: "FINALIZANDO CLONAGEM",
};

class CloneProgressScreen {
  private shownPercent = 1;
  private targetPercent = 1;
  private stage: CloneStage = "reading";
  private stageLabel = STAGE_TITLE.reading;
  private current = 0;
  private total = 1;
  private recent: Array<{ name: string; ok: boolean }> = [];
  private status = "Preparando clonagem...";
  private failures = 0;
  private timer: NodeJS.Timeout;
  private startedAt = Date.now();
  private lastActivityAt = Date.now();
  private spinnerIndex = 0;
  private statusHoldUntil = 0;

  constructor(private source: Guild, private destination: Guild) {
    this.timer = setInterval(() => {
      this.spinnerIndex = (this.spinnerIndex + 1) % 4;
      if (this.shownPercent < this.targetPercent) {
        this.shownPercent += 1;
      }
      if (Date.now() > this.statusHoldUntil && Date.now() - this.lastActivityAt > 7_500) {
        this.status = "Aguardando resposta do Discord • timeout automático ativo...";
      }
      this.render();
    }, 90);
    this.render();
  }

  handle = (event: ProgressEvent) => {
    this.lastActivityAt = Date.now();
    if (event.type === "stage") {
      this.stage = event.stage;
      this.stageLabel = event.label || STAGE_TITLE[event.stage];
      this.current = 0;
      this.total = Math.max(1, event.total || 1);
      this.recent = [];
      this.status = "Processando...";
      this.setTarget(STAGE_RANGE[event.stage][0]);
      this.render();
      return;
    }

    if (event.type === "item") {
      if (event.stage !== this.stage) {
        this.stage = event.stage;
        this.stageLabel = STAGE_TITLE[event.stage];
        this.recent = [];
        this.current = 0;
      }
      this.total = Math.max(1, event.total || this.total);
      this.current = event.current ?? Math.min(this.total, this.current + 1);
      const ok = event.ok !== false;
      if (!ok) this.failures += 1;
      this.recent.push({ name: event.name, ok });
      if (this.recent.length > 5) this.recent.shift();
      this.status = ok ? "Processando estrutura..." : "Item ignorado • continuando automaticamente...";
      const [from, to] = STAGE_RANGE[this.stage];
      const ratio = Math.max(0, Math.min(1, this.current / this.total));
      this.setTarget(from + Math.floor((to - from) * ratio));
      this.render();
      return;
    }

    if (event.type === "retry") {
      this.status = "Conexão oscilou • nova tentativa automática...";
      this.render();
      return;
    }

    if (event.type === "stageComplete") {
      this.setTarget(STAGE_RANGE[event.stage][1]);
      this.status = "Etapa concluída.";
      this.render();
      return;
    }

    if (event.type === "status") {
      this.status = event.label;
      const pause = event.label.match(/Pausa automática de (\d+)s/);
      if (pause) this.statusHoldUntil = Date.now() + Number(pause[1]) * 1000 + 1_500;
      else this.statusHoldUntil = 0;
      this.render();
    }
  };

  private setTarget(value: number) {
    this.targetPercent = Math.max(this.targetPercent, Math.min(100, Math.floor(value)));
  }

  private formatDuration(totalSeconds: number) {
    const total = Math.max(0, Math.floor(totalSeconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = total % 60;
    if (h > 0) return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
    return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }

  private elapsedSeconds() {
    return Math.max(0, (Date.now() - this.startedAt) / 1000);
  }

  private elapsed() {
    return this.formatDuration(this.elapsedSeconds());
  }

  private eta() {
    const elapsed = this.elapsedSeconds();
    const progress = Math.max(1, Math.min(99.5, this.targetPercent));
    if (elapsed < 6 || progress < 3) return { remaining: "calculando...", total: "calculando..." };

    const remainingSeconds = Math.min(24 * 3600, (elapsed / progress) * (100 - progress));
    return {
      remaining: `~${this.formatDuration(remainingSeconds)}`,
      total: `~${this.formatDuration(elapsed + remainingSeconds)}`,
    };
  }

  private bar() {
    const width = 42;
    const filled = Math.round((this.shownPercent / 100) * width);
    return "█".repeat(filled) + "░".repeat(width - filled);
  }

  private render() {
    process.stdout.write("\x1b[2J\x1b[H");
    const title = gradient(["#7c3aed", "#c026d3", "#ec4899"])("R8FB CLONNER • by @r8fb");
    console.log(`\n  ${title}\n`);
    console.log(chalk.gray("  ─────────────────────────────────────────────────────────────"));
    console.log(`  ${chalk.white("Origem")}   ${chalk.magenta(this.source.name)}`);
    console.log(`  ${chalk.white("Destino")}  ${chalk.magenta(this.destination.name)}`);
    console.log(chalk.gray("  ─────────────────────────────────────────────────────────────\n"));

    console.log(`  ${gradient(["#8b5cf6", "#ec4899"])(this.bar())} ${chalk.white.bold(`${String(this.shownPercent).padStart(3, " ")}%`)}`);
    console.log(`  ${chalk.magenta.bold(this.stageLabel)} ${chalk.gray(`• ${Math.min(this.current, this.total)}/${this.total}`)}`);
    const spinner = ["◐", "◓", "◑", "◒"][this.spinnerIndex];
    console.log(`  ${chalk.gray("Status:")} ${chalk.magenta(spinner)} ${chalk.white(this.status)}\n`);

    if (this.recent.length) {
      for (const item of this.recent) {
        const icon = item.ok ? chalk.green("✓") : chalk.yellow("•");
        console.log(`  ${icon} ${chalk.white(item.name)}`);
      }
    } else {
      console.log(chalk.gray("  Preparando itens desta etapa..."));
    }

    const emptyLines = Math.max(0, 5 - this.recent.length);
    for (let i = 0; i < emptyLines; i++) console.log("");

    const eta = this.eta();
    console.log(chalk.gray("  ─────────────────────────────────────────────────────────────"));
    console.log(`  ${chalk.gray("Decorrido:")} ${chalk.white(this.elapsed())}   ${chalk.gray("Restante:")} ${chalk.white(eta.remaining)}`);
    console.log(`  ${chalk.gray("Previsão total:")} ${chalk.white(eta.total)}   ${chalk.gray("Ritmo:")} ${chalk.green("CONSERVADOR")}`);
    console.log(chalk.gray("  ~1.35–1.65s/op • 1% por vez • pausa automática em rate limit"));
  }

  async complete() {
    this.stage = "final";
    this.stageLabel = STAGE_TITLE.final;
    this.current = 1;
    this.total = 1;
    this.recent = [{ name: "Aplicando últimos ajustes", ok: true }];
    this.status = "Finalizando...";
    this.setTarget(100);
    while (this.shownPercent < 100) await sleep(95);
    clearInterval(this.timer);
    this.status = "Clonagem concluída.";
    this.render();
  }

  stop() {
    clearInterval(this.timer);
  }
}

function summaryBox(source: Guild, destination: Guild) {
  return boxen(
    `${chalk.white("Origem")}   ${chalk.magenta(source.name)}\n` +
      `${chalk.white("Destino")}  ${chalk.magenta(destination.name)}\n\n` +
      `${chalk.yellow("O servidor de destino será limpo antes da clonagem.")}`,
    {
      title: " CONFIRMAR ",
      titleAlignment: "center",
      borderStyle: "round",
      borderColor: "yellow",
      padding: 1,
      margin: { top: 1, bottom: 1, left: 2, right: 0 },
    }
  );
}

export async function Cloner(
  client: Client,
  cloneConfig: {
    maxMessagesPerChannel: number;
    jsonSave: boolean;
    jsonBeautify: boolean;
    doNotBackup: string[];
  },
  _cloneOption: number,
  _createNewServer?: boolean
) {
  const source = await chooseGuild(client, "1/2 • ESCOLHA O SERVIDOR DE ORIGEM");
  if (!source) {
    creatorname();
    console.log(chalk.red("  Nenhum servidor disponível para usar como origem."));
    return awaitenter(client);
  }

  const destination = await chooseDestinationGuild(client, source);

  if (!destination) {
    creatorname();
    console.log(chalk.yellow("  Seleção de destino cancelada."));
    return awaitenter(client);
  }

  creatorname();
  console.log(summaryBox(source, destination));
  const confirmation = await ask(gradient(["#8b5cf6", "#ec4899"])("  Digite CLONAR para confirmar » "));
  if (confirmation.toUpperCase() !== "CLONAR") {
    console.log(chalk.yellow("\n  Clonagem cancelada."));
    return awaitenter(client);
  }

  const startedAt = process.hrtime.bigint();
  const screen = new CloneProgressScreen(source, destination);
  setProgressHandler(screen.handle);

  try {
    screen.handle({ type: "stage", stage: "reading", total: 1, label: "Lendo servidor de origem" });
    const snapshot = await backup.create(source, {
      maxMessagesPerChannel: cloneConfig.maxMessagesPerChannel,
      jsonSave: cloneConfig.jsonSave,
      jsonBeautify: cloneConfig.jsonBeautify,
      doNotBackup: cloneConfig.doNotBackup,
    });

    screen.handle({ type: "stageComplete", stage: "reading" });

    await backup.load(snapshot, destination, {
      clearGuildBeforeRestore: true,
      maxMessagesPerChannel: cloneConfig.maxMessagesPerChannel,
    });

    const channelCount =
      snapshot.channels.others.length +
      snapshot.channels.categories.reduce((sum, category) => sum + category.children.length + 1, 0);

    const elapsed = Number(process.hrtime.bigint() - startedAt) / 1e9;
    await screen.complete();
    setProgressHandler(null);

    process.stdout.write("\x1b[2J\x1b[H");
    console.log(
      boxen(
        `${chalk.green.bold("✓ CLONAGEM CONCLUÍDA")}\n\n` +
          `${chalk.white("Origem:")} ${source.name}\n` +
          `${chalk.white("Destino:")} ${destination.name}\n` +
          `${chalk.white("Canais/categorias:")} ${channelCount}\n` +
          `${chalk.white("Cargos:")} ${snapshot.roles.length}\n` +
          `${chalk.white("Emojis:")} ${snapshot.emojis.length}\n` +
          `${chalk.white("Tempo:")} ${Tempoex(elapsed)}\n\n` +
          `${chalk.magenta("Clonner by @r8fb")}`,
        {
          borderStyle: "round",
          borderColor: "green",
          padding: 1,
          margin: { top: 0, bottom: 1, left: 2, right: 0 },
        }
      )
    );
  } catch (error: any) {
    screen.stop();
    setProgressHandler(null);
    creatorname();
    console.log(chalk.red("  Não foi possível concluir esta clonagem."));
    console.log(chalk.gray("  O detalhe técnico foi salvo em logs/r8fb-clonner.log."));
  }

  awaitenter(client);
}

export async function serverinfo(client: Client) {
  const guild = await chooseGuild(client, "ESCOLHA UM SERVIDOR");
  if (!guild) return awaitenter(client);

  creatorname();
  console.log(
    boxen(
      `${chalk.white("Nome:")} ${guild.name}\n` +
        `${chalk.white("ID:")} ${guild.id}\n` +
        `${chalk.white("Canais:")} ${guild.channels.cache.size}\n` +
        `${chalk.white("Cargos:")} ${guild.roles.cache.size}\n` +
        `${chalk.white("Emojis:")} ${guild.emojis.cache.size}`,
      { borderStyle: "round", borderColor: "magenta", padding: 1 }
    )
  );
  awaitenter(client);
}

export function infouser(client: Client) {
  creatorname();
  console.log(
    boxen(
      `${chalk.white("Conta:")} ${client.user.username}\n` +
        `${chalk.white("ID:")} ${client.user.id}\n` +
        `${chalk.white("Servidores:")} ${client.guilds.cache.size}\n` +
        `${chalk.white("Criada em:")} ${client.user.createdAt}`,
      { borderStyle: "round", borderColor: "magenta", padding: 1 }
    )
  );
  awaitenter(client);
}

export async function configop(client: Client, _functionName: string) {
  return Cloner(client, configOptions, 1, false);
}

function Tempoex(timeInSeconds: number) {
  const hours = Math.floor(timeInSeconds / 3600);
  const minutes = Math.floor((timeInSeconds % 3600) / 60);
  const seconds = Math.floor(timeInSeconds % 60);
  const hoursStr = hours.toString().padStart(2, "0");
  const minutesStr = minutes.toString().padStart(2, "0");
  const secondsStr = seconds.toString().padStart(2, "0");
  return hours > 0 ? `${hoursStr}:${minutesStr}:${secondsStr}` : `${minutesStr}:${secondsStr}`;
}

function awaitenter(client: Client) {
  const value = readlineSync.question(
    gradient(["#8b5cf6", "#ec4899"])("\n  ENTER voltar ao painel  •  0 sair » ")
  ).trim();

  if (value === "0") {
    try {
      client.user?.setActivity();
      client.destroy();
    } catch {}
    process.exit(0);
  }

  void choiceinit(client);
}
