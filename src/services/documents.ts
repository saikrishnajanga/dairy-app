// ═══════════════════════════════════════════════════════════
//  VoiceDiary Pro — Documents Service
//  Secure document management with Supabase Storage + IndexedDB:
//   - PDF, DOC, DOCX, TXT, Images
//   - Private cloud object storage with signed download URLs
//   - Local IndexedDB fallback for offline resilience
//   - Metadata persistence, rename, search, category tags
// ═══════════════════════════════════════════════════════════

import { getSupabase, isSupabaseConfigured } from './supabase';
import { getCurrentUserId } from './auth';
import {
  dbSaveDocument,
  dbGetDocuments,
  dbGetDocumentById,
  dbDeleteDocument,
  type StoredDocument,
} from './db';
import { genId } from './utils';
import { addNotification } from './notifications';
import { saveOrShareFile } from './docExport';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { buildDocx, type DocBlock } from './docx';

export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB limit
export const ALLOWED_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.gdoc',
  '.odt',
  '.rtf',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
];

export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.google-apps.document',
  'application/vnd.oasis.opendocument.text',
  'application/rtf',
  'text/rtf',
  'text/plain',
  'text/markdown',
  'application/json',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/octet-stream',
  'application/zip',
  'application/x-zip-compressed',
];

export const DOCUMENT_CATEGORIES = ['All', 'Personal', 'Work', 'Journal', 'Receipts', 'Other'] as const;

export type DocumentCategory = typeof DOCUMENT_CATEGORIES[number];

export interface DocumentVersion {
  id: string;
  timestamp: number;
  title: string;
  contentHtml: string;
  wordCount: number;
  charCount: number;
  note?: string;
}

export interface DocumentFolder {
  id: string;
  name: string;
  color?: string;
  createdAt: number;
}

export interface DocumentItem {
  id: string;
  userId: string;
  name: string;
  fileSize: number;
  mimeType: string;
  category: string;
  createdAt: number;
  updatedAt: number;
  remoteUrl?: string;
  storagePath?: string;
  hasLocalBlob?: boolean;
  isFavorite?: boolean;
  isLocked?: boolean;
  folderId?: string;
  folderName?: string;
  lastOpenedAt?: number;
  isNativeDoc?: boolean;
  docHtml?: string;
  versions?: DocumentVersion[];
  deletedAt?: number;
}

/** Check if file is supported */
export function validateDocumentFile(file: File): { valid: boolean; error?: string } {
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return { valid: false, error: 'File size exceeds 25 MB limit.' };
  }
  const nameParts = file.name.split('.');
  const ext = nameParts.length > 1 ? '.' + nameParts.pop()?.toLowerCase() : '';
  const mime = file.type?.toLowerCase() || '';

  const isAllowedExt = ext ? ALLOWED_EXTENSIONS.includes(ext) : false;
  const isAllowedMime = mime ? ALLOWED_MIME_TYPES.some((m) => mime.includes(m) || m.includes(mime)) : false;

  // Accept file if it matches allowed extension OR allowed MIME type (or text/image)
  if (!isAllowedExt && !isAllowedMime && !mime.startsWith('text/') && !mime.startsWith('image/')) {
    return {
      valid: false,
      error: `Unsupported format (${ext || mime || 'unknown'}). Supported: Google Docs (.docx, .gdoc, .odt), Word (.docx, .doc), PDF, Text, and Images.`,
    };
  }
  return { valid: true };
}

/** Format file size into human-readable string */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// ─── Multi-Tier Document Blob Storage (Memory + Native FS + IndexedDB) ──────

/** In-memory blob cache for 0ms instant preview immediately after upload or fetch */
const memoryBlobCache = new Map<string, Blob>();

/** Save document binary to Android/iOS native filesystem storage */
async function saveToNativeFs(docId: string, blob: Blob): Promise<boolean> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return false;
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const base64 = btoa(binary);
    await Filesystem.writeFile({
      path: `doc_vault/${docId}`,
      data: base64,
      directory: Directory.Data,
      recursive: true,
    });
    return true;
  } catch (err) {
    console.warn('Native filesystem write notice:', err);
    return false;
  }
}

/** Read document binary from Android/iOS native filesystem storage */
async function readFromNativeFs(docId: string, mimeType: string): Promise<Blob | null> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return null;
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const res = await Filesystem.readFile({
      path: `doc_vault/${docId}`,
      directory: Directory.Data,
    });
    if (res && res.data) {
      const binary = atob(res.data as string);
      const len = binary.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
    }
  } catch {}
  return null;
}

/** Delete document binary from Android/iOS native filesystem storage */
async function deleteFromNativeFs(docId: string): Promise<void> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return;
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    await Filesystem.deleteFile({
      path: `doc_vault/${docId}`,
      directory: Directory.Data,
    });
  } catch {}
}

/**
 * Upload a document file.
 * Saves binary to in-memory cache, native filesystem (on Android), and local IndexedDB.
 * Synchronizes to Supabase Storage if authenticated.
 */
