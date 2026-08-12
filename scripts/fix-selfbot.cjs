const fs = require('fs');
const path = require('path');

const target = path.join(
  __dirname,
  '..',
  'node_modules',
  'discord.js-selfbot-v13',
  'src',
  'managers',
  'ClientUserSettingManager.js'
);

if (!fs.existsSync(target)) {
  console.log('[R8FB] Patch selfbot: biblioteca ainda nao instalada.');
  process.exit(0);
}

let source = fs.readFileSync(target, 'utf8');
const original = source;

// Discord pode retornar friend_source_flags: null no READY.
// Versoes 2.x da biblioteca tentam ler .all/.mutual_friends/.mutual_guilds
// diretamente e encerram o processo. Tornamos essas leituras null-safe.
source = source
  .replace(/data\.friend_source_flags\.all\s*\|\|\s*false/g, '(data.friend_source_flags?.all ?? false)')
  .replace(/data\.friend_source_flags\.mutual_friends\s*\|\|\s*false/g, '(data.friend_source_flags?.mutual_friends ?? false)')
  .replace(/data\.friend_source_flags\.mutual_guilds\s*\|\|\s*false/g, '(data.friend_source_flags?.mutual_guilds ?? false)');

// Fallback para builds cuja estrutura usa um bloco Object.assign/objeto diferente.
source = source.replace(
  /if\s*\(\s*['\"]friend_source_flags['\"]\s+in\s+data\s*\)\s*\{([\s\S]*?)\n\s*\}/g,
  (block) => block.replace(/data\.friend_source_flags\.(all|mutual_friends|mutual_guilds)/g, 'data.friend_source_flags?.$1')
);

if (source !== original) {
  fs.writeFileSync(target, source, 'utf8');
  console.log('[R8FB] Patch selfbot aplicado com sucesso.');
} else if (source.includes('friend_source_flags?.')) {
  console.log('[R8FB] Patch selfbot ja estava aplicado.');
} else {
  console.log('[R8FB] Patch selfbot nao encontrou o trecho antigo; continuando.');
}
