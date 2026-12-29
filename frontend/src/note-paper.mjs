// Each embedded board (including previews and the minimap) needs its own paint IDs.
let paperSequence = 0;
export const nextPaperID = () => 'wb-note-' + (++paperSequence);

export function paperDefs(id) {
  return `<defs>
    <linearGradient id="${id}-paper" x2="0" y2="1">
      <stop stop-color="#543414" stop-opacity=".085"/>
      <stop offset=".14" stop-color="#543414" stop-opacity=".045"/>
      <stop offset=".145" stop-color="#fff" stop-opacity=".04"/>
      <stop offset=".8" stop-color="#fff" stop-opacity=".16"/>
      <stop offset="1" stop-color="#fff" stop-opacity=".03"/>
    </linearGradient>
    <linearGradient id="${id}-curl" x2="1" y2="1">
      <stop stop-color="#442903" stop-opacity=".28"/>
      <stop offset=".37" stop-color="#442903" stop-opacity=".12"/>
      <stop offset=".6" stop-color="#fff" stop-opacity=".55"/>
      <stop offset="1" stop-color="#fff" stop-opacity=".8"/>
    </linearGradient>
    <radialGradient id="${id}-shadow">
      <stop stop-color="#261a0f" stop-opacity=".28"/>
      <stop offset="1" stop-color="#261a0f" stop-opacity="0"/>
    </radialGradient>
  </defs>`;
}

export function drawSticky({ width: w, height: h, fill, stroke, strokeWidth, dashed }, id) {
  const fold = Math.min(34, w * .18, h * .21);
  const lift = fold * .11;
  const edge = `M${w} ${h - fold} Q${w - fold * .28} ${h - lift} ${w - fold} ${h - lift}`;
  const sheet = `${edge} Q${w * .46} ${h + lift * .6} 0 ${h} V0 H${w}Z`;
  const curl = `${edge} q${fold * .25} ${-fold * .33} ${lift} ${-fold * .86} Q${w - fold * .38} ${h - fold * .85} ${w} ${h - fold}Z`;
  const clear = fill === 'none';
  const outline = dashed || clear ? `stroke="${stroke}" stroke-width="${strokeWidth}" ${dashed ? 'stroke-dasharray="8 6"' : ''}`
    : 'stroke="#513611" stroke-opacity=".06" stroke-width="1"';
  return `<g pointer-events="none" stroke-linejoin="round">
    ${clear ? '' : `<ellipse cx="${w * .54}" cy="${h - lift}" rx="${w * .57}" ry="${fold * .52}" fill="url(#${id}-shadow)"/>
      <path d="${sheet}" transform="translate(0 ${lift * .55})" fill="#362611" opacity=".07"/>`}
    <path d="${sheet}" fill="${fill}" ${outline}/>
    ${clear ? '' : `<path d="${sheet}" fill="url(#${id}-paper)"/>`}
    <path d="${curl}" fill="url(#${id}-curl)" stroke="#50350d" stroke-opacity=".09" stroke-width=".75"/>
  </g>`;
}