export async function uploadDocument(
  file: File,
  category: string = 'Personal',
  onProgress?: (percent: number) => void
): Promise<DocumentItem> {
  const check = validateDocumentFile(file);
  if (!check.valid) throw new Error(check.error);

  const userId = getCurrentUserId() || 'local_user';
  const docId = genId();
  const safeName = file.name.replace(/[^\w.-]/g, '_');
  const storagePath = `${userId}/${docId}_${safeName}`;
  const now = Date.now();

  onProgress?.(20);

  // Convert raw File to a detached in-memory Blob to eliminate native descriptor binding issues
  let cleanBlob: Blob = file;
  try {
    const buffer = await file.arrayBuffer();
    cleanBlob = new Blob([buffer], { type: file.type || 'application/octet-stream' });
  } catch {
    cleanBlob = file;
  }

  // 1. Immediately cache in memory so preview is available in 0ms right after upload
  memoryBlobCache.set(docId, cleanBlob);

  onProgress?.(40);

  let remoteUrl: string | undefined = undefined;

  // 2. Attempt Supabase Storage upload if online & signed in
  if (isSupabaseConfigured() && getCurrentUserId()) {
    const supabase = getSupabase();
    if (supabase) {
      try {
        const { error: uploadErr } = await supabase.storage
          .from('documents')
          .upload(storagePath, cleanBlob, {
            cacheControl: '3600',
            upsert: true,
          });

        if (uploadErr) {
          console.warn('Supabase storage upload error:', uploadErr.message);
        } else {
          // Generate a signed URL valid for 1 hour
          const { data: signedData } = await supabase.storage
            .from('documents')
            .createSignedUrl(storagePath, 3600);
          if (signedData?.signedUrl) {
            remoteUrl = signedData.signedUrl;
          }

          // Also save metadata row in table 'documents' if available
          await supabase.from('documents').upsert({
            id: docId,
            user_id: userId,
            name: file.name,
            file_size: file.size,
            mime_type: file.type,
            category: category,
            storage_path: storagePath,
            created_at: new Date(now).toISOString(),
            updated_at: new Date(now).toISOString(),
          }).catch(() => {});
        }
      } catch (err) {
        console.warn('Cloud sync error for document:', err);
      }
    }
  }

  onProgress?.(65);

  // 3. Save to native device disk if running on native Android/iOS
  void saveToNativeFs(docId, cleanBlob);

  onProgress?.(80);

  // 4. Save to IndexedDB (with cleanBlob and 2.5s non-blocking fallback)
  const storedDoc: StoredDocument = {
    id: docId,
    userId,
    name: file.name,
    fileSize: file.size,
    mimeType: file.type || 'application/octet-stream',
    category,
    createdAt: now,
    updatedAt: now,
    blob: cleanBlob,
    storagePath,
    remoteUrl,
  };

  try {
    await Promise.race([
      dbSaveDocument(storedDoc),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('IndexedDB save timed out')), 2500)
      ),
    ]);
  } catch (idbErr) {
    console.warn('IndexedDB blob save notice (retained in memory & native disk):', idbErr);
    storedDoc.blob = undefined;
    await dbSaveDocument(storedDoc).catch(() => {});
  }

  onProgress?.(95);

  // Emit event notification
  void addNotification({
    title: '📄 Document Uploaded',
    message: `"${file.name}" was uploaded successfully (${formatFileSize(file.size)}).`,
    type: 'success',
  });

  onProgress?.(100);

  return {
    id: docId,
    userId,
    name: file.name,
    fileSize: file.size,
    mimeType: file.type || 'application/octet-stream',
    category,
    createdAt: now,
    updatedAt: now,
    remoteUrl,
    storagePath,
    hasLocalBlob: true,
  };
}

/**
 * List all documents for the current user.
 * Merges local IndexedDB records with remote metadata if available.
 */
export async function listDocuments(): Promise<DocumentItem[]> {
  const userId = getCurrentUserId() || 'local_user';
  const localDocs = await dbGetDocuments(userId);

  // If connected to Supabase, sync remote metadata
  if (isSupabaseConfigured() && getCurrentUserId()) {
    const supabase = getSupabase();
    if (supabase) {
      try {
        const { data } = await supabase
          .from('documents')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false });

        if (data && Array.isArray(data)) {
          // Merge metadata
          const localMap = new Map(localDocs.map(d => [d.id, d]));
          for (const row of data) {
            if (!localMap.has(row.id)) {
              localDocs.push({
                id: row.id,
                userId: row.user_id,
                name: row.name,
                fileSize: row.file_size,
                mimeType: row.mime_type,
                category: row.category || 'Other',
                createdAt: new Date(row.created_at).getTime(),
                updatedAt: new Date(row.updated_at).getTime(),
                storagePath: row.storage_path,
              });
            }
          }
        }
      } catch {
        // Fallback to local
      }
    }
  }

  return localDocs
    .filter(d => !(d as any).deletedAt)
    .map(d => ({
      id: d.id,
      userId: d.userId,
      name: d.name,
      fileSize: d.fileSize,
      mimeType: d.mimeType,
      category: d.category,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      remoteUrl: d.remoteUrl,
      storagePath: d.storagePath,
      hasLocalBlob: memoryBlobCache.has(d.id) || !!d.blob,
      isFavorite: d.isFavorite,
      isLocked: d.isLocked,
      folderId: d.folderId,
      folderName: d.folderName,
      lastOpenedAt: d.lastOpenedAt,
      isNativeDoc: d.isNativeDoc,
      docHtml: d.docHtml,
      versions: d.versions,
    }));
}

