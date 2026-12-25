import { useEffect, useState } from 'react'

export type ThemeMode = 'dark' | 'light'

const STORAGE_KEY = 'jinsha-theme'
const CHANGE_EVENT = 'jinsha-theme-change'

export function getTheme(): ThemeMode {
  if (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light') {
    return 'light'
  }
  return 'dark'
}

export function isDarkTheme(): boolean {
  return getTheme() === 'dark'
}

export function applyTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = theme === 'dark' ? '#0c1216' : '#f5f6f4'
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Ignore storage quota or private browsing errors.
  }
  window.dispatchEvent(new CustomEvent<ThemeMode>(CHANGE_EVENT, { detail: theme }))
}

export function toggleTheme(): ThemeMode {
  const next: ThemeMode = getTheme() === 'dark' ? 'light' : 'dark'
  applyTheme(next)
  return next
}

export function useTheme(): ThemeMode {
  const [theme, setTheme] = useState<ThemeMode>(getTheme)
  useEffect(() => {
    const onChange = () => setTheme(getTheme())
    window.addEventListener(CHANGE_EVENT, onChange)
    return () => window.removeEventListener(CHANGE_EVENT, onChange)
  }, [])
  return theme
}
