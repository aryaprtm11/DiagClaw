import { exportWhiteboard } from './whiteboard-art.mjs';

export function saveFile(data, filename, type) {
  const file = new Blob([data], { type });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function renderWhiteboardExport(format, board, selection) {
  const objects = selection?.length ? selection : board.objects;
  const name = board.name.replace(/[<>:"/\\|?*]/g, '-').trim() || 'whiteboard';
  if (format === 'json') {
    saveFile(JSON.stringify(board, null, 2), name + '.json', 'application/json');
    return;
  }
  const svg = exportWhiteboard(objects, board.objects);
  if (format === 'svg') {
    saveFile(svg, name + '.svg', 'image/svg+xml');
    return;
  }
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(2, 4096 / image.width, 4096 / image.height);
    const surface = document.createElement('canvas');
    surface.width = Math.max(1, Math.ceil(image.width * scale));
    surface.height = Math.max(1, Math.ceil(image.height * scale));
    surface.getContext('2d').drawImage(image, 0, 0, surface.width, surface.height);
    if (format === 'png') {
      const png = await new Promise(resolve => surface.toBlob(resolve, 'image/png'));
      if (!png) throw new Error('Could not render PNG.');
      saveFile(png, name + '.png', 'image/png');
    } else {
      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF({ orientation: surface.width >= surface.height ? 'landscape' : 'portrait', compress: true });
      const page = pdf.internal.pageSize;
      const ratio = Math.min((page.getWidth() - 20) / surface.width, (page.getHeight() - 20) / surface.height);
      const width = surface.width * ratio, height = surface.height * ratio;
      pdf.addImage(surface, 'PNG', (page.getWidth() - width) / 2, (page.getHeight() - height) / 2, width, height);
      pdf.save(name + '.pdf');
    }
  } finally { URL.revokeObjectURL(url); }
}

export async function loadWhiteboardImage(file, { allowSvg = false } = {}) {
  const svg = allowSvg && (file.type === 'image/svg+xml' || !file.type && file.name?.toLowerCase().endsWith('.svg'));
  if (!svg && !/^image\/(png|jpeg|webp|gif)$/i.test(file.type) || file.size > (svg ? 2 : 20) * 1024 * 1024) {
    throw new Error(allowSvg ? 'Choose an SVG up to 2 MB or a PNG, JPEG, WebP or GIF up to 20 MB.'
      : 'Choose a PNG, JPEG, WebP or GIF under 20 MB.');
  }
  // Decode SVG in image mode and keep only rasterized pixels.
  const url = URL.createObjectURL(svg ? file.slice(0, file.size, 'image/svg+xml') : file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1350 / image.width, 1350 / image.height);
    const surface = document.createElement('canvas');
    surface.width = Math.max(1, Math.round(image.width * scale));
    surface.height = Math.max(1, Math.round(image.height * scale));
    surface.getContext('2d').drawImage(image, 0, 0, surface.width, surface.height);
    const factor = Math.min(1, 420 / image.width, 320 / image.height);
    return {
      image: surface.toDataURL('image/webp', .86),
      width: Math.max(8, image.width * factor), height: Math.max(8, image.height * factor)
    };
  } finally { URL.revokeObjectURL(url); }
}
