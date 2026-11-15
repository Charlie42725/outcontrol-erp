export default function Loading() {
  return (
    <div role="status" className="flex min-h-[40vh] items-center justify-center gap-3 text-gray-600 dark:text-gray-300">
      <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-blue-600 motion-reduce:animate-none" />
      正在載入頁面…
    </div>
  )
}
