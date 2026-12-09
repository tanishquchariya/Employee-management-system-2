/** "1, 7, 15" → [1, 7, 15]; null with the reason when it is not a list of whole days. */
export function parseDayList(text: string, { min, max, maxItems }: { min: number; max: number; maxItems: number }): { days: number[] | null; error: string | null } {
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => !/^\d+$/.test(p))) return { days: null, error: 'Whole numbers of days, separated by commas.' };
  const days = parts.map(Number);
  if (days.some((d) => d < min || d > max)) return { days: null, error: `Each day must be between ${min} and ${max}.` };
  if (new Set(days).size !== days.length) return { days: null, error: 'The same day is listed twice.' };
  if (days.length > maxItems) return { days: null, error: `At most ${maxItems} entries.` };
  return { days: [...days].sort((a, b) => a - b), error: null };
}
