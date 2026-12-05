import { DEFAULT_FORMAT, DEFAULT_TRACKS, type AnimItem, type AudioClip, type Clip, type Format, type FxItem, type Marker, type Media, type Tracks } from '../store';
import type { AutoEditSettings } from './autoEditSettings';
import type { Module } from '../modules/builtin';

export type Timeline = { clips: Clip[]; effects: FxItem[]; audios: AudioClip[]; anims: AnimItem[]; tracks: Tracks };
export const TIMELINE_KEYS = ['clips', 'effects', 'audios', 'anims', 'tracks'] as const satisfies readonly (keyof Timeline)[];

export type ProjectDoc = Timeline & { media: Media[]; markers: Marker[]; format: Format };
export const DOC_KEYS = [...TIMELINE_KEYS, 'media', 'markers', 'format'] as const satisfies readonly (keyof ProjectDoc)[];

export const emptyDoc = (): ProjectDoc => ({
  clips: [], effects: [], audios: [], anims: [], tracks: DEFAULT_TRACKS(),
  media: [], markers: [], format: DEFAULT_FORMAT,
});

export const docOf = (state: ProjectDoc): ProjectDoc =>
  Object.fromEntries(DOC_KEYS.map((key) => [key, state[key]])) as ProjectDoc;

export const sameDoc = (a: ProjectDoc, b: ProjectDoc): boolean =>
  DOC_KEYS.every((key) => key === 'format'
    ? a.format.w === b.format.w && a.format.h === b.format.h
    : a[key] === b[key]);

export type AeDoc = Pick<AutoEditSettings, 'pick' | 'segs' | 'lead' | 'mediaSets' | 'defaultMediaSetId' | 'defaultMediaSetName' | 'pools' | 'defaultPools' | 'canvas' | 'song' | 'lastTake' | 'takes'>;
export const AE_DOC_KEYS = ['pick', 'segs', 'lead', 'mediaSets', 'defaultMediaSetId', 'defaultMediaSetName', 'pools', 'defaultPools', 'canvas', 'song', 'lastTake', 'takes'] as const satisfies readonly (keyof AeDoc)[];
export const aeDocOf = (state: AeDoc): AeDoc =>
  Object.fromEntries(AE_DOC_KEYS.map((key) => [key, state[key]])) as AeDoc;
export const sameAeDoc = (a: AeDoc, b: AeDoc): boolean => AE_DOC_KEYS.every((key) => a[key] === b[key]);

export const embeddedModulesOf = (modules: Module[]): Module[] => modules.filter((m) => m.embedded);
export const sameEmbeddedModules = (a: Module[], b: Module[]): boolean =>
  a.length === b.length && a.every((m, i) => m === b[i]);
