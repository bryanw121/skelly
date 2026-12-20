/** A stand-in for Vercel's Runtime Cache: what is set comes back as JSON would. `writes` are the ids saved. */
export function memoryStore() {
  const rows = new Map(), writes = [];
  return {
    rows, writes,
    get: async (id) => (rows.has(id) ? JSON.parse(rows.get(id)) : null),
    set: async (id, value) => { writes.push(id); rows.set(id, JSON.stringify(value)); },
  };
}
