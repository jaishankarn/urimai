import { useEffect, useState } from 'react'

export const THEMES = [
  { key: 'leaf', name: 'Banana Leaf', dot: '#3f6f0e' },
  { key: 'marigold', name: 'Marigold', dot: '#f7c259' },
  { key: 'sage', name: 'Sage', dot: '#2f6b45' },
  { key: 'plum', name: 'Plum', dot: '#5b468f' },
  { key: 'blue', name: 'Clear Blue', dot: '#0b57d0' },
  { key: 'night', name: 'Jasmine Night', dot: '#1b1845' },
]
export type Who = 'woman' | 'man' | 'sparrow'
export type TextSize = 'standard' | 'large'

/** The only thing the app keeps in the browser: how it looks. No answers or personal details. */
function useSaved<T extends string>(key: string, allowed: readonly T[]): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key) as T
      if (allowed.includes(saved)) return saved
    } catch {
      // Storage can be blocked, for example in a private window.
    }
    return allowed[0]
  })
  return [value, (next: T) => {
    setValue(next)
    try {
      localStorage.setItem(key, next)
    } catch {
      // The choice still applies until the page is reloaded.
    }
  }]
}

export function useLook() {
  const [theme, setTheme] = useSaved('urimai-colour', THEMES.map((t) => t.key))
  const [who, setWho] = useSaved<Who>('urimai-helper', ['woman', 'man', 'sparrow'])
  const [textSize, setTextSize] = useSaved<TextSize>('urimai-text', ['standard', 'large'])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.text = textSize
  }, [theme, textSize])
  return { theme, setTheme, who, setWho, textSize, setTextSize }
}
