import { useRef, useState } from 'preact/hooks';
import { FILE_TYPES, LIMITS } from '../../shared/constants.js';
import { dataSaver, newKey, upload, useData } from '../api.js';
import { go } from '../router.js';
import { Empty, Icon, Loaded, Screen, ago, ask, attempt, reportLink, size, sure, toast } from '../ui.jsx';

/** Phone photos are often 4 MB. A 1600-pixel copy is still easy to read and about ten times smaller. */
async function shrink(file) {
  if (!/^image\/(jpeg|png)$/.test(file.type) || file.size < 300 * 1024) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.72));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; } finally { URL.revokeObjectURL(url); }
}

export function Files({ id }) {
  const q = useData(`/groups/${id}/documents`);
  const input = useRef();
  const [job, setJob] = useState(null); // { name, percent, error, retry }
  const pick = async (e) => {
    const file = e.currentTarget.files[0];
    e.currentTarget.value = '';
    if (!file) return;
    if (!FILE_TYPES[file.name.split('.').pop().toLowerCase()]) return toast('This kind of file cannot be shared. Use PDF, Word, Excel, PowerPoint, text, photo or MP3.');
    const small = await shrink(file);
    if (small.size > LIMITS.fileBytes) return toast(`This file is ${size(small.size)}. The limit is ${size(LIMITS.fileBytes)}.`);
    const who = q.data.isLeader ? await ask({ title: 'Who can open this file?', body: `${small.name}, ${size(small.size)}`, actions: [{ value: 'all', label: 'Everyone in the group', icon: 'people' }, { value: 'leaders', label: 'Leaders only', icon: 'lock' }] })
      : (await sure('Share this file?', `${small.name}, ${size(small.size)}`, 'Share', false)) && 'all';
    if (!who) return;
    const key = newKey();
    const run = async () => {
      setJob({ name: small.name, percent: 0 });
      try {
        await upload(`/groups/${id}/documents?name=${encodeURIComponent(small.name)}&leadersOnly=${who === 'leaders' ? 1 : 0}`, small, key, (percent) => setJob({ name: small.name, percent }));
        setJob(null); toast('File shared'); q.reload();
      } catch (err) { setJob({ name: small.name, error: err.message, retry: run }); }
    };
    run();
  };
  const menu = async (f) => {
    const v = await ask({ title: f.name, actions: [(f.mine || q.data.isLeader) && { value: 'remove', label: 'Remove', icon: 'close', danger: true }, !f.mine && { value: 'report', label: 'Report', icon: 'flag', danger: true }].filter(Boolean) });
    if (v === 'report') go(reportLink('document', f.id));
    if (v === 'remove' && (await sure('Remove this file?', 'It will be deleted for everyone.', 'Remove')) && (await attempt('DELETE', `/documents/${f.id}`, null, 'Removed'))) q.reload();
  };
  const open = async (e, f) => {
    if (!dataSaver() || f.size < 500 * 1024) return;
    e.preventDefault();
    const url = e.currentTarget.href;
    if (await sure('Download this file?', `It will use ${size(f.size)} of your data.`, 'Download', false)) location.href = url;
  };
  return (
    <Screen title="Files" sub={q.data?.groupName} parent={`/g/${id}`}>
      <Loaded q={q}>{(d) => (
        <>
          {d.canShare && <><input ref={input} type="file" hidden onChange={pick} accept={Object.keys(FILE_TYPES).map((x) => `.${x}`).join(',')} />
            <button class="btn primary wide" disabled={job && !job.error} onClick={() => input.current.click()}><Icon name="plus" size={20} /> Share a file</button></>}
          {job && <div class="card pad" role="status"><b>{job.name}</b>{job.error ? <><p class="error">{job.error}</p><div class="quick"><button class="btn primary" onClick={job.retry}>Try again</button><button class="btn" onClick={() => setJob(null)}>Cancel</button></div></> : <><progress max="100" value={job.percent} /><small>{job.percent < 100 ? `${job.percent}% sent` : 'Almost done'}</small></>}</div>}
          {d.documents.length ? <div class="card list">{d.documents.map((f) => (
            <div class="file" key={f.id}>
              <a class="row" href={`/api/documents/${f.id}/file`} download onClick={(e) => open(e, f)}><span class="ext">{f.ext}</span><span class="rowtext"><b>{f.name}</b><small>{size(f.size)}{f.leadersOnly ? ', leaders only' : ''}. {f.uploader}, {ago(f.createdAt)}</small></span></a>
              <button class="iconbtn" aria-label={`Options for ${f.name}`} onClick={() => menu(f)}><Icon name="more" /></button>
            </div>))}</div> : <Empty icon="folder"><p>No files yet.</p></Empty>}
        </>)}</Loaded>
    </Screen>
  );
}
