const base = 'absolute w-4 h-4 border-[#B08D46] pointer-events-none'

function Corners() {
  return (
    <>
      <span className={`${base} top-1 left-1 border-t border-l`} />
      <span className={`${base} top-1 right-1 border-t border-r`} />
      <span className={`${base} bottom-1 left-1 border-b border-l`} />
      <span className={`${base} bottom-1 right-1 border-b border-r`} />
    </>
  )
}

export default function AiHistoryLoading() {
  return (
    <div className="space-y-8">
      <div className="animate-fade-up pt-1">
        <p className="font-display text-[10px] tracking-[0.36em] text-muted-foreground">РАЗДЕЛЪ IX · АРХИВЪ ИИ</p>
        <h1 className="font-display text-3xl font-bold tracking-tight mt-2 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
          Преподаватели и прошлые темы
        </h1>
      </div>

      <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up">
        <Corners />
        <div className="border border-border px-6 py-10 flex items-center justify-center">
          <p className="font-quote italic text-sm text-muted-foreground">Загружаемъ преподавателей и архивъ…</p>
        </div>
      </div>
    </div>
  )
}