export function isPublicBuild(): boolean {
  return (
    import.meta.env.VITE_PUBLIC_BUILD === '1' ||
    (typeof document !== 'undefined' && document.documentElement.dataset.jinshaMode === 'public')
  )
}
