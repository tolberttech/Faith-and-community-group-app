import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { Router } from 'express';
import { FILE_TYPES, LIMITS } from '../../shared/constants.js';
import { HttpError, bad, flag, forbidden, text } from '../util.js';

const starts = (b, ...bytes) => bytes.every((x, i) => b[i] === x);
const ZIP = (b) => starts(b, 0x50, 0x4b, 0x03, 0x04);
const OLE = (b) => starts(b, 0xd0, 0xcf, 0x11, 0xe0);
/** The first bytes must match the file name's ending, so a program cannot pose as a document. */
const SIGNATURES = {
  pdf: (b) => b.subarray(0, 1024).includes('%PDF-'), doc: OLE, xls: OLE, ppt: OLE, docx: ZIP, xlsx: ZIP, pptx: ZIP,
  jpg: (b) => starts(b, 0xff, 0xd8, 0xff), jpeg: (b) => starts(b, 0xff, 0xd8, 0xff), png: (b) => starts(b, 0x89, 0x50, 0x4e, 0x47),
  mp3: (b) => starts(b, 0x49, 0x44, 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0), txt: (b) => !b.includes(0),
};

export default function documentRoutes({ db, config, limiter, access }) {
  const r = Router();

  r.get('/groups/:id/documents', (req, res) => {
    const { group, isLeader } = access.requireMember(req.params.id, req.user.id);
    res.json({
      groupName: group.name, isLeader, canShare: isLeader || !!group.members_share_files,
      documents: db.all(
        `SELECT d.id, d.name, d.ext, d.size, d.leaders_only AS leadersOnly, d.created_at AS createdAt, d.uploader_id = ? AS mine, u.name AS uploader
         FROM documents d JOIN users u ON u.id = d.uploader_id
         WHERE d.group_id = ? AND d.removed_at IS NULL AND (d.leaders_only = 0 OR ? OR d.uploader_id = ?) ORDER BY d.id DESC LIMIT 200`, req.user.id, group.id, isLeader ? 1 : 0, req.user.id),
    });
  });

  // Rights are checked before the body is read, so strangers cannot make the server accept megabytes.
  const mayUpload = (req, res, next) => {
    const { group, m, isLeader } = access.requireMember(req.params.id, req.user.id);
    if (!isLeader && !group.members_share_files) throw forbidden('Only leaders can share files in this group.');
    access.requireVoice(m);
    limiter.hit(`upload:${req.user.id}`, 30, 3_600_000);
    req.group = group;
    next();
  };

  r.post('/groups/:id/documents', mayUpload, express.raw({ type: () => true, limit: LIMITS.fileBytes }), async (req, res) => {
    const { group } = req;
    const name = text(req.query.name, 'File name', { max: 150 }).replace(/[\\/:*?"<>|]/g, '_');
    const ext = path.extname(name).slice(1).toLowerCase();
    if (!Object.hasOwn(FILE_TYPES, ext)) throw bad('This kind of file cannot be shared. Use PDF, Word, Excel, PowerPoint, text, photo or MP3.');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('The file is empty.');
    if (!SIGNATURES[ext](req.body)) throw bad('This file looks damaged, or its name does not match what is inside.');
    const used = db.one('SELECT COALESCE(SUM(size), 0) n FROM documents WHERE group_id = ? AND removed_at IS NULL', group.id).n;
    if (used + req.body.length > LIMITS.groupBytes) throw new HttpError(409, 'This group has used all its file space. Remove old files first.');
    const key = crypto.randomUUID();
    await fs.writeFile(path.join(config.filesDir, key), req.body, { mode: 0o600 });
    const id = db.run('INSERT INTO documents (group_id,uploader_id,name,ext,size,storage_key,leaders_only,created_at) VALUES (?,?,?,?,?,?,?,?)',
      group.id, req.user.id, name, ext, req.body.length, key, flag(req.query.leadersOnly), Date.now()).lastInsertRowid;
    res.status(201).json({ id });
  });

  r.get('/documents/:id/file', (req, res) => {
    const { item } = access.requireItem('documents', req.params.id, req.user.id);
    res.download(path.resolve(config.filesDir, item.storage_key), item.name, {
      // Lets the phone resume a broken download instead of paying for it twice.
      acceptRanges: true, cacheControl: false, dotfiles: 'allow', headers: { 'Content-Type': FILE_TYPES[item.ext], 'Content-Security-Policy': "default-src 'none'; sandbox" },
    });
  });

  r.delete('/documents/:id', async (req, res) => {
    const { item, isLeader } = access.requireItem('documents', req.params.id, req.user.id);
    if (!isLeader && item.uploader_id !== req.user.id) throw forbidden();
    db.run('UPDATE documents SET removed_at = ? WHERE id = ?', Date.now(), item.id);
    access.audit(item.group_id, req.user.id, 'removed file', item.name);
    await fs.rm(path.join(config.filesDir, item.storage_key), { force: true });
    res.json({ ok: true });
  });
  return r;
}
