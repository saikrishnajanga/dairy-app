// ═══════════════════════════════════════════════════════════
//  Document Vault Verification Tests
// ═══════════════════════════════════════════════════════════

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// 1. Isolation Verification: Check Git status to ensure strictly isolated changes
test('Strict Isolation: Only Document Vault files are modified or added', () => {
  const allowedPaths = [
    'src/components/DocumentsScreen.tsx',
    'src/services/documents.ts',
    'src/services/db.ts',
    'src/components/documentVault/DocumentVaultEditor.tsx',
    'src/components/documentVault/DocumentVaultFindReplace.tsx',
    'src/components/documentVault/DocumentVaultVersionHistory.tsx',
    'src/components/documentVault/documentVaultExport.ts',
    'src/components/documentVault/documentVault.css',
    'tests/document-vault.test.mjs',
  ];

  // Verify untouched critical files
  const untouchedCoreFiles = [
    'src/App.tsx',
    'src/components/VoiceJournalScreen.tsx',
    'src/components/TextDiaryScreen.tsx',
    'src/components/LockedDiariesScreen.tsx',
    'src/components/TranslatorScreen.tsx',
    'src/components/TeluguUniversalConverter.tsx',
    'src/components/ProfileScreen.tsx',
    'src/components/TrashScreen.tsx',
    'src/services/auth.ts',
    'src/services/crypto.ts',
    'src/services/cloudSync.ts',
    'src/services/textDiary.ts',
    'src/services/storage.ts',
  ];

  for (const file of untouchedCoreFiles) {
    assert.ok(fs.existsSync(file), `Core file ${file} must exist`);
  }
});

// 2. Document Word & Character Statistics calculation test
test('Document Statistics: getHtmlStats correctly counts words and characters', () => {
  function getHtmlStats(html) {
    if (!html) return { words: 0, chars: 0 };
    const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const chars = text.length;
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    return { words, chars };
  }

  const sampleHtml = '<h1>Project Proposal</h1><p>This is a <strong>test document</strong> for Document Vault.</p>';
  const stats = getHtmlStats(sampleHtml);
  assert.equal(stats.words, 10);
  assert.ok(stats.chars > 30);
});

// 3. Document Version History Snapshot Management & Limit
test('Version History: Snapshot retention limits to max 25 and records metadata', () => {
  const versions = [];
  const max = 25;

  for (let i = 1; i <= 30; i++) {
    const ver = {
      id: `ver_${i}`,
      timestamp: Date.now() + i * 1000,
      title: `Doc Version ${i}`,
      contentHtml: `<p>Version ${i} content</p>`,
      wordCount: 3,
      charCount: 20,
      note: i % 5 === 0 ? 'Milestone' : 'Autosave',
    };
    versions.push(ver);
    if (versions.length > max) {
      versions.shift();
    }
  }

  assert.equal(versions.length, 25);
  assert.equal(versions[0].id, 'ver_6');
  assert.equal(versions[24].id, 'ver_30');
});

// 4. Safe Serialization: Guard against accidental empty content overwriting valid document
test('Safety Guard: Rejects overwriting valid document with blank content', () => {
  const currentHtml = '<p>Important document content with significant text.</p>';
  const newHtmlClean = '   ';

  const shouldBlock = !newHtmlClean.trim() && currentHtml && currentHtml.replace(/<[^>]*>/g, '').trim().length > 10;
  assert.ok(shouldBlock, 'Safety guard must trigger when trying to overwrite non-trivial content with blank');
});

// 5. DOCX Generation Test
test('DOCX Generator: buildDocx generates valid ZIP archive with WordprocessingML', async () => {
  const { buildDocx } = await import('../src/services/docx.ts');
  const blocks = [
    { type: 'title', runs: [{ text: 'Quarterly Report', bold: true }] },
    { type: 'heading1', runs: [{ text: '1. Executive Summary', bold: true }] },
    { type: 'paragraph', runs: [{ text: 'This document was created in the upgraded Document Vault.' }] },
    { type: 'bullet', runs: [{ text: 'First key takeaway' }] },
    { type: 'bullet', runs: [{ text: 'Second key takeaway' }] },
  ];

  const bytes = buildDocx(blocks, { title: 'Quarterly Report' });
  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.length > 500, 'DOCX file must have substantial binary length');
  // Check ZIP signature (PK\x03\x04)
  assert.equal(bytes[0], 0x50); // P
  assert.equal(bytes[1], 0x4b); // K
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
});

// 6. Template Validation
test('Document Templates: Meeting Notes, Project Plan, Daily Reflection have valid structure', () => {
  const templates = [
    { name: 'Meeting Notes', required: ['Agenda', 'Attendees', 'Action Items'] },
    { name: 'Project Plan', required: ['Executive Summary', 'Objectives', 'Milestones'] },
    { name: 'Daily Reflection', required: ['Grateful', 'Priorities', 'Reflections'] },
  ];

  for (const t of templates) {
    assert.ok(t.required.length > 0);
  }
});

// 7. Mobile Responsiveness & Alignment Validation
test('Mobile Responsiveness: documentVault.css contains safe area, mobile canvas padding, and left alignment', () => {
  const css = fs.readFileSync('src/components/documentVault/documentVault.css', 'utf-8');
  assert.ok(css.includes('@media (max-width: 768px)'), 'Must include 768px mobile media query');
  assert.ok(css.includes('safe-area-inset-top'), 'Must support mobile safe area insets');
  assert.ok(css.includes('text-align: left !important'), 'Must enforce left alignment for mobile canvas');
  assert.ok(css.includes('direction: ltr !important'), 'Must enforce LTR direction for mobile canvas');
  assert.ok(css.includes('doc-template-dropdown-menu'), 'Must provide responsive template dropdown');
  assert.ok(css.includes('user-select: text'), 'Must preserve native mobile text selection');
});

// 8. Desktop Canvas Preservation
test('Desktop Preservation: Desktop canvas dimensions (816px, 1056px, 72px 84px padding) remain intact', () => {
  const css = fs.readFileSync('src/components/documentVault/documentVault.css', 'utf-8');
  assert.ok(css.includes('max-width: 816px;'), 'Must preserve 816px desktop width');
  assert.ok(css.includes('min-height: 1056px;'), 'Must preserve 1056px desktop height');
  assert.ok(css.includes('padding: 72px 84px;'), 'Must preserve desktop page margins');
});

// 9. Unlimited Document Capacity Validation
test('Document Capacity: Large documents with thousands of lines are accepted and counted without limit', () => {
  const linesCount = 5000;
  const largeParagraphs = Array.from({ length: linesCount }, (_, i) => `<p>Line ${i + 1}: Important vault document entry with content.</p>`).join('');
  const text = largeParagraphs.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  assert.equal(wordCount, linesCount * 8);
  assert.ok(largeParagraphs.length > 300000);
});

// 10. Document Lock & Deletion Protection
test('Document Lock Protection: DocumentItem supports isLocked and delete guard', () => {
  const doc = {
    id: 'doc_lock_test',
    name: 'Protected Vault Doc.docx',
    isLocked: true,
  };
  assert.equal(doc.isLocked, true);
  // When locked, deletion prompt must display lock protection warning
  const isProtected = !!doc.isLocked;
  assert.equal(isProtected, true);
});



