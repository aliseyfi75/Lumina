import { useState, useEffect, useCallback, useRef } from 'react';

const THEME_STORAGE_KEY = 'lumina_theme';

const readSavedTheme = (): string | null => {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
};

const writeSavedTheme = (theme: 'dark' | 'light') => {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage errors in restricted browsing modes
  }
};

export const useTheme = () => {
  const [isDark, setIsDark] = useState(() => {
    const savedTheme = readSavedTheme();
    if (savedTheme === 'dark') return true;
    if (savedTheme === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', isDark ? '#0f172a' : '#ffffff');
    }
  }, [isDark]);

  // Keep in sync whenever the OS switches light/dark (unless user set a manual override)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => {
      if (!readSavedTheme()) {
        setIsDark(e.matches);
      }
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const handleToggleDark = useCallback(() => {
    const next = !isDarkRef.current;
    isDarkRef.current = next;
    writeSavedTheme(next ? 'dark' : 'light');
    setIsDark(next);
  }, []);

  return { isDark, handleToggleDark };
};
