import type { Theme } from '../theme';

interface Props {
  theme: Theme;
  onToggle: () => void;
}

/**
 * Accessible theme switch. It's a real <button> with an explicit aria-label and
 * aria-pressed, so a screen reader announces both the action and the state.
 * The visible text + icon never rely on color alone.
 */
export function ThemeToggle({ theme, onToggle }: Props) {
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={`Switch to ${next} theme`}
      aria-pressed={theme === 'dark'}
      title={`Switch to ${next} theme`}
    >
      <span aria-hidden="true">{theme === 'dark' ? '☾' : '☀'}</span>
      {theme === 'dark' ? 'Dark' : 'Light'}
    </button>
  );
}
