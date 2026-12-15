import {
  ArrowRight, Box, ChevronDown, ChevronRight, CircleHelp, Cloud, Copy, Database, Download,
  Ellipsis, Eye, EyeOff, FileText, Folder, Frame, Grid2X2, Hand, HardDrive, House, Image,
  Laser, Layers, List, ListOrdered, LogOut, Map, Maximize, Minus, MousePointer2, Plus, Redo2, Router,
  Search, Server, SlidersHorizontal, Spline, SquareArrowOutUpRight, Star, StickyNote, Trash2,
  Undo2, Upload, Users, Workflow, X, Zap
} from 'lucide-react';

const icons = {
  'sign-out': LogOut,
  eye: Eye,
  'eye-off': EyeOff,
  home: House,
  star: Star,
  list: List,
  dots: Ellipsis,
  layers: Layers,
  folder: Folder,
  cloud: Cloud,
  help: CircleHelp,
  plus: Plus,
  minus: Minus,
  search: Search,
  'chevron-right': ChevronRight,
  'chevron-down': ChevronDown,
  upload: Upload,
  download: Download,
  cursor: MousePointer2,
  laser: Laser,
  hand: Hand,
  connection: Spline,
  note: StickyNote,
  group: Frame,
  undo: Undo2,
  redo: Redo2,
  grid: Grid2X2,
  fit: Maximize,
  map: Map,
  diagram: Workflow,
  sliders: SlidersHorizontal,
  close: X,
  arrow: ArrowRight,
  trash: Trash2,
  copy: Copy,
  file: FileText,
  image: Image,
  server: Server,
  database: Database,
  gateway: Router,
  users: Users,
  storage: HardDrive,
  queue: ListOrdered,
  function: Zap,
  container: Box,
  external: SquareArrowOutUpRight
};

export function Icon({ name, size = 20 }) {
  const Glyph = Object.hasOwn(icons, name) ? icons[name] : Image;
  return <Glyph size={size} strokeWidth={1.7} aria-hidden="true" />;
}
