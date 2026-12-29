import { MoveUpRight, PencilLine } from 'lucide-react';
import { blank, blankWhiteboard, componentAsset } from './core.mjs';

export default function BoardTypeChoices({ onChoose, disabled }) {
  return <div className="board-type-choices">
    <button type="button" disabled={disabled} onClick={() => onChoose(blankWhiteboard())}>
      <span className="board-sample sample-notes" aria-hidden="true"><i/><i/><PencilLine/></span>
      <span>Whiteboard<MoveUpRight aria-hidden="true"/></span>
    </button>
    <button type="button" disabled={disabled} onClick={() => onChoose(blank())}>
      <span className="board-sample sample-iso" aria-hidden="true">
        <img src={componentAsset('server')} alt="" />
        <img src={componentAsset('database')} alt="" />
      </span>
      <span>Isometric<MoveUpRight aria-hidden="true"/></span>
    </button>
  </div>;
}