/**
 * Get a downloadable or previewable URL for a document.
 */
export async function getDocumentUrl(doc: DocumentItem): Promise<string> {
  // 1. First check in-memory cache
  if (memoryBlobCache.has(doc.id)) {
    const mem = memoryBlobCache.get(doc.id)!;
    if (mem && mem.size > 0) return URL.createObjectURL(mem);
  }

  // 2. Next check native Android filesystem
  const fromNative = await readFromNativeFs(doc.id, doc.mimeType);
  if (fromNative && fromNative.size > 0) {
    memoryBlobCache.set(doc.id, fromNative);
    return URL.createObjectURL(fromNative);
  }

  // 3. Next check local IndexedDB blob
  try {
    const local = await dbGetDocumentById(doc.id);
    if (local?.blob && local.blob.size > 0) {
      memoryBlobCache.set(doc.id, local.blob);
      return URL.createObjectURL(local.blob);
    }
  } catch {}

  // 4. If remote storage exists, generate a fresh signed URL
  if (doc.storagePath && isSupabaseConfigured()) {
    const supabase = getSupabase();
    if (supabase) {
      const { data } = await supabase.storage
        .from('documents')
        .createSignedUrl(doc.storagePath, 3600);
      if (data?.signedUrl) return data.signedUrl;
    }
  }

  if (doc.remoteUrl) return doc.remoteUrl;
  throw new Error('File content is not available locally or in cloud.');
}

/**
 * Download or share a document to the user's device (works on native Android APK and Web).
 */
export async function downloadDocument(doc: DocumentItem): Promise<void> {
  const blob = await getDocumentBlob(doc);
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  await saveOrShareFile({
    filename: doc.name,
    bytes,
    mime: doc.mimeType || 'application/octet-stream',
    title: doc.name,
    dialogTitle: 'Download or Save Document',
  });
}

/**
 * Retrieve the raw Blob for a document (from memory, native FS, IndexedDB, or cloud).
 */
export async function getDocumentBlob(doc: DocumentItem): Promise<Blob> {
  // 1. In-memory cache (0ms instant access)
  if (memoryBlobCache.has(doc.id)) {
    const mem = memoryBlobCache.get(doc.id)!;
    if (mem && mem.size > 0) return mem;
  }

  // 2. Native Android / iOS Filesystem
  const fromNative = await readFromNativeFs(doc.id, doc.mimeType);
  if (fromNative && fromNative.size > 0) {
    memoryBlobCache.set(doc.id, fromNative);
    return fromNative;
  }

  // 3. Local IndexedDB
  try {
    const local = await dbGetDocumentById(doc.id);
    if (local?.blob && local.blob.size > 0) {
      memoryBlobCache.set(doc.id, local.blob);
      return local.blob;
    }
  } catch (err) {
    console.warn('IndexedDB document fetch notice:', err);
  }

  // 4. Remote Cloud URL fallback
  const url = await getDocumentUrl(doc);
  const resp = await fetch(url);
  const blob = await resp.blob();

  // Cache in memory and native disk
  memoryBlobCache.set(doc.id, blob);
  void saveToNativeFs(doc.id, blob);

  return blob;
}

/**
 * Extract plain text / paragraphs from a Word .docx file blob using JSZip.
 */
export async function extractDocxText(blob: Blob): Promise<string> {
  try {
    const zip = await JSZip.loadAsync(blob);
    const docFile = zip.file('word/document.xml');
    if (!docFile) return '';
    const xmlText = await docFile.async('text');
    if (!xmlText) return '';

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const pNodes = doc.getElementsByTagName('w:p');
    const lines: string[] = [];

    for (let i = 0; i < pNodes.length; i++) {
      const tNodes = pNodes[i].getElementsByTagName('w:t');
      let pText = '';
      for (let j = 0; j < tNodes.length; j++) {
        pText += tNodes[j].textContent || '';
      }
      if (pText.trim()) {
        lines.push(pText.trim());
      }
    }

    if (lines.length > 0) {
      return lines.join('\n\n');
    }

    // Fallback: extract using regex from XML if namespace parsing yielded no w:p
    const matches = xmlText.match(/<w:t[^>]*>([^<]*)<\/w:t>/g);
    if (matches && matches.length > 0) {
      const text = matches
        .map((m) => m.replace(/<[^>]+>/g, ''))
        .filter(Boolean)
        .join(' ');
      if (text.trim()) return text;
    }
  } catch (err) {
    console.warn('Docx text extraction notice:', err);
  }
  return '';
}

