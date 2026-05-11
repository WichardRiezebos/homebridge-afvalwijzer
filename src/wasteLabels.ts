const KNOWN_LABELS: Record<string, string> = {
  gft: 'GFT',
  restafval: 'Restafval',
  pmd: 'PMD',
  papier: 'Papier',
  glas: 'Glas',
  kerstboom: 'Kerstboom',
  takken: 'Takken',
  grof: 'Grof afval',
  textiel: 'Textiel',
  elektrisch: 'Elektrisch',
  elektronisch: 'Elektronisch',
  pbd: 'PBD',
  kunststof: 'Kunststof',
  luiers: 'Luiers',
  metaal: 'Metaal',
  drinkpakken: 'Drinkpakken',
};

/**
 * Returns a human-friendly Dutch label for a waste fraction type.
 * Falls back to title-casing the raw type string for unknown fractions.
 */
export function wasteLabel(type: string): string {
  const normalized = type.toLowerCase().trim();
  if (normalized in KNOWN_LABELS) {
    return KNOWN_LABELS[normalized];
  }
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}
