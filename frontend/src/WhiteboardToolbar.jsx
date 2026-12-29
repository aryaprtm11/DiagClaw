import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ChevronDown, ChevronRight, Circle, Columns3, Diamond, Eraser, FilePlus2, FileText, Frame,
  GanttChart, GitMerge, Grid2X2, Hand, Highlighter, ImagePlus, LassoSelect, LayoutGrid, Map as MapIcon, Mic, MousePointer2,
  MoveUpRight, Pen, Plus, Presentation, Redo2, Scan, Shapes, Slash, Smartphone, Square, StickyNote,
  Scissors, Table2, Type, Undo2, Vote, Workflow
} from 'lucide-react';
import { IconButton } from './WhiteboardPanels.jsx';
import { formats } from './format-data.mjs';
import { diagramVariants } from './whiteboard-formats.mjs';
import { freehandTools, penTools } from './whiteboard-freehand.mjs';

const select = { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 };
const pan = { id: 'pan', label: 'Pan', key: 'H', icon: Hand };
const sticky = { id: 'sticky', label: 'Sticky note', key: 'N', icon: StickyNote };
const text = { id: 'text', label: 'Text', key: 'T', icon: Type };
const frame = { id: 'frame', label: 'Frame', key: 'F', icon: Frame };
const laser = { id: 'laser', label: 'Laser pointer', key: 'K', icon: Scan };
const compactDock = '(max-width: 720px), (max-height: 550px)';
const insert = {
  id: 'insert', label: 'Quick insert', icon: Plus,
  options: [sticky, text, { id: 'image', label: 'Add image', icon: ImagePlus }, frame]
};
const formatIcons = {
  prototype: Smartphone, diagram: Workflow, table: Table2, timeline: GanttChart, kanban: Columns3,
  matrix: Grid2X2, journey: MapIcon, doc: FileText, slides: Presentation, workshop: Vote, talktrack: Mic, flow: GitMerge
};
const formatMenu = {
  id: 'formats', label: 'Formats & Flows', icon: FilePlus2,
  options: Object.entries(formats).map(([id, info]) => ({
    id, label: info.label, hint: info.hint, icon: formatIcons[id], kind: id,
    variants: id === 'diagram' ? diagramVariants : info.variants
  }))
};
const shape = {
  id: 'shapes', label: 'Shapes and connectors', icon: Shapes,
  options: [
    { id: 'shape-library', label: 'All shapes', key: 'Shift+S', icon: LayoutGrid },
    { id: 'rectangle', label: 'Rectangle', key: 'R', icon: Square },
    { id: 'ellipse', label: 'Ellipse', key: 'O', icon: Circle },
    { id: 'diamond', label: 'Diamond', key: 'D', icon: Diamond },
    { id: 'line', label: 'Line', key: 'L', icon: Slash },
    { id: 'arrow', label: 'Arrow', key: 'A', icon: MoveUpRight }
  ]
};
const draw = {
  id: 'draw', label: 'Freehand draw', icon: Pen,
  options: [
    { id: 'pen', label: 'Pen', key: 'P', icon: Pen },
    { id: 'highlight', label: 'Highlighter', key: 'M', icon: Highlighter },
    { id: 'smart', label: 'Smart shapes', key: 'S', icon: Shapes },
    { id: 'eraser', label: 'Eraser', key: 'E', icon: Eraser },
    { id: 'partial-eraser', label: 'Partial eraser', key: 'Shift+E', icon: Scissors },
    { id: 'lasso', label: 'Lasso', key: 'Q', icon: LassoSelect },
    laser
  ]
};
const brushColors = [
  ['Ink', '#2c333a'], ['Red', '#aa3034'], ['Blue', '#2860a4'],
  ['Green', '#1f795f'], ['Purple', '#6f52a3'], ['Yellow', '#e9ae32']
];

function title(entry) {
  return entry.label + (entry.key ? ' (' + entry.key + ')' : '');
}

