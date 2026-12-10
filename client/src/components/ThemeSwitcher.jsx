import { Moon, Sun, Sparkles } from 'lucide-react';

const THEMES = [
  { id: 'dark', label: 'Koyu', Icon: Moon },
  { id: 'light', label: 'Açık', Icon: Sun },
  { id: 'pink', label: 'Pembe', Icon: Sparkles },
];

export default function ThemeSwitcher({ theme, onChange, compact = false }) {
  return (
    <div className="theme-pills" role="group" aria-label="Tema seçimi">
      {THEMES.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className={`theme-pill ${theme === id ? 'active' : ''}`}
          onClick={() => onChange(id)}
          title={`${label} Tema`}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
        >
          <Icon size={13} />
          {!compact && <span>{label}</span>}
        </button>
      ))}
    </div>
  );
}
