import type { WasteCollection, MijnAfvalwijzerResponse } from '../types.js';
import { MIJNAFVALWIJZER_API_KEY } from '../settings.js';

export interface FetchCollectionsOptions {
  postalCode: string;
  houseNumber: number;
  suffix?: string;
}

function todayISO(): string {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

/**
 * Fetches upcoming waste collection dates for the given Dutch address from
 * api.mijnafvalwijzer.nl. Merges current-year and next-year data, dedupes
 * on (type, date) and returns the full list sorted ascending by date.
 */
export async function fetchCollections(opts: FetchCollectionsOptions): Promise<WasteCollection[]> {
  const pc = encodeURIComponent(opts.postalCode.replace(/\s/g, ''));
  const hn = encodeURIComponent(String(opts.houseNumber));
  const suffix = encodeURIComponent(opts.suffix ?? '');
  const today = todayISO();

  const url =
    `https://api.mijnafvalwijzer.nl/webservices/appsinput/` +
    `?apikey=${MIJNAFVALWIJZER_API_KEY}` +
    `&method=postcodecheck` +
    `&postcode=${pc}` +
    `&street=` +
    `&huisnummer=${hn}` +
    `&toevoeging=${suffix}` +
    `&app_name=afvalwijzer` +
    `&platform=web` +
    `&afvaldata=${today}` +
    `&langs=nl`;

  const response = await fetch(url, {
    headers: { 'User-Agent': 'homebridge-afvalwijzer/1.0' },
  });

  if (!response.ok) {
    throw new Error(`mijnafvalwijzer.nl responded with HTTP ${response.status}`);
  }

  const json = (await response.json()) as MijnAfvalwijzerResponse;

  const current = json.ophaaldagen?.data ?? [];
  // Limit next-year entries to the first 25, mirroring the HA integration behaviour.
  const next = (json.ophaaldagenNext?.data ?? []).slice(0, 25);

  // Dedupe by composite key then sort ascending.
  const seen = new Set<string>();
  const collections: WasteCollection[] = [];

  for (const item of [...current, ...next]) {
    if (!item.type || !item.date) {
      continue;
    }
    const key = `${item.type}|${item.date}`;
    if (!seen.has(key)) {
      seen.add(key);
      collections.push({ type: item.type, date: item.date });
    }
  }

  collections.sort((a, b) => a.date.localeCompare(b.date));
  return collections;
}
