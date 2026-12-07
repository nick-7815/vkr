import Link from 'next/link'
import { loadArchiveTeachers, loadTeacherArchive } from './actions'
import { ArchiveEditor, BrassCard, TeacherPicker } from './editor'

export default async function AiHistoryPage({ searchParams }: { searchParams?: Promise<{ teacher?: string }> }) {
  const sp = (await searchParams) ?? {}
  const teachersResult = await loadArchiveTeachers()
  const teachers = teachersResult.ok ? teachersResult.teachers : []
  const teacherId = sp.teacher && teachers.some(t => t.id === sp.teacher) ? sp.teacher! : teachers[0]?.id ?? ''
  const archiveResult = teacherId ? await loadTeacherArchive(teacherId) : null
  const initialData = archiveResult && archiveResult.ok ? archiveResult : null

  return (
    <div className="space-y-8">
      <div className="animate-fade-up pt-1">
        <p className="font-display text-[10px] tracking-[0.36em] text-muted-foreground">РАЗДЕЛЪ IX · АРХИВЪ ИИ</p>
        <h1 className="font-display text-3xl font-bold tracking-tight mt-2 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
          Преподаватели и прошлые темы
        </h1>
        <p className="font-quote italic text-muted-foreground mt-2">
          Заместитель управляетъ видимостью преподавателей; руководитель ведётъ собственный архивъ.
          Скрытіе въ AI-генераторѣ не удаляетъ аккаунтъ.
        </p>
      </div>

      {teachersResult.ok === false && (
        <BrassCard><p className="font-quote italic text-sm text-[#8C2F1B]">{teachersResult.error}</p></BrassCard>
      )}

      <BrassCard className="animate-fade-up">
        <label className="block space-y-1.5">
          <span className="block font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">преподаватель</span>
          <TeacherPicker teachers={teachers} value={teacherId} />
        </label>
      </BrassCard>

      {teacherId && (
        <ArchiveEditor
          key={`${teacherId}|${initialData ? initialData.settings.specialty + '|' + initialData.rows.length : 'none'}`}
          teacherId={teacherId}
          initialData={initialData}
        />
      )}

      <div className="flex flex-wrap gap-3 animate-fade-up">
        <Link href="/supervisor/ai-topics"
          className="inline-flex items-center gap-2 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] bg-card border border-[#B08D46]/60 text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B] transition-all duration-200">
          вернуться къ генерации
        </Link>
      </div>
    </div>
  )
}