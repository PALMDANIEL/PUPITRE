import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';

export type ScoreStatus = 'queued' | 'preprocessing' | 'recognizing' | 'rendering' | 'ready' | 'failed';
export type Timbre = 'choeur' | 'reel' | 'piano' | 'chant';
export type Voyelle = 'ah' | 'oo';
/** Langue des voix chantées. */
export type Langue = 'fr' | 'la' | 'en' | 'mos' | 'dyu';
export const LANGUES: { id: Langue; label: string }[] = [
  { id: 'fr', label: 'Français' }, { id: 'la', label: 'Latin' }, { id: 'en', label: 'Anglais' },
  { id: 'mos', label: 'Mooré' }, { id: 'dyu', label: 'Dioula' },
];
export const BUSY: ScoreStatus[] = ['queued', 'preprocessing', 'recognizing', 'rendering'];

export interface VoiceInfo { id: string; name: string; stem: string; practice: string; notes: number; range: [string, string]; lyrics?: string; sung?: number }
/** Fiabilité de la lecture : vote entre plusieurs passes ; a_verifier = numéros de mesure → part des passes d'accord */
/** lecteurs : double lecture (Audiveris et homr) arbitrée mesure par mesure ; arbitrees : portées-mesures reprises de homr */
/** corrigee : partition corrigée dans l'éditeur ; verifiee : vérifiée en entier par le chef de chœur (référence du chant) */
export interface Fiabilite { passes: number; moyenne: number; mesures: number; a_verifier: Record<string, number>; lecteurs?: string[]; arbitrees?: number; corrigee?: boolean; verifiee?: boolean }

export interface Manifest {
  fiabilite?: Fiabilite;
  /** partition exacte : « pdf » (PDF gravé lu directement), « repertoire » (chant reconnu), « exacte » (autre) */
  exacte?: string;
  tempo: number; timbre: Timbre; tutti: string; score: string; rebuilt?: string; langue?: Langue; voyelle?: Voyelle;
  measures: number; timeSignature: string | null; key: string; voices: VoiceInfo[];
}
/** Lecture imposée : voix par voix (chœur à 4 voix, une portée par voix : S, A, T, B de haut en bas) ou ordinaire */
export type Disposition = 'satb' | 'ordinaire';

export interface ScoreMeta {
  id: string; title: string; originalName: string; source: 'pdf' | 'image' | 'musicxml' | 'midi' | 'musescore';
  partitionFile: string | null; corrected: boolean; pages: string[];
  status: ScoreStatus; progress: number; error: string | null;
  tempo: number | null; timbre: Timbre; manifest: Manifest | null; revision: number;
  langue?: Langue | null; paroles?: Record<string, string> | null; voyelle?: Voyelle | null;
  disposition?: Disposition | null;
  /** 'voix' : voix relues une à une (copie usée, 4 portées par système) */
  lecture?: 'voix' | null;
  createdAt: string; updatedAt: string;
}

export const STATUS_LABEL: Record<ScoreStatus, string> = {
  queued: 'En attente', preprocessing: 'Nettoyage de l’image', recognizing: 'Lecture des notes',
  rendering: 'Création de l’audio', ready: 'Prête', failed: 'Échec',
};

const VOICE_COLORS: Record<string, string> = {
  soprano: 'var(--soprano)', alto: 'var(--alto)', tenor: 'var(--tenor)', basse: 'var(--basse)',
};
// autres voix (solistes d'un dialogue, voix doublées…) : une couleur stable tirée de leur nom
const EXTRA = ['var(--accent-2)', '#c084fc', '#f97362', '#7dd3a8', '#fbbf24', '#60a5fa'];
const BASE: Record<string, string> = { soprano: 'soprano', alto: 'alto', tenor: 'tenor', basse: 'basse', mezzo: 'alto', baryton: 'basse' };
export const voiceColor = (id: string, _index = 0) => {
  if (VOICE_COLORS[id]) return VOICE_COLORS[id];
  const base = Object.keys(BASE).find((k) => id.startsWith(k));  // « soprano2 » → couleur soprano
  if (base) return VOICE_COLORS[BASE[base]];
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return EXTRA[h % EXTRA.length];
};

