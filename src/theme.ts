import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'sdf-theme';

function readInitialTheme(): Theme {
  // The pre-paint script in index.html already set documentElement.dataset.theme;
  // trust it so React state matches what's on screen.
  const current = document.documentElement.dataset.theme;
  return current === 'dark' ? 'dark' : 'light';
}

/**
 * Theme state synced to <html data-theme> and localStorage. The CSS variable
 * blocks in index.css do the actual recoloring; this just flips the attribute.
 */
export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(readInitialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* storage may be unavailable; the attribute is what matters */
    }
  }, [theme]);

  const toggle = useCallback(() => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), []);

  return { theme, toggle };
}

/** Read a resolved CSS custom property (e.g. --canvas-bg) as a hex string. */
export function readCssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
