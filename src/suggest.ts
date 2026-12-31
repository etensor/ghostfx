function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

/** Up to three names someone may have meant, best first. */
export function closest(input: string, names: readonly string[]): string[] {
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wanted = plain(input);
  if (wanted === "") return [];
  const allowed = wanted.length < 4 ? 1 : Math.max(2, Math.floor(wanted.length / 3));
  return names
    .map((name) => {
      const candidate = plain(name);
      const inside = wanted.length > 2 && candidate.includes(wanted);
      // A name that contains what was typed beats a misspelling, and the shorter the better.
      const score = inside ? (candidate.length - wanted.length) / 1000 : distance(wanted, candidate);
      return { name, score };
    })
    .filter(({ score }) => score <= allowed)
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map(({ name }) => name);
}
