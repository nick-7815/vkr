import Link from 'next/link'

// Дополнительная навигация: существующая страница каталога не меняется.
export default function TopicsToolsLayout({ children }: { children: React.ReactNode }) {
  return <>
    <nav aria-label="Инструменты тем ВКР" className="mb-6 flex justify-end">
      <Link href="/supervisor/ai-topics"
        className="inline-flex min-h-11 items-center border border-[#B08D46]/60 bg-card px-5 py-3 font-display text-xs uppercase tracking-widest text-foreground transition-colors hover:border-[#8C2F1B] hover:text-[#8C2F1B]">
        Предложить темы с AI
      </Link>
    </nav>
    {children}
  </>
}
