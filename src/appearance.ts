import { useLayoutEffect, useState } from 'react';

const key = 'geek-design.viewer-theme';

export type Theme = 'light' | 'dark';

export function useTheme() {
  const [theme, updateTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem(key) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    updateTheme(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Keep the theme for this session when storage is unavailable.
    }
  }

  return { theme, toggleTheme };
}
