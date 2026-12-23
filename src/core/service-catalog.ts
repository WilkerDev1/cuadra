// Servicios que se pagan por suscripción y se cobran con un nombre reconocible. Sale de cargos y nombres reales; los
// que son palabras corrientes («max», «disney» solo, «claude») no están o van con su apellido. Solo nombres: ni
// logotipos ni precios, que cambian.
import { normalizeSearch } from './text';

export type ServiceKind = 'video' | 'music' | 'cloud' | 'ai' | 'games' | 'office' | 'web' | 'learning' | 'reading' | 'social' | 'security' | 'gym' | 'insurance' | 'telecom' | 'store';

export interface Service {
  key: string;
  name: string;
  kind: ServiceKind;
  /** Se cobra en dólares: el monto en pesos se mueve con la tasa, y eso no es una subida. */
  foreign: boolean;
}

type Row = readonly [name: string, ...aliases: string[]];
const FOREIGN: Partial<Record<ServiceKind, readonly Row[]>> = {
  video: [
    ['Netflix'], ['Disney+', 'disney plus', 'disneyplus', 'star plus'], ['HBO Max', 'hbomax'], ['Prime Video', 'amazon prime'], ['Paramount+', 'paramount plus', 'paramountplus'],
    ['Apple TV', 'apple tv plus'], ['YouTube Premium', 'google youtube', 'youtubepremium'], ['Crunchyroll'], ['ViX', 'vix premium'],
  ],
  music: [['Spotify'], ['Apple Music'], ['YouTube Music'], ['Deezer'], ['Tidal'], ['Audible']],
  cloud: [['Google One', 'google storage'], ['iCloud', 'icloud storage'], ['Dropbox']],
  ai: [['ChatGPT', 'openai'], ['Claude', 'claude ai', 'anthropic'], ['Gemini', 'google gemini', 'gemini advanced', 'google ai pro'], ['GitHub Copilot', 'microsoft copilot', 'copilot pro'], ['Midjourney'], ['Perplexity'], ['ElevenLabs']],
  games: [['PlayStation Plus', 'ps plus'], ['Xbox Game Pass', 'game pass'], ['Discord Nitro', 'discord'], ['Nintendo Switch Online']],
  office: [['Microsoft 365', 'office 365'], ['Google Workspace', 'gsuite', 'g suite'], ['Adobe', 'creative cloud', 'acrobat pro'], ['Canva'], ['Figma'], ['Notion'], ['Slack'], ['Zoom', 'zoom us', 'zoom video'], ['QuickBooks', 'intuit'], ['Trello'], ['Odoo'], ['Alegra']],
  web: [['GoDaddy'], ['Namecheap'], ['Hostinger'], ['Cloudflare'], ['Amazon Web Services', 'aws'], ['Shopify'], ['Wix'], ['Squarespace'], ['WordPress'], ['Mailchimp'], ['DigitalOcean', 'digital ocean'], ['Vercel'], ['Netlify'], ['GitHub']],
  learning: [['Duolingo'], ['Coursera'], ['Udemy'], ['Platzi']],
  reading: [['Kindle Unlimited', 'kindle unltd'], ['Scribd']],
  social: [['LinkedIn Premium', 'linkedin'], ['X Premium', 'twitter blue'], ['Telegram Premium'], ['Patreon'], ['OnlyFans'], ['Tinder'], ['Bumble']],
  security: [['Norton'], ['McAfee'], ['Kaspersky'], ['NordVPN'], ['1Password']],
  store: [['Apple', 'apple com bill', 'itunes', 'apple bill'], ['Google Play']],
};
const LOCAL: Partial<Record<ServiceKind, readonly Row[]>> = {
  gym: [['Smart Fit', 'smartfit'], ['Gimnasio', 'gym']],
};
/** Nombres que también son palabras o nombres de persona: solo valen acompañados o si no hay nada más en el texto. */
const COMMON = new Set(['claude', 'gemini', 'apple', 'adobe', 'zoom', 'notion', 'slack', 'discord', 'tidal', 'x premium']);
/** Lo que un cargo añade al nombre sin cambiar de qué es. */
const FILLER = new Set(['com', 'inc', 'suscripcion', 'subscription', 'premium', 'pro', 'plus', 'plan', 'mensual', 'anual', 'pago', 'cuota', 'de', 'la', 'el']);

const keyOf = (name: string): string => normalizeSearch(name).replace(/\+/g, ' plus').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const ENTRIES: ReadonlyArray<{ service: Service; words: string; common: boolean }> = [
  ...Object.entries(FOREIGN).flatMap(([kind, rows]) => rows.map((r) => ({ kind: kind as ServiceKind, r, foreign: true }))),
  ...Object.entries(LOCAL).flatMap(([kind, rows]) => rows.map((r) => ({ kind: kind as ServiceKind, r, foreign: false }))),
]
  .flatMap(({ kind, r: [name, ...aliases], foreign }) => {
    const service: Service = { key: keyOf(name), name, kind, foreign };
    return [name, ...aliases].map((alias) => ({ service, words: plain(alias), common: COMMON.has(plain(alias)) }));
  })
  // «YouTube Music» antes que «Music»; el nombre más largo gana.
  .sort((a, b) => b.words.length - a.words.length || (a.words < b.words ? -1 : 1));

/** Minúsculas, sin tildes ni signos: «NETFLIX.COM*866» → «netflix com 866». */
function plain(text: string): string {
  return normalizeSearch(text).replace(/\+/g, ' plus').replace(/[^a-z0-9]+/g, ' ').trim();
}

const BY_KEY = new Map(ENTRIES.map((e) => [e.service.key, e.service]));
export const serviceByKey = (key: string): Service | null => BY_KEY.get(key) ?? null;

/** Criba de un vistazo: casi ninguna descripción nombra un servicio, y esto se mira en cada una del libro. */
const ANY = new RegExp(` (?:${[...new Set(ENTRIES.map((e) => e.words))].join('|')}) `);

/** Qué servicio nombra una descripción, o null. */
export function matchService(description: string): Service | null {
  const text = ` ${plain(description)} `;
  if (!ANY.test(text)) return null;
  const alone = (words: string) => text.replace(` ${words} `, ' ').split(' ').every((w) => w === '' || FILLER.has(w) || /\d/.test(w));
  for (const e of ENTRIES) {
    if (!text.includes(` ${e.words} `)) continue;
    if (e.common && !alone(e.words)) continue;
    return e.service;
  }
  return null;
}

/** Los más corrientes, para elegirlos de un toque al empezar. */
export const COMMON_SERVICES: readonly Service[] = [
  'netflix', 'spotify', 'disney_plus', 'youtube_premium', 'prime_video', 'icloud', 'hbo_max', 'google_one', 'apple_music', 'chatgpt', 'crunchyroll', 'gimnasio',
].map((key) => BY_KEY.get(key)!);