/**
 * Extract text from an OpenDocument Text (.odt) file blob using JSZip.
 */
export async function extractOdtText(blob: Blob): Promise<string> {
  try {
    const zip = await JSZip.loadAsync(blob);
    const contentFile = zip.file('content.xml');
    if (!contentFile) return '';
    const xmlText = await contentFile.async('text');
    if (!xmlText) return '';

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const pNodes = doc.getElementsByTagName('text:p');
    const lines: string[] = [];

    for (let i = 0; i < pNodes.length; i++) {
      const text = pNodes[i].textContent || '';
      if (text.trim()) lines.push(text.trim());
    }

    if (lines.length > 0) {
      return lines.join('\n\n');
    }
  } catch (err) {
    console.warn('ODT text extraction notice:', err);
  }
  return '';
}

/**
 * Parse a Google Docs shortcut file (.gdoc) created by Google Drive.
 */
export async function extractGdocInfo(blob: Blob): Promise<{ url?: string; text: string }> {
  try {
    const raw = await blob.text();
    try {
      const json = JSON.parse(raw);
      if (json.url) {
        return {
          url: json.url,
          text: `📄 Google Doc Link: ${json.url}\n\n(This file is a Google Drive shortcut. Tap "Open in Google Docs" to view live in Google Docs, or download as .docx from Google Drive to edit offline.)`,
        };
      }
    } catch {
      return { text: raw };
    }
  } catch (err) {
    console.warn('Gdoc parse notice:', err);
  }
  return { text: '(Google Doc Link File)' };
}

/**
 * Extract readable text from binary legacy Word (.doc) files.
 */
export async function extractLegacyDocText(blob: Blob): Promise<string> {
  try {
    const buffer = await blob.arrayBuffer();
    const uint8 = new Uint8Array(buffer);
    let result = '';
    let current = '';
    for (let i = 0; i < uint8.length; i++) {
      const b = uint8[i];
      if ((b >= 32 && b <= 126) || b === 10 || b === 13) {
        current += String.fromCharCode(b);
      } else {
        if (current.trim().length >= 4) {
          result += current.trim() + '\n';
        }
        current = '';
      }
    }
    if (result.trim()) {
      return result.trim();
    }
  } catch (err) {
    console.warn('Legacy .doc extraction notice:', err);
  }
  return '';
}

/**
 * Extract text from a PDF document blob using PDF.js.
 */