export default function WhiteboardToolbar({ tool, shapeChoice, choose, addFormat, canEdit, ready, canUndo, canRedo, undo, redo,
  brush, setBrush, eraserSize, setEraserSize }) {
  const dock = useRef(null);
  const trigger = useRef(null);
  const menu = useRef(null);
  const drawTrigger = useRef(null);
  const focusDraw = useRef(false);
  const previousTool = useRef(tool);
  const [open, setOpen] = useState(null);
  const [brushPanel, setBrushPanel] = useState('');
  const [horizontal, setHorizontal] = useState(() => matchMedia(compactDock).matches);
  const menuId = useId();
  const activeMenu = canEdit && ready ? open : null;
  const inkSettings = penTools.includes(tool);
  const eraseSettings = tool === 'partial-eraser';
  const shownPanel = inkSettings ? brushPanel : eraseSettings && brushPanel === 'width' ? 'width' : '';
  const widthOptions = eraseSettings ? [10, 22, 38] : tool === 'highlight' ? [10, 19, 28] : [2, 5, 10];
  const currentWidth = eraseSettings ? eraserSize : brush.strokeWidth;

  function close(restore = false) {
    setOpen(null);
    setBrushPanel('');
    if (restore) trigger.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!activeMenu) return;
    function position() {
      const anchor = trigger.current?.getBoundingClientRect();
      const popup = menu.current;
      if (!anchor || !popup) return;
      const margin = 8;
      const width = popup.offsetWidth;
      const maxHeight = horizontal ? Math.max(40, anchor.top - margin * 2) : window.innerHeight - margin * 2;
      popup.style.maxHeight = maxHeight + 'px';
      const height = popup.offsetHeight;
      const left = horizontal ? anchor.left : anchor.right + margin;
      const top = horizontal ? anchor.top - height - margin : anchor.top - 4;
      popup.style.left = Math.max(margin, Math.min(window.innerWidth - width - margin, left)) + 'px';
      popup.style.top = Math.max(margin, Math.min(window.innerHeight - height - margin, top)) + 'px';
    }
    position();
    if (activeMenu !== draw || focusDraw.current) {
      const selected = menu.current.querySelector('[aria-pressed="true"]') || menu.current.querySelector('button');
      selected?.focus({ preventScroll: true });
      focusDraw.current = false;
    }
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [activeMenu, horizontal, shownPanel]);

  useEffect(() => {
    const query = matchMedia(compactDock);
    const update = () => setHorizontal(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!canEdit || !ready) setOpen(null);
  }, [canEdit, ready]);

  useEffect(() => {
    if (previousTool.current === tool) return;
    previousTool.current = tool;
    if (canEdit && ready && freehandTools.includes(tool) && drawTrigger.current) {
      trigger.current = drawTrigger.current;
      setOpen(draw);
    } else setOpen(menu => menu === draw ? null : menu);
    setBrushPanel('');
  }, [tool, canEdit, ready]);

  useEffect(() => {
    if (!activeMenu) return;
    function outside(event) {
      if (activeMenu === draw && event.target.closest?.('.wb-stage')) return;
      if (!dock.current?.contains(event.target)) close();
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [activeMenu]);

  function keyboard(event) {
    if (event.key === 'Escape' && activeMenu) {
      event.preventDefault();
      event.stopPropagation();
      if (activeMenu === draw && shownPanel) setBrushPanel('');
      else if (activeMenu.parent) setOpen(activeMenu.parent);
      else close(true);
      return;
    }
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (step === undefined && !['Home', 'End'].includes(event.key)) return;
    const zone = event.target.closest('.wb-tool-menu') || dock.current;
    const selector = zone === dock.current ? 'button[data-dock-action]:enabled' : 'button:enabled';
    const buttons = [...zone.querySelectorAll(selector)];
    if (!buttons.length) return;
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + step + buttons.length) % buttons.length;
    buttons[next].focus();
  }

  function button(entry, accent = false) {
    const option = entry.options?.find(candidate => candidate.id === tool);
    const isOpen = activeMenu?.id === entry.id || activeMenu?.parent?.id === entry.id;
    const grouped = Boolean(entry.options);
    const Icon = option && !accent ? option.icon : entry.icon;
    const label = grouped ? entry.label : title(entry);
    const pickedShape = entry === shape && shapeChoice;
    return <button key={entry.id} ref={entry === draw ? drawTrigger : undefined} type="button" className={'wb-icon wb-tool' + (accent ? ' wb-insert' : '')}
      data-dock-action="" data-current={pickedShape || (option && !accent) ? true : undefined}
      disabled={!ready} aria-label={label} title={pickedShape ? label + ' · ' + pickedShape.name : option && !accent ? label + ' · ' + title(option) : label}
      aria-pressed={grouped ? undefined : tool === entry.id} aria-expanded={grouped ? isOpen : undefined}
      aria-controls={isOpen ? menuId : undefined}
      onClick={event => {
        if (grouped) {
          trigger.current = event.currentTarget;
          if (isOpen) close();
          else {
            setBrushPanel('');
            setOpen(entry);
            if (entry === draw) {
              focusDraw.current = true;
              if (!freehandTools.includes(tool)) choose('pen');
            }
          }
        } else {
          close();
          choose(entry.id);
        }
      }}>
      <Icon size={20} strokeWidth={1.8} />
      {grouped && !accent && <ChevronDown className="wb-tool-chevron" size={9} strokeWidth={2} aria-hidden="true" />}
    </button>;
  }

  function chooseOption(entry) {
    if (entry.variants) {
      setOpen({
        id: entry.id, label: entry.label, parent: formatMenu,
        options: entry.variants.map((label, variant) => ({ id: entry.id + '-' + variant, label, icon: entry.icon, kind: entry.kind, variant }))
      });
      return;
    }
    close(entry.id !== 'image');
    if (entry.kind) addFormat(entry.kind, entry.variant || 0);
    else choose(entry.id);
  }

  return <div ref={dock} className="wb-tool-dock" onKeyDown={keyboard}>
    {canEdit && <div className="wb-tool-standalone">{button(insert, true)}</div>}
    <div className="wb-toolbar" role="toolbar" aria-label="Whiteboard tools" aria-orientation={horizontal ? 'horizontal' : 'vertical'}>
      {(canEdit ? [select, formatMenu, pan, sticky, text, shape, draw, frame] : [select, pan, laser]).map(entry => button(entry))}
    </div>
    {canEdit && <div className="wb-tool-history" role="group" aria-label="Edit history">
      <IconButton icon={Undo2} label="Undo" data-dock-action="" disabled={!canUndo} onClick={() => { close(); undo(); }} />
      <IconButton icon={Redo2} label="Redo" data-dock-action="" disabled={!canRedo} onClick={() => { close(); redo(); }} />
    </div>}
    {activeMenu === draw && <div ref={menu} id={menuId}
      className={'wb-tool-menu wb-freehand-menu' + (shownPanel ? ' wb-freehand-expanded' : '')} role="group" aria-label={draw.label}>
      <div className="wb-freehand-strip">
        {draw.options.map(entry => <IconButton key={entry.id} icon={entry.icon} label={title(entry)} active={tool === entry.id}
          onClick={() => { choose(entry.id); setBrushPanel(''); }} />)}
        {(inkSettings || eraseSettings) && <div className="wb-brush-controls">
          <button type="button" className="wb-icon" title={eraseSettings ? 'Eraser size' : 'Brush size'}
            aria-label={eraseSettings ? 'Eraser size' : 'Brush size'} aria-expanded={shownPanel === 'width'}
            onClick={() => setBrushPanel(shownPanel === 'width' ? '' : 'width')}>
            <span className="wb-brush-dot" style={{ '--wb-dot': Math.min(22, Math.max(3, currentWidth * .66)) + 'px' }} />
          </button>
          {inkSettings && <button type="button" className="wb-icon" title="Brush color" aria-label="Brush color"
            aria-expanded={shownPanel === 'color'} onClick={() => setBrushPanel(shownPanel === 'color' ? '' : 'color')}>
            <span className="wb-brush-color" style={{ '--wb-brush': brush.stroke }} />
          </button>}
        </div>}
      </div>
      {shownPanel === 'width' && <div className="wb-brush-settings" role="group" aria-label={eraseSettings ? 'Eraser sizes' : 'Brush sizes'}>
        <p>{eraseSettings ? 'Eraser size' : 'Brush size'}</p>
        {widthOptions.map(width => <button key={width} type="button" className="wb-brush-size" aria-pressed={currentWidth === width}
          onClick={() => eraseSettings ? setEraserSize(width) : setBrush({ strokeWidth: width })}>
          <span className="wb-brush-dot" style={{ '--wb-dot': Math.min(23, Math.max(3, width * .68)) + 'px' }} />{width} px
        </button>)}
      </div>}
      {shownPanel === 'color' && <div className="wb-brush-settings" role="group" aria-label="Brush colors">
        <p>Brush color</p>
        <div className="wb-freehand-colors">
          {brushColors.map(([label, color]) => <button key={color} type="button" className="wb-icon" title={label}
            aria-label={label + ' brush'} aria-pressed={brush.stroke === color} onClick={() => setBrush({ stroke: color })}>
            <span className="wb-brush-color" style={{ '--wb-brush': color }} />
          </button>)}
        </div>
        <label className="wb-custom-brush">Custom<input type="color" aria-label="Custom brush color" value={brush.stroke}
          onChange={event => setBrush({ stroke: event.target.value })} /></label>
      </div>}
    </div>}
    {activeMenu && activeMenu !== draw && <div ref={menu} id={menuId} className={'wb-tool-menu' + (activeMenu === formatMenu || activeMenu.parent ? ' wb-formats-menu' : '')}
      role="group" aria-label={activeMenu.label}>
      {activeMenu.parent ? <button type="button" className="wb-tool-option wb-formats-back" onClick={() => setOpen(activeMenu.parent)}>
        <ArrowLeft size={16} /><span>{activeMenu.label}</span>
      </button> : <p>{activeMenu.label}</p>}
      {activeMenu.options.map(entry => <button key={entry.id} type="button" className="wb-tool-option"
        data-format-option={entry.kind} aria-label={title(entry)}
        aria-pressed={['image', 'shape-library'].includes(entry.id) || entry.kind ? undefined : tool === entry.id}
        onClick={() => chooseOption(entry)}>
        <entry.icon size={17} strokeWidth={1.8} />
        <span>{entry.label}{entry.hint && <small>{entry.hint}</small>}</span>
        {entry.variants ? <ChevronRight size={14} aria-hidden="true" /> : entry.key && <kbd aria-hidden="true">{entry.key}</kbd>}
      </button>)}
    </div>}
  </div>;
}
