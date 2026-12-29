import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, Settings2, Shapes, Trash2, Upload } from 'lucide-react';
import { fetchShapePack, shapeIndex, shapePacks } from './shape-library.mjs';
import { symbolPaths } from './shape-symbol.mjs';
import { local } from './storage.mjs';
import { whiteboardArt } from './whiteboard-art.mjs';

const pageSize = 60;
const allIds = shapePacks.map(pack => pack.id);
const titles = new Map(shapePacks.map(pack => [pack.id, pack.label]));
const groups = [...new Set(shapePacks.map(pack => pack.group))];
const normalizeSearch = text => text.normalize('NFKD').toLowerCase().replace(/[\p{M}]/gu, '').replace(/[-_–—]/g, ' ');
const raster = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const useCustom = records => Array.isArray(records) ? records.filter(entry =>
  typeof entry?.name === 'string' && typeof entry?.image === 'string' && raster.test(entry.image) &&
  Number.isFinite(entry?.width) && Number.isFinite(entry?.height)).slice(0, 48) : [];

function TilePreview({ item }) {
  if (item.image) return <img className="wb-shape-preview" src={item.image} alt="" />;
  if (item.symbol) return <svg viewBox={'0 0 ' + item.symbol.width + ' ' + item.symbol.height} className="wb-shape-preview" aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: symbolPaths(item.symbol, { fill: '#f9e9e5', stroke: '#852126' }) }} />;
  if (item.line) {
    const points = item.line.mode === 'elbow' ? [[6, 32], [34, 8]] : [[4, 29], [36, 11]];
    const art = whiteboardArt([{
      type: item.line.type, connector: item.line.mode, x: 0, y: 0, points,
      stroke: 'currentColor', strokeWidth: 1.6, opacity: 1
    }]);
    return <svg viewBox="0 0 40 40" className="wb-shape-preview" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: art }} />;
  }
  const d = { rectangle: 'M6 8H34V32H6Z', ellipse: 'M4 20a16 12 0 1 0 32 0a16 12 0 1 0 -32 0',
    diamond: 'M20 4L35 20L20 36L5 20Z' }[item.native];
  return <svg viewBox="0 0 40 40" className="wb-shape-preview" aria-hidden="true">
    <path d={d} fill="#f9e9e5" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/>
  </svg>;
}

