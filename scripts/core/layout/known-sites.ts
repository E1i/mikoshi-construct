export interface KnownSiteRatchet<Site> {
  sorted: (sites: Site[]) => Site[]
  unrecorded: (found: Site[], known: Site[]) => Site[]
  stale: (found: Site[], known: Site[]) => Site[]
}

export function knownSiteRatchet<Site>(keyOf: (site: Site) => string): KnownSiteRatchet<Site> {
  const unrecorded = (found: Site[], known: Site[]): Site[] => {
    const recorded = new Set(known.map(keyOf))
    return found.filter(site => !recorded.has(keyOf(site)))
  }
  return {
    sorted: sites => [...new Map(sites.map(site => [keyOf(site), site])).values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b))),
    unrecorded,
    stale: (found, known) => unrecorded(known, found),
  }
}