export async function extractPdfText(blob: Blob): Promise<string> {
  try {
    const pdfjsLib = await import('pdfjs-dist');
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version || '3.11.174'}/pdf.worker.min.js`;
    }
    const arrayBuffer = await blob.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: arrayBuffer,
      useSystemFonts: true,
    });
    const pdf = await loadingTask.promise;
    const pagesText: string[] = [];

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const pageStrings = textContent.items
        .map((item: any) => ('str' in item ? item.str : ''))
        .filter(Boolean);
      if (pageStrings.length > 0) {
        pagesText.push(pageStrings.join(' '));
      }
    }

    if (pagesText.length > 0) {
      return pagesText.join('\n\n');
    }
  } catch (err) {
    console.warn('PDF text extraction notice:', err);
  }
  return '';
}

/**
 * Read the text content of a text-based document (.txt, .md, text/*), Word (.docx, .doc), Google Doc (.gdoc, .odt), or PDF (.pdf).
 */
export async function getDocumentTextContent(doc: DocumentItem): Promise<string> {
  const blob = await getDocumentBlob(doc);
  const ext = doc.name.split('.').pop()?.toLowerCase() || '';

  if (ext === 'docx') {
    const extracted = await extractDocxText(blob);
    if (extracted && extracted.trim()) {
      return extracted;
    }
    return '(Word Document: Tap "Edit Doc" to view and edit formatted text)';
  }

  if (ext === 'doc') {
    const fromDocx = await extractDocxText(blob);
    if (fromDocx && fromDocx.trim()) return fromDocx;
    const legacy = await extractLegacyDocText(blob);
    if (legacy && legacy.trim()) return legacy;
    return '(Word Document: Tap "Edit Doc" to view and edit formatted text)';
  }

  if (ext === 'gdoc' || doc.mimeType?.includes('google-apps')) {
    const gdoc = await extractGdocInfo(blob);
    return gdoc.text;
  }

  if (ext === 'odt') {
    const extracted = await extractOdtText(blob);
    if (extracted && extracted.trim()) return extracted;
  }

  if (ext === 'pdf' || doc.mimeType?.includes('pdf')) {
    const extracted = await extractPdfText(blob);
    if (extracted && extracted.trim()) {
      return extracted;
    }
    return '(PDF Document: Tap "Edit Doc" to view and edit extracted text)';
  }

  return await blob.text();
}

/**
 * Update the text content of an existing document and persist to IndexedDB & Supabase.
 */
export async function updateDocumentTextContent(
  docId: string,
  newText: string,
  newCategory?: string
): Promise<void> {
  const local = await dbGetDocumentById(docId);
  if (!local) throw new Error('Document not found in vault.');

  const blob = new Blob([newText], { type: local.mimeType || 'text/plain' });
  const now = Date.now();
  local.blob = blob;
  local.fileSize = blob.size;
  local.updatedAt = now;
  if (newCategory) local.category = newCategory;

  // Persist updated blob to memory and native filesystem
  memoryBlobCache.set(docId, blob);
  void saveToNativeFs(docId, blob);

  await dbSaveDocument(local);

  // Sync updated file to Supabase Storage if authenticated
  if (local.storagePath && isSupabaseConfigured() && getCurrentUserId()) {
    const supabase = getSupabase();
    if (supabase) {
      try {
        await supabase.storage
          .from('documents')
          .upload(local.storagePath, blob, {
            upsert: true,
            contentType: local.mimeType || 'text/plain',
          });

        await supabase
          .from('documents')
          .update({
            file_size: blob.size,
            category: local.category,
            updated_at: new Date(now).toISOString(),
          })
          .eq('id', docId);
      } catch (e) {
        console.warn('Could not sync updated document to cloud:', e);
      }
    }
  }

  void addNotification({
    title: '📝 Document Saved',
    message: `"${local.name}" was edited and saved (${formatFileSize(blob.size)}).`,
    type: 'success',
  });
}

/**
 * Create a brand new text document directly in the document vault.
 */
export async function createTextDocument(
  name: string,
  content: string,
  category: string = 'Personal'
): Promise<DocumentItem> {
  const safeName = name.trim().endsWith('.txt') ? name.trim() : `${name.trim() || 'Untitled Document'}.txt`;
  const file = new File([content], safeName, { type: 'text/plain' });
  return await uploadDocument(file, category);
}

/**
 * Generate a real Microsoft Word .docx File object from a title and text.
 * Supports unlimited lines/paragraphs.
 */
export function createWordDocFile(title: string, content: string): File {
  const safeTitle = title.replace(/\.[^/.]+$/, '').trim() || 'Untitled Document';
  const paragraphs = content.split('\n');
  const blocks: DocBlock[] = [];

  // Document Heading / Title
  blocks.push({
    type: 'title',
    runs: [{ text: safeTitle, bold: true }],
  });

  // Paragraphs (unlimited lines support)
  for (const para of paragraphs) {
    if (para.trim()) {
      blocks.push({
        type: 'paragraph',
        runs: [{ text: para }],
      });
    }
  }

  const docxBytes = buildDocx(blocks, { title: safeTitle });
  return new File([docxBytes], `${safeTitle}.docx`, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

/**
 * Generate a real PDF File object from a title and text.
 * Automatically wraps lines and adds pages for unlimited writing length.
 */
export function createPdfDocFile(title: string, content: string): File {
  const safeTitle = title.replace(/\.[^/.]+$/, '').trim() || 'Untitled Document';
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const maxLineWidth = pageWidth - margin * 2;
  let cursorY = margin + 25;

  // Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(30, 30, 30);
  const titleLines = doc.splitTextToSize(safeTitle, maxLineWidth);
  doc.text(titleLines, margin, cursorY);
  cursorY += titleLines.length * 22 + 15;

  // Horizontal divider rule
  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(1);
  doc.line(margin, cursorY, pageWidth - margin, cursorY);
  cursorY += 18;

  // Content lines (unlimited lines support with automatic pagination)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.setTextColor(50, 50, 50);

  const paragraphs = content.split('\n');
  for (const para of paragraphs) {
    if (!para.trim()) {
      cursorY += 14;
      if (cursorY > pageHeight - margin) {
        doc.addPage();
        cursorY = margin + 25;
      }
      continue;
    }

    const lines = doc.splitTextToSize(para, maxLineWidth);
    for (const line of lines) {
      if (cursorY > pageHeight - margin) {
        doc.addPage();
        cursorY = margin + 25;
      }
      doc.text(line, margin, cursorY);
      cursorY += 18;
    }
    cursorY += 8; // paragraph spacing
  }

  const arrayBuffer = doc.output('arraybuffer');
  return new File([new Uint8Array(arrayBuffer)], `${safeTitle}.pdf`, {
    type: 'application/pdf',
  });
}

/**
 * Rename a document.
 */
export async function renameDocument(id: string, newName: string): Promise<void> {
  const local = await dbGetDocumentById(id);
  if (local) {
    local.name = newName.trim();
    local.updatedAt = Date.now();
    await dbSaveDocument(local);
  }

  if (isSupabaseConfigured() && getCurrentUserId()) {
    const supabase = getSupabase();
    if (supabase) {
      await supabase
        .from('documents')
        .update({ name: newName.trim(), updated_at: new Date().toISOString() })
        .eq('id', id)
        .catch(() => {});
    }
  }
}

/**
 * Delete a document from IndexedDB, CacheStorage, and cloud storage safely.
 */
export async function deleteDocument(doc: DocumentItem): Promise<void> {
  // 1. Delete from memory cache and native filesystem
  memoryBlobCache.delete(doc.id);
  void deleteFromNativeFs(doc.id);

  // 2. Delete from IndexedDB
  try {
    await dbDeleteDocument(doc.id);
  } catch (err) {
    console.warn('Local document delete notice:', err);
  }

  // Attempt cloud delete if connected
  if (isSupabaseConfigured() && getCurrentUserId()) {
    try {
      const supabase = getSupabase();
      if (supabase) {
        if (doc.storagePath) {
          try {
            await supabase.storage.from('documents').remove([doc.storagePath]);
          } catch {}
        }
        try {
          await supabase.from('documents').delete().eq('id', doc.id);
        } catch {}
      }
    } catch (err) {
      console.warn('Remote document delete notice:', err);
    }
  }

  try {
    void addNotification({
      title: '🗑️ Document Deleted',
      message: `"${doc.name}" was removed.`,
      type: 'info',
    });
  } catch {}
}

// ═══════════════════════════════════════════════════════════
//  Document Vault 2.0 — Professional Document Management & Editor
// ═══════════════════════════════════════════════════════════

const FOLDERS_KEY_PREFIX = 'vd_doc_folders::';

/** Get user-defined document folders */
export function getDocumentFolders(userId?: string): DocumentFolder[] {
  try {
    const uid = userId || getCurrentUserId() || 'local_user';
    const raw = localStorage.getItem(`${FOLDERS_KEY_PREFIX}${uid}`);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

/** Save user-defined document folders */
export function saveDocumentFolders(folders: DocumentFolder[], userId?: string): void {
  try {
    const uid = userId || getCurrentUserId() || 'local_user';
    localStorage.setItem(`${FOLDERS_KEY_PREFIX}${uid}`, JSON.stringify(folders));
  } catch {}
}

/** Create a new document folder */
export function createDocumentFolder(name: string, color?: string): DocumentFolder {
  const folders = getDocumentFolders();
  const newFolder: DocumentFolder = {
    id: 'fld_' + genId(),
    name: name.trim(),
    color: color || '#3b82f6',
    createdAt: Date.now(),
  };
  folders.push(newFolder);
  saveDocumentFolders(folders);
  return newFolder;
}

/** Delete a document folder */
export function deleteDocumentFolder(folderId: string): void {
  const folders = getDocumentFolders().filter((f) => f.id !== folderId);
  saveDocumentFolders(folders);
}

/** Compute word and character counts from HTML */
export function getHtmlStats(html: string): { words: number; chars: number } {
  if (!html) return { words: 0, chars: 0 };
  const div = document.createElement('div');
  div.innerHTML = html;
  const text = (div.textContent || div.innerText || '').trim();
  const chars = text.length;
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  return { words, chars };
}

/**
 * Create a brand new editable native document directly in Document Vault.
 */
export async function createBlankDocument(
  title: string = 'Untitled Document',
  category: string = 'Personal',
  initialHtml: string = '<p><br></p>',
  folderId?: string,
  folderName?: string
): Promise<DocumentItem> {
  const userId = getCurrentUserId() || 'local_user';
  const docId = genId();
  const safeTitle = title.trim() || 'Untitled Document';
  const fileName = safeTitle.endsWith('.docx')
    ? safeTitle
    : safeTitle.endsWith('.doc')
    ? safeTitle
    : `${safeTitle}.docx`;

  const storagePath = `${userId}/${docId}_${fileName.replace(/[^\w.-]/g, '_')}`;
  const now = Date.now();
  const blob = new Blob([initialHtml], { type: 'text/html;charset=utf-8' });

  const stats = getHtmlStats(initialHtml);
  const initialVersion: DocumentVersion = {
    id: 'ver_' + genId(),
    timestamp: now,
    title: safeTitle,
    contentHtml: initialHtml,
    wordCount: stats.words,
    charCount: stats.chars,
    note: 'Initial creation',
  };

  const storedDoc: StoredDocument = {
    id: docId,
    userId,
    name: fileName,
    fileSize: blob.size,
    mimeType: 'text/html;charset=utf-8',
    category: folderName || category,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    blob,
    storagePath,
    isFavorite: false,
    folderId,
    folderName,
    isNativeDoc: true,
    docHtml: initialHtml,
    versions: [initialVersion],
  };

  memoryBlobCache.set(docId, blob);
  void saveToNativeFs(docId, blob);
  await dbSaveDocument(storedDoc);

  // Cloud sync if authenticated
  if (isSupabaseConfigured() && getCurrentUserId()) {
    const supabase = getSupabase();
    if (supabase) {
      try {
        await supabase.storage
          .from('documents')
          .upload(storagePath, blob, { upsert: true, contentType: 'text/html;charset=utf-8' });
        await supabase.from('documents').upsert({
          id: docId,
          user_id: userId,
          name: fileName,
          file_size: blob.size,
          mime_type: 'text/html;charset=utf-8',
          category: storedDoc.category,
          storage_path: storagePath,
          created_at: new Date(now).toISOString(),
          updated_at: new Date(now).toISOString(),
        }).catch(() => {});
      } catch (err) {
        console.warn('Could not sync new document to cloud:', err);
      }
    }
  }

  return {
    id: storedDoc.id,
    userId: storedDoc.userId,
    name: storedDoc.name,
    fileSize: storedDoc.fileSize,
    mimeType: storedDoc.mimeType,
    category: storedDoc.category,
    createdAt: storedDoc.createdAt,
    updatedAt: storedDoc.updatedAt,
    lastOpenedAt: storedDoc.lastOpenedAt,
    storagePath: storedDoc.storagePath,
    hasLocalBlob: true,
    isFavorite: false,
    folderId,
    folderName,
    isNativeDoc: true,
    docHtml: initialHtml,
    versions: [initialVersion],
  };
}

/**
 * Save native document content with version snapshot tracking and reliable autosave.
 */
export async function saveNativeDocument(
  docId: string,
  title: string,
  htmlContent: string,
  options?: { note?: string; forceSnapshot?: boolean }
): Promise<DocumentItem> {
  const local = await dbGetDocumentById(docId);
  if (!local) throw new Error('Document not found in vault.');

  // Safe Serialization Protection: Never overwrite valid content with blank content
  const currentHtml = local.docHtml || '';
  const newHtmlClean = (htmlContent || '').trim();
  if (!newHtmlClean && currentHtml && currentHtml.replace(/<[^>]*>/g, '').trim().length > 10) {
    throw new Error('Safety guard: Empty content cannot overwrite existing document.');
  }

  const now = Date.now();
  const safeTitle = title.trim() || local.name || 'Untitled Document';
  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });

  local.name = safeTitle;
  local.docHtml = htmlContent;
  local.blob = blob;
  local.fileSize = blob.size;
  local.updatedAt = now;
  local.lastOpenedAt = now;
  local.isNativeDoc = true;

  // Manage version history snapshots
  const versions: DocumentVersion[] = local.versions || [];
  const stats = getHtmlStats(htmlContent);
  const lastVer = versions[versions.length - 1];

  // Snapshot if forced or if > 4 minutes since last version and content has changed
  const shouldSnapshot =
    options?.forceSnapshot ||
    !lastVer ||
    (now - lastVer.timestamp > 4 * 60 * 1000 && lastVer.contentHtml !== htmlContent);

  if (shouldSnapshot) {
    const newVer: DocumentVersion = {
      id: 'ver_' + genId(),
      timestamp: now,
      title: safeTitle,
      contentHtml: htmlContent,
      wordCount: stats.words,
      charCount: stats.chars,
      note: options?.note || (options?.forceSnapshot ? 'Manual checkpoint' : 'Autosave snapshot'),
    };
    versions.push(newVer);
    // Keep up to 25 versions to avoid infinite growth
    if (versions.length > 25) {
      versions.shift();
    }
    local.versions = versions;
  }

  memoryBlobCache.set(docId, blob);
  void saveToNativeFs(docId, blob);
  await dbSaveDocument(local);

  // Sync to Supabase
  if (local.storagePath && isSupabaseConfigured() && getCurrentUserId()) {
    const supabase = getSupabase();
    if (supabase) {
      try {
        await supabase.storage
          .from('documents')
          .upload(local.storagePath, blob, {
            upsert: true,
            contentType: 'text/html;charset=utf-8',
          });

        await supabase
          .from('documents')
          .update({
            name: local.name,
            file_size: blob.size,
            category: local.category,
            updated_at: new Date(now).toISOString(),
          })
          .eq('id', docId);
      } catch (err) {
        console.warn('Cloud sync error during document save:', err);
      }
    }
  }

  return {
    id: local.id,
    userId: local.userId,
    name: local.name,
    fileSize: local.fileSize,
    mimeType: local.mimeType,
    category: local.category,
    createdAt: local.createdAt,
    updatedAt: local.updatedAt,
    lastOpenedAt: local.lastOpenedAt,
    storagePath: local.storagePath,
    hasLocalBlob: true,
    isFavorite: local.isFavorite,
    folderId: local.folderId,
    folderName: local.folderName,
    isNativeDoc: true,
    docHtml: local.docHtml,
    versions: local.versions,
  };
}

/**
 * Get native HTML content of a document (with fallbacks for older documents).
 */
export async function getNativeDocumentHtml(doc: DocumentItem): Promise<string> {
  const local = await dbGetDocumentById(doc.id);
  if (local?.docHtml) {
    return local.docHtml;
  }

  // Extract from blob or text content
  try {
    const blob = await getDocumentBlob(doc);
    const text = await getDocumentTextContent(doc);
    if (!text || !text.trim()) {
      return '<p><br></p>';
    }

    // Convert extracted text/paragraphs to HTML
    const paragraphs = text
      .split(/\n\n+/)
      .map((p) => `<p>${p.replace(/\n/g, '<br/>')}</p>`)
      .join('');

    return paragraphs || '<p><br></p>';
  } catch {
    return '<p><br></p>';
  }
}

/**
 * Duplicate a document in Document Vault ("Make a copy").
 */
export async function duplicateDocument(docId: string): Promise<DocumentItem> {
  const local = await dbGetDocumentById(docId);
  if (!local) throw new Error('Document not found in vault.');

  const userId = getCurrentUserId() || 'local_user';
  const newId = genId();
  const nameParts = local.name.split('.');
  const ext = nameParts.length > 1 ? '.' + nameParts.pop() : '';
  const base = nameParts.join('.');
  const newName = `Copy of ${base}${ext}`;
  const now = Date.now();
  const newStoragePath = `${userId}/${newId}_${newName.replace(/[^\w.-]/g, '_')}`;

  const blob = local.blob ? new Blob([local.blob], { type: local.mimeType }) : new Blob([local.docHtml || ''], { type: 'text/html' });

  const duplicated: StoredDocument = {
    ...local,
    id: newId,
    name: newName,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    storagePath: newStoragePath,
    blob,
    isFavorite: false,
    versions: local.versions ? [...local.versions] : [],
  };

  memoryBlobCache.set(newId, blob);
  void saveToNativeFs(newId, blob);
  await dbSaveDocument(duplicated);

  // Cloud sync if online
  if (isSupabaseConfigured() && getCurrentUserId()) {
    const supabase = getSupabase();
    if (supabase) {
      try {
        await supabase.storage.from('documents').upload(newStoragePath, blob, { upsert: true });
        await supabase.from('documents').upsert({
          id: newId,
          user_id: userId,
          name: newName,
          file_size: blob.size,
          mime_type: duplicated.mimeType,
          category: duplicated.category,
          storage_path: newStoragePath,
          created_at: new Date(now).toISOString(),
          updated_at: new Date(now).toISOString(),
        }).catch(() => {});
      } catch (err) {
        console.warn('Cloud sync error duplicating document:', err);
      }
    }
  }

  void addNotification({
    title: '📄 Document Duplicated',
    message: `Created "${newName}"`,
    type: 'success',
  });

  return {
    id: duplicated.id,
    userId: duplicated.userId,
    name: duplicated.name,
    fileSize: duplicated.fileSize,
    mimeType: duplicated.mimeType,
    category: duplicated.category,
    createdAt: duplicated.createdAt,
    updatedAt: duplicated.updatedAt,
    lastOpenedAt: duplicated.lastOpenedAt,
    storagePath: duplicated.storagePath,
    hasLocalBlob: true,
    isFavorite: false,
    folderId: duplicated.folderId,
    folderName: duplicated.folderName,
    isNativeDoc: duplicated.isNativeDoc,
    docHtml: duplicated.docHtml,
    versions: duplicated.versions,
  };
}

/**
 * Toggle favorite status of a document.
 */
export async function toggleFavoriteDocument(docId: string): Promise<boolean> {
  const local = await dbGetDocumentById(docId);
  if (!local) throw new Error('Document not found in vault.');

  local.isFavorite = !local.isFavorite;
  local.updatedAt = Date.now();
  await dbSaveDocument(local);
  return local.isFavorite;
}

/**
 * Toggle locked status of a document (prevents edits and deletion).
 */
export async function toggleLockDocument(docId: string): Promise<boolean> {
  const local = await dbGetDocumentById(docId);
  if (!local) throw new Error('Document not found in vault.');

  local.isLocked = !local.isLocked;
  local.updatedAt = Date.now();
  await dbSaveDocument(local);
  return !!local.isLocked;
}

/**
 * Move a document to a folder or category.
 */
export async function moveDocumentToFolder(
  docId: string,
  folderId?: string,
  folderName?: string
): Promise<void> {
  const local = await dbGetDocumentById(docId);
  if (!local) throw new Error('Document not found in vault.');

  local.folderId = folderId;
  local.folderName = folderName;
  if (folderName) {
    local.category = folderName;
  }
  local.updatedAt = Date.now();
  await dbSaveDocument(local);

  if (isSupabaseConfigured() && getCurrentUserId()) {
    const supabase = getSupabase();
    if (supabase) {
      await supabase
        .from('documents')
        .update({
          category: local.category,
          updated_at: new Date(local.updatedAt).toISOString(),
        })
        .eq('id', docId)
        .catch(() => {});
    }
  }
}

/**
 * Record document opened timestamp for Recently Opened shelf.
 */
export async function recordDocumentOpened(docId: string): Promise<void> {
  const local = await dbGetDocumentById(docId);
  if (local) {
    local.lastOpenedAt = Date.now();
    await dbSaveDocument(local);
  }
}

/**
 * Restore a document to a previous version snapshot.
 */
export async function restoreDocumentVersion(
  docId: string,
  versionId: string
): Promise<DocumentItem> {
  const local = await dbGetDocumentById(docId);
  if (!local) throw new Error('Document not found in vault.');

  const versions = local.versions || [];
  const target = versions.find((v) => v.id === versionId);
  if (!target) throw new Error('Version snapshot not found.');

  // Create a restoration checkpoint before restoring
  return await saveNativeDocument(docId, local.name, target.contentHtml, {
    note: `Restored to version from ${new Date(target.timestamp).toLocaleString()}`,
    forceSnapshot: true,
  });
}
