import type { FC } from 'react';
import type { BeatSheet } from '../schema.js';

/**
 * The animations that added styles bring, found by where they are: every
 * styles/<id>/Look.tsx is here under its id, and no list has to be kept.
 * Each is only run when a video asks for it.
 */
export type PackLook = FC<{ sheet: BeatSheet; fontFamily: string }>;

type Found = { keys(): string[]; (key: string): { default?: PackLook } };

const found = (import.meta as unknown as { webpackContext(folder: string, options: { recursive: boolean; regExp: RegExp }): Found })
  .webpackContext('../../styles', { recursive: true, regExp: /^\.\/[a-z0-9-]+\/Look\.tsx$/ });

export function packLook(id: string | null): PackLook | null {
  const key = `./${id}/Look.tsx`;
  if (id === null || !found.keys().includes(key)) return null;
  const Look = found(key).default;
  if (Look === undefined) throw new Error(`styles/${id}/Look.tsx has no default export`);
  return Look;
}
