import { useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, PanelsTopLeft } from 'lucide-react';

export default function BoardMenu({ id, label, boardActions, children }) {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef(null);
  const submenu = useRef(null);

  function openBoard() {
    setExpanded(true);
    requestAnimationFrame(() => submenu.current?.querySelector('button:enabled:not(.board-menu-back)')?.focus());
  }

  function goBack() {
    setExpanded(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  function keyboard(event) {
    if (event.key === 'ArrowRight' && event.target === trigger.current) {
      event.preventDefault();
      openBoard();
    } else if (expanded && ['ArrowLeft', 'Escape'].includes(event.key)) {
      event.preventDefault();
      goBack();
    } else if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const buttons = [...event.target.closest('.menu-panel').querySelectorAll('button:enabled')]
        .filter(button => button.getClientRects().length);
      const index = buttons.indexOf(event.target);
      buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  }

  return <div id={id} className="board-menu" popover="auto" aria-label={label} onKeyDown={keyboard}
    onToggle={event => {
      if (event.newState === 'closed') setExpanded(false);
      else if (document.activeElement?.matches(':focus-visible')) trigger.current.focus({ preventScroll: true });
    }}
    onClick={event => {
      if (event.target.closest('button:not([data-menu-navigation])')) event.currentTarget.hidePopover();
    }}>
    <div className="menu-panel board-menu-main">
      <button className="board-menu-item" ref={trigger} data-menu-navigation="" aria-expanded={expanded}
        aria-controls={id + '-board'} onClick={openBoard} onPointerEnter={event => {
          if (event.pointerType === 'mouse' && matchMedia('(min-width: 590px)').matches) setExpanded(true);
        }}>
        <PanelsTopLeft/>Board<ChevronRight className="menu-next" />
      </button>
      {children}
    </div>
    <div id={id + '-board'} className="menu-panel board-submenu" hidden={!expanded} ref={submenu}>
      <button className="board-menu-item board-menu-back" data-menu-navigation="" onClick={goBack}><ArrowLeft/>Back</button>
      {boardActions}
    </div>
  </div>;
}
