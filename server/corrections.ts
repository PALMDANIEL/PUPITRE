/**
 * Corrections partagées avec AIT : quand une chorale coche « Envoyer ma correction à AIT » dans l'éditeur de notes, le
 * serveur en ligne garde, dans un dossier privé, la copie (pages, et la photo d'origine si le serveur l'a), la lecture
 * de Pupitre et la lecture corrigée. AIT les récupère (deploy/recuperer-corrections.sh), les contrôle, et seules les
 * corrections confirmées entrent dans son banc d'essai privé (engine/bench/importer_corrections.py) : une correction
 * n'est pas une bonne réponse (l'éditeur ne change que la hauteur des notes, et une chorale peut se tromper). Rien de ce
 * dossier n'est publié ni versé à la bibliothèque sans vérification par AIT.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as admin from './admin';
import { config } from './config';

const MAX_BYTES = 40 * 1024 * 1024;  // copie + lectures, au plus, par correction
const PER_DAY = 20;                  // corrections gardées par chorale et par jour (au-delà : ignorées)
const MAX_PAGES = 12;
const MAX_TOTAL = 3 * 1024 * 1024 * 1024;  // dossier des corrections, au plus (disque du serveur : 20 Go) ; AIT fait de la place

/** Taille du dossier des corrections (somme des fichiers). */
async function used(dir: string): Promise<number> {
  let n = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? await used(p) : (await fs.stat(p).catch(() => null))?.size ?? 0;
  }
  return n;
}

export interface SharedCorrection {
  owner: string | null;              // code de chorale (serveur en ligne) ; null : ordinateur local, essai
  title: string;
  from: 'site' | 'telephone';
  pages: { name: string; data: Buffer }[];
  source?: { name: string; data: Buffer } | null;  // photo ou PDF d'origine (site seulement : le téléphone ne l'envoie pas)
  before: Buffer | null;             // lecture de Pupitre que l'éditeur a corrigée (partition reconstituée)
  after: Buffer;                     // lecture corrigée
  verifiee: boolean;                 // déclarée vérifiée en entier par la chorale (pas une preuve : AIT confirme)
  left: Record<string, number>;      // mesures encore signalées (orange) au moment de l'envoi
}

export const root = () => path.join(config.storageDir, 'corrections');
const day = () => new Date().toISOString().slice(0, 10);

/** Nombre de corrections déjà gardées aujourd'hui pour cette chorale (fichier de compte du jour). */
async function countToday(owner: string): Promise<{ file: string; counts: Record<string, number> }> {
  const file = path.join(root(), `.compte-${day()}.json`);
  const counts = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '{}')) as Record<string, number>;
  return { file, counts };
}

/** Garde la correction ; rend le nom de son dossier, ou null (trop lourde, limite du jour atteinte). */
export async function keepCorrection(c: SharedCorrection): Promise<string | null> {
  if (!config.corrections) return null;
  const owner = c.owner ?? 'local';
  const pages = c.pages.slice(0, MAX_PAGES);
  const size = pages.reduce((n, p) => n + p.data.length, 0) + (c.source?.data.length ?? 0) + (c.before?.length ?? 0) + c.after.length;
  if (size > MAX_BYTES) {
    console.warn(`Correction partagée trop lourde (${Math.round(size / 1e6)} Mo) : non gardée.`);
    return null;
  }
  await fs.mkdir(root(), { recursive: true });
  if (await used(root()) + size > MAX_TOTAL) {
    console.warn('Corrections partagées : dossier plein (3 Go), correction non gardée.');
    return null;
  }
  const { file, counts } = await countToday(owner);
  if ((counts[owner] ?? 0) >= PER_DAY) return null;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
  const name = `${stamp}-${randomUUID().slice(0, 8)}`;
  const dir = path.join(root(), name);
  await fs.mkdir(path.join(dir, 'pages'), { recursive: true });
  for (const [i, p] of pages.entries()) {
    await fs.writeFile(path.join(dir, 'pages', `page-${String(i + 1).padStart(2, '0')}${path.extname(p.name) || '.png'}`), p.data);
  }
  if (c.source) await fs.writeFile(path.join(dir, `source${path.extname(c.source.name).toLowerCase() || '.bin'}`), c.source.data);
  if (c.before) await fs.writeFile(path.join(dir, 'lecture.musicxml'), c.before);
  await fs.writeFile(path.join(dir, 'corrigee.musicxml'), c.after);
  await fs.writeFile(path.join(dir, 'infos.json'), JSON.stringify({
    date: new Date().toISOString(), chorale: owner, titre: c.title, origine: c.from, verifiee: c.verifiee,
    mesures_orange: Object.keys(c.left).length, pages: pages.length, source: !!c.source, lecture: !!c.before,
  }, null, 1));
  counts[owner] = (counts[owner] ?? 0) + 1;
  await fs.writeFile(file, JSON.stringify(counts));
  if (c.owner) void admin.event(c.owner, 'correction-partagee', { titre: c.title, dossier: name }).catch(() => undefined);
  return name;
}
