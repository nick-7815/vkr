import { Loader2 } from 'lucide-react'

// Единый кадр загрузки раздела: спиннер и текст по центру экрана.
// Образец один для всех разделов — не выводить загрузку мелкой строкой внутри карточки.
export function LoadingFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-4 animate-fade-in"
      style={{ minHeight: 'calc(100vh - 6rem)' }}
    >
      <Loader2 className="w-6 h-6 animate-spin text-[#8C2F1B]" />
      <p className="font-quote italic text-muted-foreground">{children}</p>
    </div>
  )
}
