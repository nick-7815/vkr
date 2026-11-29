'use client'
import Link from 'next/link'
import Papa from 'papaparse'
import { useEffect, useState, useTransition } from 'react'
import { loadArchiveTeachers, loadTeacherArchive, saveTeacherSettings, importArchive, deleteArchiveRow } from './actions'

type Loaded = Extract<Awaited<ReturnType<typeof loadTeacherArchive>>, { ok: true }>
function ArchiveEditor({ teacherId }: { teacherId: string }) {
 const [data, setData] = useState<Loaded | null>(null)
 const [specialty, setSpecialty] = useState('')
 const [profile, setProfile] = useState('')
 const [enabled, setEnabled] = useState(true)
 const [notice, setNotice] = useState('')
 const [revision, setRevision] = useState(0)
 const [pending, startTransition] = useTransition()
 useEffect(() => {
  let cancelled = false
  loadTeacherArchive(teacherId).then(r => { if (cancelled) return; if (!r.ok) { setNotice(r.error); return }; setData(r); setSpecialty(r.settings.specialty); setProfile(r.settings.profile); setEnabled(r.settings.enabled) }).catch(() => { if (!cancelled) setNotice('Ошибка соединения. Обновите страницу.') })
  return () => { cancelled = true }
 }, [teacherId, revision])
 const perform = (action: () => Promise<{ ok: boolean; error?: string; added?: number; skipped?: number }>) => {
  startTransition(async () => { try { const r = await action(); setNotice(r.ok ? (r.added !== undefined ? `Добавлено: ${r.added}; пропущено повторов: ${r.skipped}.` : 'Сохранено.') : r.error ?? 'Ошибка'); if (r.ok) setRevision(n => n + 1) } catch { setNotice('Связь прервалась. Перед повтором обновите страницу и проверьте записи.') } })
 }
 return <div className="space-y-5">
  <p role="status">{notice}</p>
  {!data && <p>Ожидаем архив. При ошибке миграции следуйте инструкции обновления.</p>}
  {data && <>
   <form className="space-y-3 rounded border p-4" onSubmit={e => { e.preventDefault(); perform(() => saveTeacherSettings(teacherId, specialty, profile, enabled)) }}>
    <fieldset disabled={pending} className="space-y-3">
     <label className="block">Специальность<input className="block w-full border bg-background p-2" value={specialty} maxLength={120} onChange={e => setSpecialty(e.target.value)} placeholder="09.03.01 Информатика и вычислительная техника" /></label>
     <label className="block">Профиль<input className="block w-full border bg-background p-2" value={profile} maxLength={120} onChange={e => setProfile(e.target.value)} /></label>
     {data.canConfigure && <label className="flex gap-2"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />Показывать преподавателя в AI-генераторе</label>}
     <button className="rounded border px-4 py-2">Сохранить настройки</button>
    </fieldset>
   </form>
   <form className="space-y-3 rounded border p-4" onSubmit={e => {
    e.preventDefault(); const form = e.currentTarget; const values = Object.fromEntries(new FormData(form)); perform(() => importArchive(teacherId, [values]))
   }}>
    <h2 className="text-xl font-semibold">Добавить прошлую тему</h2>
    <fieldset disabled={pending} className="space-y-3">
     <label className="block">Название<input name="title" required minLength={5} maxLength={300} className="block w-full border bg-background p-2" /></label>
     <label className="block">Специальность работы<input name="specialty" defaultValue={specialty} maxLength={120} className="block w-full border bg-background p-2" /></label>
     <label className="block">Профиль работы<input name="profile" defaultValue={profile} maxLength={120} className="block w-full border bg-background p-2" /></label>
     <label className="block">Год<input name="year" type="number" min={1950} max={2100} className="block w-full border bg-background p-2" /></label>
     <label className="block">Статус<select name="status" className="block w-full border bg-background p-2"><option value="proposed">Предложена</option><option value="approved">Утверждена</option><option value="defended">Защищена (подтверждено вами)</option></select></label>
     <label className="block">Описание<textarea name="description" maxLength={1000} className="block w-full border bg-background p-2" /></label>
     <button className="rounded border px-4 py-2">Добавить в архив</button>
    </fieldset>
   </form>
   <section className="space-y-3 rounded border p-4"><h2 className="text-xl font-semibold">Импорт CSV</h2>
    <p>UTF-8, до 100 строк и 1 МБ. Колонки: <code>title,specialty,profile,year,status,description</code>. Обязательна title. Статус: proposed, approved или defended; без статуса — proposed. Файл относится только к выбранному преподавателю.</p>
    <input type="file" accept=".csv,text/csv" disabled={pending} onChange={async e => {
     const file = e.target.files?.[0]; e.target.value = ''; if (!file) return
     if (file.size > 1_000_000) { setNotice('Файл слишком большой: до 1 МБ.'); return }
     try {
      const parsed = Papa.parse<Record<string, string>>(await file.text(), { header: true, skipEmptyLines: 'greedy', transformHeader: h => h.replace(/^\uFEFF/, '').trim().toLowerCase() })
      if (parsed.errors.length || !parsed.meta.fields?.includes('title')) { setNotice('Не удалось разобрать CSV. Проверьте заголовок title и разделитель.'); return }
      perform(() => importArchive(teacherId, parsed.data))
     } catch { setNotice('Не удалось прочитать файл.') }
    }} />
   </section>
   <section className="space-y-3"><h2 className="text-xl font-semibold">Отдельный архив: {data.rows.length} тем</h2>
    <p>Это отдельные записи. Текущий каталог тем и заявки студентов не меняются. Старые темы закрытых циклов также участвуют в генерации, но здесь не редактируются.</p>
    {data.rows.map(r => <article key={r.id} className="space-y-2 rounded border p-3"><h3 className="font-semibold">{r.title}</h3><p>{r.year ?? 'Год не указан'} · {({ proposed: 'Предложена', approved: 'Утверждена', defended: 'Защищена' } as Record<string, string>)[r.status]} · {r.specialty || 'Специальность не указана'}</p><p>{r.description}</p><button disabled={pending} className="underline" onClick={() => { if (window.confirm('Удалить эту запись только из AI-архива?')) perform(() => deleteArchiveRow(teacherId, r.id)) }}>Удалить из архива</button></article>)}
   </section>
  </>}
 </div>
}
export default function AiHistoryPage() {
 const [teachers, setTeachers] = useState<{ id: string; full_name: string }[]>([])
 const [teacherId, setTeacherId] = useState('')
 const [error, setError] = useState('')
 useEffect(() => { let cancelled = false; loadArchiveTeachers().then(r => { if (cancelled) return; if (!r.ok) { setError(r.error); return }; setTeachers(r.teachers); setTeacherId(r.teachers[0]?.id ?? '') }).catch(() => { if (!cancelled) setError('Не удалось загрузить преподавателей.') }); return () => { cancelled = true } }, [])
 return <main className="mx-auto max-w-3xl space-y-5 p-6"><h1 className="text-3xl font-semibold">Преподаватели и прошлые темы</h1><Link href="/supervisor/ai-topics" className="underline">Вернуться к генерации</Link><p>Заместитель управляет видимостью преподавателей; руководитель ведёт собственный архив. Скрытие в AI-генераторе не удаляет аккаунт.</p>{error && <p role="alert">{error}</p>}<label className="block">Преподаватель<select value={teacherId} onChange={e => setTeacherId(e.target.value)} className="block w-full border bg-background p-2">{!teachers.length && <option value="">Нет доступных преподавателей</option>}{teachers.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}</select></label>{teacherId && <ArchiveEditor key={teacherId} teacherId={teacherId} />}</main>
}
