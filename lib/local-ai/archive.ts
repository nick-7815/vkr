import { normalizeTitle } from './context'
export type ArchiveRow = { title: string; specialty: string; profile: string; year: number | null; status: 'proposed' | 'approved' | 'defended'; description: string }
export function validateArchiveRow(value: unknown): ArchiveRow {
 if (!value || typeof value !== 'object') throw new Error('Проверьте поля архивной темы.')
 const v = value as Record<string, unknown>
 const text = (key: string, min: number, max: number) => {
  const s = v[key] == null ? '' : String(v[key]).trim()
  if (s.length < min || s.length > max) throw new Error(`Проверьте поле ${key}: длина ${min}–${max} символов.`)
  return s
 }
 const title = text('title', 5, 300), specialty = text('specialty', 0, 120), profile = text('profile', 0, 120), description = text('description', 0, 1000)
 const year = v.year === '' || v.year == null ? null : Number(v.year)
 if (year !== null && (!Number.isInteger(year) || year < 1950 || year > 2100)) throw new Error('Проверьте год: целое число от 1950 до 2100.')
 const status = v.status || 'proposed'
 if (!['proposed', 'approved', 'defended'].includes(String(status))) throw new Error('Проверьте статус: proposed, approved или defended.')
 return { title, specialty, profile, year, status: status as ArchiveRow['status'], description }
}
export function deduplicateArchive(rows: ArchiveRow[], existing: string[]) {
 const seen = new Set(existing.map(normalizeTitle)); const accepted: ArchiveRow[] = []; let skipped = 0
 for (const row of rows) { const key = normalizeTitle(row.title); if (seen.has(key)) { skipped++; continue }; seen.add(key); accepted.push(row) }
 return { accepted, skipped }
}
