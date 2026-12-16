import { useEffect, useRef, useState } from 'react';
import { Bold, Italic, Underline, Heading1, Heading2 } from 'lucide-react';
import { Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { baseKeymap, setBlockType, toggleMark } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { history, undo, redo } from 'prosemirror-history';
import 'prosemirror-view/style/prosemirror.css';
import { blocksOf, marks, normalizeText } from './rich-text.mjs';

const markSpec = (tag) => ({ parseDOM: [{ tag }], toDOM: () => [tag, 0] });
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    heading: {
      group: 'block', content: 'text*', attrs: { level: { default: 1 } },
      parseDOM: [1, 2].map((level) => ({ tag: 'h' + level, attrs: { level } })),
      toDOM: (node) => ['h' + node.attrs.level, 0]
    },
    text: {}
  },
  marks: { bold: markSpec('strong'), italic: markSpec('em'), underline: markSpec('u') }
});

function documentFor(value) {
  return schema.node('doc', null, blocksOf(value).map(({ level, runs }) =>
    schema.node(level ? 'heading' : 'paragraph', level ? { level } : null,
      runs.map((run) => schema.text(run.text, marks.filter((key) => run[key]).map((key) => schema.mark(key)))))));
}

function serialize(doc, max) {
  const blocks = [];
  doc.forEach((block) => {
    const runs = [];
    block.forEach((node) => {
      const run = { text: node.text };
      for (const mark of node.marks) run[mark.type.name] = true;
      runs.push(run);
    });
    blocks.push({ level: block.attrs.level || 0, runs });
  });
  return normalizeText(blocks, max);
}

const formats = [['bold', Bold, 'Bold (Ctrl+B)'], ['italic', Italic, 'Italic (Ctrl+I)'],
  ['underline', Underline, 'Underline (Ctrl+U)'], [1, Heading1, 'Heading 1'], [2, Heading2, 'Heading 2']];

function active(state, key) {
  const { from, to, empty, $from } = state.selection;
  if (typeof key === 'number') return $from.parent.attrs.level === key;
  const mark = schema.marks[key];
  return empty ? Boolean(mark.isInSet(state.storedMarks || $from.marks())) : state.doc.rangeHasMark(from, to, mark);
}

export function RichField({ label, name, value, max = 1000, readOnly }) {
  const host = useRef(null);
  const editor = useRef(null);
  const [pressed, setPressed] = useState([]);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const state = EditorState.create({
      doc: documentFor(value),
      plugins: [history(), keymap({
        'Mod-b': toggleMark(schema.marks.bold), 'Mod-i': toggleMark(schema.marks.italic),
        'Mod-u': toggleMark(schema.marks.underline), 'Mod-z': undo, 'Mod-y': redo, 'Mod-Shift-z': redo,
        'Shift-Enter': baseKeymap.Enter
      }), keymap(baseKeymap)]
    });
    function updateFormats(state) {
      setPressed(formats.filter(([key]) => active(state, key)).map(([key]) => key));
    }
    updateFormats(state);
    const view = new EditorView(host.current, {
      state, editable: () => !readOnly,
      attributes: { role: 'textbox', 'aria-label': label, 'aria-multiline': 'true', 'data-field': name },
      dispatchTransaction(tr) {
        if (tr.docChanged && (readOnly || tr.doc.content.size - tr.doc.childCount - 1 > max)) {
          setOverflow(!readOnly);
          return;
        }
        const next = this.state.apply(tr);
        this.updateState(next);
        updateFormats(next);
        if (tr.docChanged) {
          setOverflow(false);
          this.dom.dispatchEvent(new CustomEvent('rich-change', { bubbles: true, detail: serialize(next.doc, max) }));
        }
      }
    });
    editor.current = view;
    return () => view.destroy();
  }, [value, label, max, name, readOnly]);

  function apply(key) {
    const view = editor.current;
    const command = typeof key === 'string' ? toggleMark(schema.marks[key])
      : active(view.state, key) ? setBlockType(schema.nodes.paragraph) : setBlockType(schema.nodes.heading, { level: key });
    command(view.state, view.dispatch);
    view.focus();
  }
  return <div className="field">{label}
    <div className="rich-field">
      {!readOnly && <div role="group" aria-label={label + ' formatting'} className="format-tools">
        {formats.map(([key, Glyph, title]) => <button key={key} type="button" className="icon-button"
          aria-label={title.split(' (')[0]} data-tooltip={title} aria-pressed={pressed.includes(key)}
          onMouseDown={(event) => event.preventDefault()} onClick={() => apply(key)}><Glyph size={14} /></button>)}
      </div>}
      <div ref={host} />
    </div>
    {overflow && <span role="alert">Maximum {max} characters.</span>}
  </div>;
}
