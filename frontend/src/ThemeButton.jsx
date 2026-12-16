import { Moon, Sun } from 'lucide-react';
import { useState } from 'react';

export default function ThemeButton({ menu }) {
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark');
  const title = dark ? 'Light mode' : 'Dark mode';
  return <button className={menu ? 'board-menu-item' : 'icon-button'} title={title} aria-label={title} onClick={() => {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    setDark(!dark);
    try { localStorage.setItem('diagclaw-theme', theme); } catch { /* Current tab only. */ }
  }}>{dark ? <Sun size={17}/> : <Moon size={17}/>}{menu && title}</button>;
}