export const ACCEPT = '.pdf,.png,.jpg,.jpeg,.heic,.heif,.webp,.tif,.tiff,.bmp,.mxl,.musicxml,.xml,.mid,.midi,.mscz,.mscx';

/** Fichiers d'un pack de répétition ouvert sur le téléphone : adresses locales (blob:) au lieu du serveur. */
const localFiles = new Map<string, Record<string, string>>();
export function registerFiles(id: string, urls: Record<string, string> | null) {
  if (urls) localFiles.set(id, urls); else localFiles.delete(id);
}

export const fileUrl = (s: Pick<ScoreMeta, 'id' | 'revision'>, folder: 'audio' | 'pages', file: string, download = false) =>
  localFiles.get(s.id)?.[file] ?? `/files/${s.id}/${folder}/${encodeURIComponent(file)}?v=${s.revision}${download ? '&download' : ''}`;

export function errorMessage(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 0) return 'Pupitre ne répond pas. Vérifiez que le terminal « npm start » est toujours ouvert.';
    return e.error?.error ?? 'Une erreur est survenue.';
  }
  return 'Une erreur est survenue.';
}

@Injectable({ providedIn: 'root' })
export class ScoresApi {
  private readonly http = inject(HttpClient);

  list() { return this.http.get<ScoreMeta[]>('/api/scores'); }
  get(id: string) { return this.http.get<ScoreMeta>(`/api/scores/${id}`); }
  /** Plusieurs photos envoyées ensemble = les pages d'une même partition, dans l'ordre des noms. */
  upload(files: File[]) {
    const body = new FormData();
    for (const f of files) body.append('file', f);
    return this.http.post<ScoreMeta>('/api/scores', body, { reportProgress: true, observe: 'events' });
  }
  rename(id: string, title: string) { return this.http.patch<ScoreMeta>(`/api/scores/${id}`, { title }); }
  renameVoice(id: string, voice: string, name: string) { return this.http.patch<ScoreMeta>(`/api/scores/${id}/voix/${encodeURIComponent(voice)}`, { name }); }
  render(id: string, opts: { tempo?: number | null; timbre?: Timbre; langue?: Langue; paroles?: Record<string, string> | null; voyelle?: Voyelle }) { return this.http.post<ScoreMeta>(`/api/scores/${id}/render`, opts); }
  /** Relire les notes (photo, PDF), en annonçant ou non la disposition des voix */
  reread(id: string, disposition: Disposition | null) { return this.http.post<ScoreMeta>(`/api/scores/${id}/relire`, { disposition }); }
  retry(id: string) { return this.http.post<ScoreMeta>(`/api/scores/${id}/retry`, {}); }
  /** Partition corrigée ; aVerifier : mesures encore à vérifier (éditeur de notes), gardées en orange ; whole :
   * partition vérifiée en entier par le chef de chœur (elle entre au répertoire de la chorale) */
  correct(id: string, file: File, aVerifier?: Record<string, number>, whole = false, share = false) {
    const body = new FormData();
    body.append('file', file);
    if (aVerifier) body.append('a_verifier', JSON.stringify(aVerifier));
    if (whole) body.append('verifiee', '1');
    if (share) body.append('partager', '1');  // copie et correction envoyées à AIT (accord de la chorale)
    return this.http.put<ScoreMeta>(`/api/scores/${id}/partition`, body);
  }
  remove(id: string) { return this.http.delete<void>(`/api/scores/${id}`); }
  /** État du serveur ; partage : les corrections peuvent être envoyées à AIT (serveur en ligne) */
  health() { return this.http.get<{ ok: boolean; online: boolean; partage?: boolean }>('/api/health'); }
}
