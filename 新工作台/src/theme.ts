export type ThemeMode = 'dark' | 'light'

export function getTheme(): 'dark' {
  return 'dark'
}

export function isDarkTheme(): true {
  return true
}

export function applyTheme(_theme: ThemeMode = 'dark'): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = 'dark'
  document.documentElement.style.colorScheme = 'dark'
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = '#0a0e12'
}

export function toggleTheme(): 'dark' {
  applyTheme('dark')
  return 'dark'
}

export function useTheme(): 'dark' {
  return 'dark'
}
