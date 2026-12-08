// The map's label fonts (web/map/view.ts asks for them before the map is created). No imports,
// so the unit tests run it under plain node.

/** The first font range (0-255, Latin) of every font the map's labels use. */
export function glyphUrls(base: string, layers: Array<{ layout?: Record<string, unknown> }>): string[] {
  const stacks = new Set<string>();
  for (const l of layers) {
    const f = l.layout?.['text-font'];
    if (Array.isArray(f) && f.every((x) => typeof x === 'string')) stacks.add(f.join(','));
  }
  return [...stacks].map((s) => `${base}fonts/${encodeURIComponent(s)}/0-255.pbf`);
}
