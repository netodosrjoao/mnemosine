import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parentOf,
  resolveImageUrl,
  timestampName,
  today,
  isMarkdownPath,
  toDocumentPath,
} from '../src/client/paths.ts';

test('parentOf', () => {
  assert.equal(parentOf('a/b/c.md'), 'a/b');
  assert.equal(parentOf('c.md'), '');
});

test('toDocumentPath adds .md and rejects folders or blanks', () => {
  assert.equal(toDocumentPath(' notes '), 'notes.md');
  assert.equal(toDocumentPath('todo.TXT'), 'todo.TXT');
  assert.equal(toDocumentPath('data.csv'), 'data.csv.md');
  assert.equal(toDocumentPath('/novel/ch-1.markdown'), 'novel/ch-1.markdown');
  assert.equal(toDocumentPath('novel/'), null);
  assert.equal(toDocumentPath('   '), null);
});

test('isMarkdownPath tells Markdown from plain text', () => {
  assert.equal(isMarkdownPath('a/notes.md'), true);
  assert.equal(isMarkdownPath('notes.Markdown'), true);
  assert.equal(isMarkdownPath('todo.txt'), false);
});

test('resolveImageUrl resolves relative to the document, root or as-is', () => {
  assert.equal(resolveImageUrl('assets/a.png', 'novel/ch-1.md'), '/api/raw/novel/assets/a.png');
  assert.equal(resolveImageUrl('assets/a.png', 'notes.md'), '/api/raw/assets/a.png');
  assert.equal(resolveImageUrl('../img/a b.png', 'novel/ch-1.md'), '/api/raw/img/a%20b.png');
  assert.equal(resolveImageUrl('/img/a.png', 'novel/ch-1.md'), '/api/raw/img/a.png');
  assert.equal(resolveImageUrl('https://x.org/a.png', 'notes.md'), 'https://x.org/a.png');
  assert.equal(resolveImageUrl('data:image/png;base64,AA', 'notes.md'), 'data:image/png;base64,AA');
});

test('date-based names use local time', () => {
  const date = new Date(2026, 0, 5, 9, 4, 3);
  assert.equal(today(date), '2026-01-05');
  assert.equal(timestampName(date), '2026-01-05-090403');
});