export default function WhiteboardShapeLibrary({ select, accountId }) {
  const packsPreference = 'whiteboard-shape-packs:' + (accountId || 'local');
  const customPreference = 'whiteboard-custom-shapes:' + (accountId || 'local');
  const [table, setTable] = useState(null);
  const [scope, setScope] = useState('all');
  const [enabled, setEnabled] = useState(allIds);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [manage, setManage] = useState(false);
  const [custom, setCustom] = useState([]);
  const [loaded, setLoaded] = useState({});
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [uploading, setUploading] = useState(false);
  const files = useRef(null);
  const area = useRef(null);
  const searchbox = useRef(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    local.setting(packsPreference).then(value => {
      if (mounted.current && Array.isArray(value)) setEnabled(allIds.filter(id => value.includes(id)));
    }).catch(() => {});
    local.setting(customPreference).then(value => { if (mounted.current) setCustom(useCustom(value)); }).catch(() => {});
    const frame = requestAnimationFrame(() => searchbox.current?.focus({ preventScroll: true }));
    return () => { mounted.current = false; cancelAnimationFrame(frame); };
  }, [packsPreference, customPreference]);
  useEffect(() => {
    let active = true;
    shapeIndex().then(data => { if (active) setTable(data); })
      .catch(() => { if (active) setError('The shape catalog could not be loaded.'); });
    return () => { active = false; };
  }, [attempt]);

  const matches = useMemo(() => {
    const terms = normalizeSearch(query.trim()).split(/\s+/).filter(Boolean);
    const packs = scope === 'all' ? enabled : enabled.includes(scope) ? [scope] : [];
    const stock = table ? packs.flatMap(pack => (table[pack] || []).map((name, i) =>
      ({ id: pack + '-' + i, name, pack }))) : [];
    const assets = scope === 'custom' || scope === 'all' ? custom : [];
    return [...stock, ...assets].filter(entry => {
      const text = normalizeSearch(entry.name + ' ' + (titles.get(entry.pack) || 'custom imported'));
      return terms.every(term => text.includes(term));
    });
  }, [table, scope, custom, enabled, query]);
  const last = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const currentPage = Math.min(page, last);
  const pageEntries = useMemo(() => matches.slice(currentPage * pageSize, (currentPage + 1) * pageSize), [matches, currentPage]);
  const wanted = [...new Set(pageEntries.filter(entry => entry.pack !== 'custom').map(entry => entry.pack))].join('|');
  useEffect(() => {
    if (!wanted) return;
    let active = true;
    Promise.all(wanted.split('|').map(id => fetchShapePack(id).then(items => [id, items])))
      .then(packs => { if (active) setLoaded(before => ({ ...before, ...Object.fromEntries(packs.map(([id, items]) => [id, new Map(items.map(item => [item.id, item]))])) })); })
      .catch(() => { if (active) setError('Some shapes could not be loaded.'); });
    return () => { active = false; };
  }, [wanted, attempt]);

  useEffect(() => { if (area.current) area.current.scrollTop = 0; }, [currentPage, scope, query]);
  function chooseScope(id) {
    setScope(id);
    setPage(0);
  }
  function protect(next) {
    setEnabled(next);
    if (scope !== 'all' && scope !== 'custom' && !next.includes(scope)) chooseScope('all');
    local.setSetting(packsPreference, next).catch(() => setError('Could not save your pack preferences.'));
  }
  function toggle(id) {
    protect(enabled.includes(id) ? enabled.filter(pack => pack !== id) : allIds.filter(pack => pack === id || enabled.includes(pack)));
  }
  async function upload(input) {
    if (uploading || !input.length) return;
    const limit = 48;
    setUploading(true);
    setError('');
    try {
      const { loadWhiteboardImage } = await import('./whiteboard-export.mjs');
      const items = [...custom];
      let bytes = items.reduce((size, item) => size + item.image.length, 0);
      let skipped = 0;
      for (const file of input) {
        if (!mounted.current) return;
        if (items.length >= limit || bytes >= 5_000_000) { skipped++; continue; }
        try {
          const image = await loadWhiteboardImage(file, { allowSvg: true });
          if (bytes + image.image.length > 5_000_000) { skipped++; continue; }
          bytes += image.image.length;
          items.push({
            ...image, id: crypto.randomUUID(), pack: 'custom',
            name: file.name.replace(/\.[^.]+$/, '').trim().slice(0, 90) || 'Imported symbol'
          });
        } catch { skipped++; }
      }
      if (!mounted.current) return;
      await local.setSetting(customPreference, items);
      if (!mounted.current) return;
      setCustom(items);
      setManage(false);
      setQuery('');
      chooseScope('custom');
      if (skipped) setError(skipped + (skipped === 1 ? ' file did' : ' files did') + ' not fit the format or library size limits.');
    } catch { if (mounted.current) setError('Could not save imported shapes.'); }
    finally { if (mounted.current) setUploading(false); }
  }
  async function remove(item) {
    const next = custom.filter(entry => entry.id !== item.id);
    try {
      await local.setSetting(customPreference, next);
      setCustom(next);
    } catch { setError('Could not remove this shape from the library.'); }
  }

  return <div className="wb-shape-library">
    <div className="wb-shape-actions">
      <label className="wb-shape-search"><Search size={17} aria-hidden="true" />
        <input ref={searchbox} type="search" aria-label="Search shapes" placeholder="Search shapes" value={query}
          onChange={event => { setQuery(event.target.value); setPage(0); if (manage) setManage(false); }} />
      </label>
      <button className="button button-secondary" onClick={() => setManage(previous => !previous)} aria-pressed={manage}>
        <Settings2 size={16} />{manage ? 'Browse shapes' : 'Manage packs'}
      </button>
      <button className="button button-secondary" onClick={() => files.current.click()} disabled={uploading}>
        <Upload size={16} />{uploading ? 'Importing…' : 'Import shapes'}
      </button>
      <input ref={files} type="file" multiple hidden accept=".svg,.png,.jpg,.jpeg,.webp,.gif,image/svg+xml,image/png,image/jpeg,image/webp,image/gif"
        onChange={event => { void upload([...event.target.files]); event.target.value = ''; }}/>
    </div>
    {error && <div className="wb-shape-message" role="status">{error} <button className="button button-secondary"
      onClick={() => { setError(''); setAttempt(n => n + 1); }}>Retry</button></div>}
    <div className="wb-shape-workspace">
      {!manage && <select className="wb-pack-select" aria-label="Shape pack" value={scope}
        onChange={event => chooseScope(event.target.value)}>
        <option value="all">All packs</option>
        <option value="custom">My shapes</option>
        {shapePacks.filter(pack => enabled.includes(pack.id)).map(pack =>
          <option key={pack.id} value={pack.id}>{pack.label}</option>)}
      </select>}
      <nav className="wb-shape-nav" aria-label="Shape packs">
        <button type="button" aria-pressed={scope === 'all'} onClick={() => { setManage(false); chooseScope('all'); }}>All packs</button>
        <button type="button" aria-pressed={scope === 'custom'} onClick={() => { setManage(false); chooseScope('custom'); }}>My shapes <small>{custom.length}</small></button>
        {groups.filter(group => shapePacks.some(pack => pack.group === group && enabled.includes(pack.id))).map(group => <div key={group}>
          <h3>{group}</h3>
          {shapePacks.filter(pack => pack.group === group && enabled.includes(pack.id)).map(pack => <button key={pack.id} type="button"
            aria-pressed={scope === pack.id} onClick={() => { setManage(false); chooseScope(pack.id); }}>
            <span>{pack.label}</span><small>{table?.[pack.id]?.length ?? ''}</small>
          </button>)}
        </div>)}
      </nav>
      <section ref={area} className="wb-shape-gallery" aria-label={manage ? 'Manage shape packs' : 'Shape results'}>
        {manage ? <>
          <div className="wb-shape-results-title"><div><h3>Manage shape packs</h3><small>{enabled.length} of {shapePacks.length} enabled</small></div>
            <button className="button button-secondary" disabled={enabled.length === allIds.length} onClick={() => protect(allIds)}>Enable all</button>
          </div>
          <div className="wb-pack-options">
            {shapePacks.map(({ id, label, group }) => <label key={id}>
              <input type="checkbox" checked={enabled.includes(id)} onChange={() => toggle(id)} />
              <span>{label}<small>{group} · {table?.[id]?.length ?? '…'} shapes</small></span>
            </label>)}
          </div>
        </> : <>
          <div className="wb-shape-results-title">
            <div><h3>{scope === 'all' ? 'All shapes' : scope === 'custom' ? 'My shapes' : titles.get(scope)}</h3>
              <small role="status">{!table && scope !== 'custom' ? 'Loading catalog…' :
                matches.length.toLocaleString('en') + (matches.length === 1 ? ' shape' : ' shapes')}</small></div>
            {scope === 'all' && <Shapes size={20} aria-hidden="true" />}
          </div>
          {pageEntries.length ? <div className="wb-shape-tiles">{pageEntries.map(entry => {
            const item = entry.pack === 'custom' ? entry : loaded[entry.pack]?.get(entry.id);
            return <div className="wb-shape-tile" key={entry.id}>
              <button type="button" title={entry.name} aria-label={'Add ' + entry.name} disabled={!item}
                onClick={() => select(item)}>
                {item ? <TilePreview item={item} /> : <span className="wb-shape-preview placeholder" aria-hidden="true" />}
                <strong>{entry.name}</strong>
                {scope === 'all' && query && <small>{titles.get(entry.pack) || 'My shapes'}</small>}
              </button>
              {entry.pack === 'custom' && <button type="button" className="wb-shape-remove" title="Remove from library"
                aria-label={'Remove ' + entry.name + ' from library'} onClick={() => remove(entry)}>
                <Trash2 size={14} />
              </button>}
            </div>;
          })}</div> : (table || scope === 'custom') && <p>{scope === 'custom' && !query
            ? 'Import SVG or image files to reuse them on this browser.' : 'No matching shapes.'}</p>}
          {last > 0 && <div className="wb-shape-pagination">
            <button type="button" className="button button-secondary" disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)} aria-label="Previous page"><ChevronLeft size={15} /></button>
            <span>Page {currentPage + 1} of {last + 1}</span>
            <button type="button" className="button button-secondary" disabled={currentPage === last}
              onClick={() => setPage(currentPage + 1)} aria-label="Next page"><ChevronRight size={15} /></button>
          </div>}
        </>}
      </section>
    </div>
  </div>;
}
