'use client'
import Papa from 'papaparse'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { FileDown, Plus, Trash2 } from 'lucide-react'
import NoticeToast, { type Notice } from '@/components/notice-toast'
import { saveTeacherSettings, importArchive, deleteArchiveRow } from './actions'

type ArchiveRowView = { id: string; title: string; specialty: string; profile: string; year: number | null; status: 'proposed' | 'approved' | 'defended'; description: string }
type Loaded = { ok: true; settings: { enabled: boolean; specialty: string; profile: string }; rows: ArchiveRowView[]; canConfigure: boolean }

function Corners() {
  const base = 'absolute w-4 h-4 border-[#B08D46] pointer-events-none'
  return (
    <>
      <span className={`${base} top-1 left-1 border-t border-l`} />
      <span className={`${base} top-1 right-1 border-t border-r`} />
      <span className={`${base} bottom-1 left-1 border-b border-l`} />
      <span className={`${base} bottom-1 right-1 border-b border-r`} />
    </>
  )
}

export function BrassCard({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] ${className}`}>
      <Corners />
      <div className="border border-border px-6 py-5">{children}</div>
    </div>
  )
}

const FIELD = 'w-full text-sm border border-[#B08D46]/60 bg-card px-3 py-2'
const LABEL = 'block font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground'
const BTN = 'inline-flex items-center gap-2 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] transition-all duration-200 active:scale-[0.99] disabled:opacity-50'
const BRASS_BTN = `${BTN} bg-card border border-[#B08D46]/60 text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B]`
const CHIP: Record<string, string> = {
  proposed: 'border-[#B08D46]/60 text-[#8C6D1F] bg-[#B08D46]/10',
  approved: 'border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10',
  defended: 'border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10',
}

export function TeacherPicker({ teachers, value }: { teachers: { id: string; full_name: string }[]; value: string }) {
  const router = useRouter()
  return (
    <select
      value={value}
      onChange={e => router.push(`/supervisor/ai-history?teacher=${e.target.value}`)}
      className={FIELD}
    >
      {!teachers.length && <option value="">Нетъ доступныхъ преподавателей</option>}
      {teachers.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}
    </select>
  )
}

export function ArchiveEditor({ teacherId, initialData }: { teacherId: string; initialData: Loaded | null }) {
  const data = initialData
  const [specialty, setSpecialty] = useState(initialData?.settings.specialty ?? '')
  const [profile, setProfile] = useState(initialData?.settings.profile ?? '')
  const [enabled, setEnabled] = useState(initialData?.settings.enabled ?? true)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [notice, setNotice] = useState<Notice>(null)
  const router = useRouter()
  const say = (ok: boolean, text: string) => setNotice({ type: ok ? 'ok' : 'err', text })

  const perform = (action: () => Promise<{ ok: boolean; error?: string; added?: number; skipped?: number }>) => {
    startTransition(async () => {
      try {
        const r = await action()
        if (r.ok) {
          say(true, r.added !== undefined ? `Добавлено: ${r.added}; пропущено повторовъ: ${r.skipped}.` : 'Сохранено.')
          router.refresh()
        } else say(false, r.error ?? 'Ошибка')
      } catch { say(false, 'Связь прервалась. Перед повторомъ обновите страницу и проверьте записи.') }
    })
  }

  return (
    <div className="space-y-5">
      <NoticeToast notice={notice} onClose={() => setNotice(null)} />
      {!data && <p className="font-quote italic text-sm text-muted-foreground">Ожидаемъ архивъ. При ошибкѣ миграціи следуйте инструкціи обновленія.</p>}
      {data && <>
        <BrassCard>
          <p className="font-display text-[11px] uppercase tracking-[0.2em] text-[#8C2F1B]">Настройки AI</p>
          <form className="mt-3 space-y-4" onSubmit={e => { e.preventDefault(); perform(() => saveTeacherSettings(teacherId, specialty, profile, enabled)) }}>
            <fieldset disabled={pending} className="space-y-4">
              <label className="block space-y-1.5">
                <span className={LABEL}>специальность</span>
                <input className={FIELD} value={specialty} maxLength={120} onChange={e => setSpecialty(e.target.value)}
                  placeholder="09.03.01 Информатика и вычислительная техника" />
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>профиль</span>
                <input className={FIELD} value={profile} maxLength={120} onChange={e => setProfile(e.target.value)} />
              </label>
              {data.canConfigure && (
                <label className="flex items-center gap-2 text-sm text-foreground/80">
                  <input type="checkbox" className="accent-[#8C2F1B]" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
                  Показывать преподавателя въ AI-генераторѣ
                </label>
              )}
              <div className="border-t border-border pt-4">
                <button className={`${BTN} bg-[#8C2F1B] border border-[#6E2415] text-[#F3EDDF]`} disabled={pending}>сохранить настройки</button>
              </div>
            </fieldset>
          </form>
        </BrassCard>

        <BrassCard>
          <p className="font-display text-[11px] uppercase tracking-[0.2em] text-[#8C2F1B]">Вписать прошлую тему</p>
          <form className="mt-3 space-y-4" onSubmit={e => {
            e.preventDefault(); const form = e.currentTarget; const values = Object.fromEntries(new FormData(form)); perform(() => importArchive(teacherId, [values]))
          }}>
            <fieldset disabled={pending} className="space-y-4">
              <label className="block space-y-1.5">
                <span className={LABEL}>названіе</span>
                <input name="title" required minLength={5} maxLength={300} className={FIELD} />
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>специальность работы</span>
                <input name="specialty" defaultValue={specialty} maxLength={120} className={FIELD} />
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>профиль работы</span>
                <input name="profile" defaultValue={profile} maxLength={120} className={FIELD} />
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>годъ</span>
                <input name="year" type="number" min={1950} max={2100} className={FIELD} />
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>статусъ</span>
                <select name="status" className={FIELD}>
                  <option value="proposed">Предложена</option>
                  <option value="approved">Утверждена</option>
                  <option value="defended">Защищена (подтверждено вами)</option>
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>описаніе</span>
                <textarea name="description" maxLength={1000} className={`${FIELD} resize-y`} />
              </label>
              <div className="border-t border-border pt-4">
                <button className={`${BTN} bg-[#8C2F1B] border border-[#6E2415] text-[#F3EDDF]`} disabled={pending}>
                  <Plus className="w-3.5 h-3.5" />
                  добавить въ архивъ
                </button>
              </div>
            </fieldset>
          </form>
        </BrassCard>

        <BrassCard>
          <p className="font-display text-[11px] uppercase tracking-[0.2em] text-[#8C2F1B]">Импортъ CSV</p>
          <p className="font-quote italic text-sm text-muted-foreground mt-2">
            UTF-8, до 100 строкъ и 1 МБ. Колонки: <code>title,specialty,profile,year,status,description</code>
            (разделитель — запятая или точка с запятой, какъ сохраняетъ Excel). Обязательна title.
            Статусъ: proposed, approved или defended; безъ статуса — proposed.
            Файлъ относится только къ выбранному преподавателю.
          </p>
          <label className={`${BRASS_BTN} mt-4 cursor-pointer`}>
            <FileDown className="w-3.5 h-3.5" />
            выбрать файлъ CSV
            <input type="file" accept=".csv,text/csv" className="hidden" disabled={pending} onChange={async e => {
              const file = e.target.files?.[0]; e.target.value = ''; if (!file) return
              if (file.size > 1_000_000) { say(false, 'Файлъ слишкомъ большой: до 1 МБ.'); return }
              try {
                const buf = await file.arrayBuffer()
                let raw: string
                try { raw = new TextDecoder('utf-8', { fatal: true }).decode(buf) }
                catch { raw = new TextDecoder('windows-1251').decode(buf) }
                raw = raw.replace(/^\uFEFF/, '')
                const tryParse = (delim: string) => Papa.parse<Record<string, string>>(raw, { header: true, skipEmptyLines: 'greedy', delimiter: delim, transformHeader: h => h.trim().toLowerCase() })
                let parsed = tryParse(',')
                if (!parsed.meta.fields?.includes('title')) parsed = tryParse(';')
                if (!parsed.meta.fields?.includes('title')) parsed = tryParse('\t')
                const rows = (parsed.data ?? []).filter(r => r.title !== undefined)
                if (!rows.length || !parsed.meta.fields?.includes('title')) { say(false, 'Не удалось разобрать CSV. Проверьте заголовокъ title и разделитель (запятая или точка съ запятой).'); return }
                perform(() => importArchive(teacherId, rows))
              } catch { say(false, 'Не удалось прочитать файлъ.') }
            }} />
          </label>
        </BrassCard>

        <BrassCard>
          <p className="font-display text-[11px] uppercase tracking-[0.2em] text-[#8C2F1B]">
            Отдельный архивъ: {data.rows.length} темъ
          </p>
          <p className="font-quote italic text-sm text-muted-foreground mt-2">
            Это отдельные записи; текущій каталогъ темъ и заявки студентовъ не меняются. Старые темы закрытыхъ
            цикловъ также участвуютъ въ генерации, но здѣсь не редактируются.
          </p>
          <div className="mt-4 space-y-3">
            {!data.rows.length && <p className="font-quote italic text-sm text-muted-foreground py-4 text-center">Записей архива пока нетъ</p>}
            {data.rows.map((r: ArchiveRowView) => (
              <article key={r.id} className="border border-[#B08D46]/40 bg-background px-4 py-3 space-y-2 animate-fade-up">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold">{r.title}</h3>
                  <span className={`px-2 py-0.5 text-[10px] font-display uppercase tracking-[0.12em] border ${CHIP[r.status]}`}>
                    {({ proposed: 'предложена', approved: 'утверждена', defended: 'защищена' } as Record<string, string>)[r.status]}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {r.year ?? 'Годъ не указанъ'} · {r.specialty || 'Специальность не указана'}
                </p>
                {r.description && <p className="font-quote italic text-sm text-foreground/80">{r.description}</p>}
                <div className="pt-1">
                  {confirmId === r.id ? (
                    <button className={`${BTN} bg-[#8C2F1B] border border-[#6E2415] text-[#F3EDDF]`} disabled={pending}
                      onClick={() => { setConfirmId(null); perform(() => deleteArchiveRow(teacherId, r.id)) }}>
                      <Trash2 className="w-3.5 h-3.5" />
                      точно удалить?
                    </button>
                  ) : (
                    <button className={BRASS_BTN} disabled={pending} onClick={() => setConfirmId(r.id)} onBlur={() => setConfirmId(null)}>
                      удалить изъ архива
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </BrassCard>
      </>}
    </div>
  )
}