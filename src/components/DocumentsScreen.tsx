// ═══════════════════════════════════════════════════════════
//  VoiceDiary Pro — Document Vault 2.0
//  Google Docs & Microsoft Word style Document Management & Editing
//  Features:
//   - Blank documents & rich templates (Meeting Notes, Project Plan, Journal, Resume)
//   - Google Docs & MS Word style rich text editor inside Document Vault
//   - Search by title and content
//   - Sorting (Modified, Created, Name, Size)
//   - Grid view & List view layouts
//   - Recently opened shelf
//   - Favorites filter (⭐)
//   - Custom folders & category organization
//   - Duplicate document ("Make a copy")
//   - Multi-tier autosave & offline sync
//   - Multi-page PDF, DOCX, TXT exports & clean print
//   - Trash & 30-day recovery integration
// ═══════════════════════════════════════════════════════════

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  listDocuments,
  uploadDocument,
  downloadDocument,
  renameDocument,
  formatFileSize,
  getDocumentTextContent,
  getDocumentBlob,
  createBlankDocument,
  duplicateDocument,
  toggleFavoriteDocument,
  toggleLockDocument,
  moveDocumentToFolder,
  recordDocumentOpened,
  getDocumentFolders,
  createDocumentFolder,
  DOCUMENT_CATEGORIES,
  type DocumentItem,
  type DocumentCategory,
  type DocumentFolder,
} from '../services/documents';
import type { TextDiaryEntry } from '../services/textDiary';
import ConfirmDialog from './ConfirmDialog';
import { hapticTap } from '../services/utils';
import PdfViewer from './PdfViewer';
import { moveDocumentToTrash } from '../services/trash';
import DocumentVaultEditor from './documentVault/DocumentVaultEditor';
import './documentVault/documentVault.css';

// SVG Icons
const UploadCloudIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
    <path d="M12 12v9" />
    <path d="m16 16-4-4-4 4" />
  </svg>
);

const PlusIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

const ViewEyeIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const DownloadTrayIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

const EditPenIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
  </svg>
);

const DocEditIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="16" y1="13" x2="8" y2="13" />
    <line x1="16" y1="17" x2="8" y2="17" />
    <polyline points="10 9 9 9 8 9" />
  </svg>
);

const TrashDeleteIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <line x1="10" y1="11" x2="10" y2="17" />
    <line x1="14" y1="11" x2="14" y2="17" />
  </svg>
);

const CopyDuplicateIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

const FolderIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </svg>
);

// Built-in Document Templates
const DOCUMENT_TEMPLATES = [
  {
    id: 'blank',
    name: 'Blank Document',
    icon: '📄',
    desc: 'Start with a clean page',
    html: '<p><br></p>',
  },
  {
    id: 'meeting',
    name: 'Meeting Notes',
    icon: '📝',
    desc: 'Agenda, attendees & action items',
    html: `<h1>Meeting Notes</h1>
<p><strong>Date:</strong> ${new Date().toLocaleDateString()} | <strong>Time:</strong> 10:00 AM | <strong>Location:</strong> Main Room</p>
<hr/>
<h2>Attendees</h2>
<ul>
  <li>Person 1 (Lead)</li>
  <li>Person 2</li>
  <li>Person 3</li>
</ul>
<h2>Agenda</h2>
<ol>
  <li>Project status review</li>
  <li>Blockers and solutions</li>
  <li>Next sprint milestones</li>
</ol>
<h2>Action Items</h2>
<table style="width:100%; border-collapse:collapse; margin:16px 0;">
  <thead>
    <tr style="background:#f1f5f9;">
      <th style="border:1px solid #cbd5e1; padding:8px 12px; text-align:left;">Action Item</th>
      <th style="border:1px solid #cbd5e1; padding:8px 12px; text-align:left;">Owner</th>
      <th style="border:1px solid #cbd5e1; padding:8px 12px; text-align:left;">Due Date</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Finalize proposal</td>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Lead</td>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Friday</td>
    </tr>
    <tr>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Review feedback</td>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Team</td>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Next Monday</td>
    </tr>
  </tbody>
</table>
<p><br></p>`,
  },
  {
    id: 'project',
    name: 'Project Plan',
    icon: '📊',
    desc: 'Objectives, scope, timeline & budget',
    html: `<h1>Project Plan: New Initiative</h1>
<p><em>Prepared by Voice Diary Vault • Version 1.0</em></p>
<hr/>
<h2>1. Executive Summary</h2>
<p>Provide a high-level summary of the initiative and desired outcomes here.</p>
<h2>2. Objectives & Scope</h2>
<ul>
  <li>Deliver a high-quality product on time.</li>
  <li>Ensure cross-platform compatibility.</li>
  <li>Empower users with seamless offline workflows.</li>
</ul>
<h2>3. Key Milestones</h2>
<table style="width:100%; border-collapse:collapse; margin:16px 0;">
  <thead>
    <tr style="background:#f1f5f9;">
      <th style="border:1px solid #cbd5e1; padding:8px 12px;">Phase</th>
      <th style="border:1px solid #cbd5e1; padding:8px 12px;">Deliverable</th>
      <th style="border:1px solid #cbd5e1; padding:8px 12px;">Target Date</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Phase 1</td>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Design & Architecture</td>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Month 1</td>
    </tr>
    <tr>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Phase 2</td>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Core Implementation</td>
      <td style="border:1px solid #cbd5e1; padding:8px 12px;">Month 2</td>
    </tr>
  </tbody>
</table>
<p><br></p>`,
  },
  {
    id: 'journal',
    name: 'Daily Reflection',
    icon: '📓',
    desc: 'Gratitude, goals & reflections',
    html: `<h1>Daily Reflection & Journal</h1>
<p><strong>Date:</strong> ${new Date().toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
<hr/>
<h2>✨ 3 Things I Am Grateful For</h2>
<ol>
  <li>...</li>
  <li>...</li>
  <li>...</li>
</ol>
<h2>🎯 Today's Top Priorities</h2>
<ul>
  <li>Priority 1</li>
  <li>Priority 2</li>
  <li>Priority 3</li>
</ul>
<h2>💭 Evening Thoughts & Learnings</h2>
<blockquote>"Every day is a fresh beginning."</blockquote>
<p>Write your thoughts and reflections here…</p>
<p><br></p>`,
  },
];

type SortOption = 'modified' | 'created' | 'nameAsc' | 'nameDesc' | 'size';
type ViewMode = 'grid' | 'list';

interface Props {
  showToast: (msg: string) => void;
  onOpenEditor?: (entry: TextDiaryEntry) => void;
}

export default function DocumentsScreen({ showToast }: Props) {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [folders, setFolders] = useState<DocumentFolder[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOption, setSortOption] = useState<SortOption>('modified');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');

  // Active Document being edited in DocumentVaultEditor
  const [editingDoc, setEditingDoc] = useState<DocumentItem | null>(null);

  // Upload state
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);

  // Dialog targets
  const [renameTarget, setRenameTarget] = useState<DocumentItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DocumentItem | null>(null);
  const [moveTarget, setMoveTarget] = useState<DocumentItem | null>(null);

  // New Folder Modal
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Template dropdown menu
  const [showTemplateDropdown, setShowTemplateDropdown] = useState(false);

  // Preview Modal states (for PDF and image inspection)
  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewText, setPreviewText] = useState<string>('');
  const [isTextLoading, setIsTextLoading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadDocs = useCallback(async () => {
    try {
      const items = await listDocuments();
      setDocs(items);
      const userFolders = getDocumentFolders();
      setFolders(userFolders);
    } catch (e) {
      console.warn('Could not load documents:', e);
    }
  }, []);

  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  // Clean up blob URLs
  useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Open Document in the native Google Docs / MS Word Style Editor
  const handleOpenEditor = async (docItem: DocumentItem) => {
    hapticTap();
    await recordDocumentOpened(docItem.id);
    setEditingDoc(docItem);
  };

  // Create a Document from a Template
  const handleCreateFromTemplate = async (templateId: string) => {
    hapticTap();
    setShowTemplateDropdown(false);
    const template = DOCUMENT_TEMPLATES.find((t) => t.id === templateId) || DOCUMENT_TEMPLATES[0];

    try {
      showToast(`Creating ${template.name}…`);
      const newDoc = await createBlankDocument(
        template.name,
        selectedFolder !== 'All' && selectedFolder !== 'Favorites' && selectedFolder !== 'Recent'
          ? selectedFolder
          : 'Personal',
        template.html
      );

      await loadDocs();
      setEditingDoc(newDoc);
    } catch (err: any) {
      showToast('Could not create document: ' + (err?.message || err));
    }
  };

  // Duplicate Document ("Make a copy")
  const handleDuplicate = async (docItem: DocumentItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    hapticTap();
    try {
      showToast(`Copying "${docItem.name}"…`);
      const copy = await duplicateDocument(docItem.id);
      await loadDocs();
      showToast(`Created "${copy.name}"`);
    } catch (err: any) {
      showToast('Could not copy document: ' + (err?.message || err));
    }
  };

  // Toggle Favorite
  const handleToggleFavorite = async (docItem: DocumentItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    hapticTap();
    try {
      const newState = await toggleFavoriteDocument(docItem.id);
      setDocs((prev) =>
        prev.map((d) => (d.id === docItem.id ? { ...d, isFavorite: newState } : d))
      );
      showToast(newState ? '⭐ Starred' : 'Unstarred');
    } catch {
      showToast('Could not toggle favorite');
    }
  };

  // Toggle Document Lock (protect against edits & deletion)
  const handleToggleLock = async (docItem: DocumentItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    hapticTap();
    try {
      const newState = await toggleLockDocument(docItem.id);
      setDocs((prev) =>
        prev.map((d) => (d.id === docItem.id ? { ...d, isLocked: newState } : d))
      );
      showToast(newState ? '🔒 Document Locked' : '🔓 Document Unlocked');
    } catch {
      showToast('Could not toggle document lock');
    }
  };

  // Upload file
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadPercent(10);
    hapticTap();

    try {
      const newDoc = await uploadDocument(
        file,
        selectedFolder !== 'All' && selectedFolder !== 'Favorites' && selectedFolder !== 'Recent'
          ? selectedFolder
          : 'Personal',
        (p) => setUploadPercent(p)
      );
      showToast(`Uploaded "${file.name}"`);
      await loadDocs();
      handleOpenPreview(newDoc);
    } catch (err: unknown) {
      showToast('Upload failed: ' + (err instanceof Error ? err.message : 'Error'));
    } finally {
      setIsUploading(false);
      setUploadPercent(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Move document to folder
  const handleMoveToFolder = async (folderName: string) => {
    if (!moveTarget) return;
    hapticTap();
    try {
      await moveDocumentToFolder(moveTarget.id, undefined, folderName);
      setMoveTarget(null);
      await loadDocs();
      showToast(`Moved to ${folderName}`);
    } catch {
      showToast('Could not move document');
    }
  };

  // Create new folder
  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    hapticTap();
    createDocumentFolder(newFolderName.trim());
    setNewFolderName('');
    setShowNewFolderModal(false);
    setFolders(getDocumentFolders());
    showToast('Folder created');
  };

  // Rename document
  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    hapticTap();
    try {
      await renameDocument(renameTarget.id, renameValue);
      showToast('Renamed document');
      setRenameTarget(null);
      await loadDocs();
    } catch {
      showToast('Could not rename document');
    }
  };

  // Confirm delete
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    hapticTap();
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      await moveDocumentToTrash(target);
      showToast(`Moved "${target.name}" to Recycle Bin`);
    } catch (err) {
      console.warn('Delete document notice:', err);
    } finally {
      await loadDocs();
    }
  };

  // Open Preview Modal (for PDF, Image, or read-only text)
  const handleOpenPreview = async (docItem: DocumentItem) => {
    hapticTap();
    setPreviewDoc(docItem);
    setPreviewText('');
    setPreviewBlob(null);

    try {
      const blob = await getDocumentBlob(docItem);
      setPreviewBlob(blob);
      try {
        const url = URL.createObjectURL(blob);
        setPreviewUrl(url);
      } catch {}

      const ext = docItem.name.split('.').pop()?.toLowerCase() || '';
      const isReadable =
        ext === 'txt' || ext === 'md' || ext === 'json' || ext === 'docx' || ext === 'doc' || ext === 'pdf';

      if (isReadable) {
        setIsTextLoading(true);
        try {
          const text = await getDocumentTextContent(docItem);
          setPreviewText(text);
        } catch {
          setPreviewText('(Unable to read plain text preview)');
        } finally {
          setIsTextLoading(false);
        }
      }
    } catch (e: any) {
      showToast('Could not load preview: ' + (e?.message || e));
    }
  };

  const handleClosePreview = () => {
    if (previewUrl && previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewDoc(null);
    setPreviewUrl(null);
    setPreviewBlob(null);
    setPreviewText('');
  };

  // Filter & Search Documents
  const filteredDocs = docs.filter((docItem) => {
    // Folder / Category Filter
    if (selectedFolder === 'Favorites') {
      if (!docItem.isFavorite) return false;
    } else if (selectedFolder === 'Recent') {
      // Show documents with lastOpenedAt or updated in last 7 days
      if (!docItem.lastOpenedAt && Date.now() - docItem.updatedAt > 7 * 24 * 60 * 60 * 1000) {
        return false;
      }
    } else if (selectedFolder !== 'All') {
      if (docItem.category !== selectedFolder && docItem.folderName !== selectedFolder) {
        return false;
      }
    }

    // Search Query (Title + Content)
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const titleMatch = docItem.name.toLowerCase().includes(q);
      const contentMatch = docItem.docHtml ? docItem.docHtml.toLowerCase().includes(q) : false;
      if (!titleMatch && !contentMatch) return false;
    }

    return true;
  });

  // Sort Documents
  filteredDocs.sort((a, b) => {
    if (sortOption === 'modified') {
      return (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt);
    }
    if (sortOption === 'created') {
      return b.createdAt - a.createdAt;
    }
    if (sortOption === 'nameAsc') {
      return a.name.localeCompare(b.name);
    }
    if (sortOption === 'nameDesc') {
      return b.name.localeCompare(a.name);
    }
    if (sortOption === 'size') {
      return b.fileSize - a.fileSize;
    }
    return 0;
  });

  // Recently Opened Documents (up to 4)
  const recentDocs = [...docs]
    .filter((d) => d.lastOpenedAt || d.updatedAt)
    .sort((a, b) => (b.lastOpenedAt || b.updatedAt) - (a.lastOpenedAt || a.updatedAt))
    .slice(0, 4);

  const getDocTypeInfo = (name: string, mime: string) => {
    const ext = name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'pdf' || mime?.includes('pdf')) return { icon: '📕', label: 'PDF Document' };
    if (
      ext === 'doc' ||
      ext === 'docx' ||
      ext === 'gdoc' ||
      ext === 'odt' ||
      mime?.includes('word') ||
      mime?.includes('officedocument') ||
      mime?.includes('google-apps')
    )
      return { icon: '📘', label: 'Word / Google Doc' };
    if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp' || mime?.includes('image'))
      return { icon: '🖼️', label: 'Image' };
    if (ext === 'txt' || ext === 'md' || mime?.includes('text')) return { icon: '📄', label: 'Text Note' };
    return { icon: '📁', label: 'Document' };
  };

  // If active document editor is open, render the Google Docs / MS Word Editor
  if (editingDoc) {
    return (
      <DocumentVaultEditor
        documentItem={editingDoc}
        onBack={() => {
          setEditingDoc(null);
          void loadDocs();
        }}
        showToast={showToast}
        onDocumentUpdated={(updated) => {
          setDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        }}
      />
    );
  }

  return (
    <div className="tab-content documents-screen">
      {/* ─── Document Vault Top Bar ─── */}
      <div className="doc-vault-top-shelf">
        <div className="doc-vault-hero-bar">
          <div className="doc-vault-title-group">
            <h2>
              <span>📁 Document Vault</span>
              <span className="doc-vault-badge-pro">Docs & Word System</span>
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--text-secondary, #64748b)' }}>
              Create, edit, organize, and export professional documents like Google Docs & Word.
            </p>
          </div>

          <div className="doc-vault-hero-actions">
            {/* Template / Create Menu */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="action-btn primary"
                onClick={() => setShowTemplateDropdown(!showTemplateDropdown)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}
              >
                <PlusIcon size={16} />
                <span>Create Document</span>
                <span style={{ fontSize: '10px' }}>▼</span>
              </button>

              {showTemplateDropdown && (
                <>
                  <div
                    className="doc-template-backdrop"
                    onClick={() => setShowTemplateDropdown(false)}
                    aria-label="Close template menu"
                  />
                  <div className="doc-template-dropdown-menu">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 8px' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted, #94a3b8)', textTransform: 'uppercase' }}>
                        Choose a Template
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowTemplateDropdown(false)}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '16px', color: '#94a3b8', padding: '2px 6px' }}
                      >
                        ✕
                      </button>
                    </div>
                    {DOCUMENT_TEMPLATES.map((tmpl) => (
                      <button
                        key={tmpl.id}
                        type="button"
                        className="doc-ribbon-btn"
                        onClick={() => {
                          setShowTemplateDropdown(false);
                          handleCreateFromTemplate(tmpl.id);
                        }}
                        style={{
                          width: '100%',
                          justifyContent: 'flex-start',
                          padding: '10px 12px',
                          gap: '12px',
                          height: 'auto',
                          textAlign: 'left',
                          borderRadius: '8px',
                        }}
                      >
                        <span style={{ fontSize: '20px' }}>{tmpl.icon}</span>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text, #1e293b)' }}>
                            {tmpl.name}
                          </div>
                          <div style={{ fontSize: '11.5px', color: 'var(--text-muted, #94a3b8)' }}>
                            {tmpl.desc}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Upload File Button */}
            <input
              type="file"
              ref={fileInputRef}
              style={{ display: 'none' }}
              accept=".pdf,.doc,.docx,.gdoc,.odt,.rtf,.txt,.md,.png,.jpg,.jpeg,.webp"
              onChange={handleFileUpload}
            />
            <button
              type="button"
              className="action-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
            >
              <UploadCloudIcon size={16} />
              <span>{isUploading ? `Uploading (${uploadPercent}%)…` : 'Upload File'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ─── Google Docs Style Recently Opened Shelf ─── */}
      {recentDocs.length > 0 && !searchQuery && (
        <section className="doc-recent-shelf" aria-label="Recently Opened Documents">
          <div className="doc-recent-shelf-header">
            <span className="doc-recent-shelf-title">
              <span>🕒</span>
              <span>Recently Opened</span>
            </span>
          </div>
          <div className="doc-recent-grid">
            {recentDocs.map((rd) => {
              const info = getDocTypeInfo(rd.name, rd.mimeType);
              return (
                <div
                  key={rd.id}
                  className="doc-recent-card"
                  onClick={() => handleOpenEditor(rd)}
                  role="button"
                  tabIndex={0}
                  title={`Open "${rd.name}"`}
                >
                  <span className="doc-recent-thumb">{info.icon}</span>
                  <div className="doc-recent-info">
                    <div className="doc-recent-name">{rd.name}</div>
                    <div className="doc-recent-time">
                      {new Date(rd.lastOpenedAt || rd.updatedAt).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ─── Folders, Search & View Controls Strip ─── */}
      <div className="doc-vault-nav-strip">
        {/* Category & Folder Pills */}
        <div className="doc-folder-chips" role="tablist">
          <button
            type="button"
            className={`doc-folder-chip ${selectedFolder === 'All' ? 'active' : ''}`}
            onClick={() => setSelectedFolder('All')}
          >
            All Docs
          </button>
          <button
            type="button"
            className={`doc-folder-chip ${selectedFolder === 'Favorites' ? 'active' : ''}`}
            onClick={() => setSelectedFolder('Favorites')}
          >
            ⭐ Favorites
          </button>
          <button
            type="button"
            className={`doc-folder-chip ${selectedFolder === 'Recent' ? 'active' : ''}`}
            onClick={() => setSelectedFolder('Recent')}
          >
            🕒 Recent
          </button>

          {/* Preset Categories */}
          {DOCUMENT_CATEGORIES.filter((c) => c !== 'All').map((cat) => (
            <button
              key={cat}
              type="button"
              className={`doc-folder-chip ${selectedFolder === cat ? 'active' : ''}`}
              onClick={() => setSelectedFolder(cat)}
            >
              {cat}
            </button>
          ))}

          {/* User Custom Folders */}
          {folders.map((fld) => (
            <button
              key={fld.id}
              type="button"
              className={`doc-folder-chip ${selectedFolder === fld.name ? 'active' : ''}`}
              onClick={() => setSelectedFolder(fld.name)}
            >
              <FolderIcon size={13} />
              <span>{fld.name}</span>
            </button>
          ))}

          <button
            type="button"
            className="doc-folder-chip"
            onClick={() => setShowNewFolderModal(true)}
            title="Create Custom Folder"
            style={{ borderStyle: 'dashed' }}
          >
            + New Folder
          </button>
        </div>

        {/* Sort and View Mode */}
        <div className="doc-sort-view-controls">
          <select
            className="doc-select-input"
            value={sortOption}
            onChange={(e) => setSortOption(e.target.value as SortOption)}
            aria-label="Sort documents"
          >
            <option value="modified">Sort: Last Modified</option>
            <option value="created">Sort: Date Created</option>
            <option value="nameAsc">Sort: Name (A-Z)</option>
            <option value="nameDesc">Sort: Name (Z-A)</option>
            <option value="size">Sort: File Size</option>
          </select>

          <button
            type="button"
            className={`doc-view-toggle-btn ${viewMode === 'grid' ? 'active' : ''}`}
            onClick={() => setViewMode('grid')}
            title="Grid View"
          >
            ⊞
          </button>
          <button
            type="button"
            className={`doc-view-toggle-btn ${viewMode === 'list' ? 'active' : ''}`}
            onClick={() => setViewMode('list')}
            title="List View"
          >
            ☰
          </button>
        </div>
      </div>

      {/* ─── Search Bar ─── */}
      <div className="search-bar doc-search-bar" style={{ marginBottom: '16px' }}>
        <span className="search-icon">🔍</span>
        <input
          type="text"
          className="search-input"
          placeholder="Search documents by title or content…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        {searchQuery && (
          <button type="button" className="search-clear" onClick={() => setSearchQuery('')}>
            ✕
          </button>
        )}
      </div>

      {/* ─── Document List / Grid View ─── */}
      {filteredDocs.length === 0 ? (
        <div className="empty-state">
          <div className="empty-emoji">📂</div>
          <div className="empty-title">
            {searchQuery ? 'No matching documents' : `No documents in "${selectedFolder}"`}
          </div>
          <div className="empty-desc">
            Create a blank document with our Google Docs editor, or upload Word & PDF documents.
          </div>
          <div style={{ display: 'flex', gap: '12px', marginTop: 18, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="action-btn primary"
              onClick={() => handleCreateFromTemplate('blank')}
            >
              <PlusIcon size={16} />
              <span>New Blank Document</span>
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadCloudIcon size={16} />
              <span>Upload Document</span>
            </button>
          </div>
        </div>
      ) : viewMode === 'list' ? (
        /* ─── LIST VIEW ─── */
        <div className="doc-list-view">
          {filteredDocs.map((docItem) => {
            const info = getDocTypeInfo(docItem.name, docItem.mimeType);
            return (
              <div
                key={docItem.id}
                className="doc-list-item"
                onClick={() => handleOpenEditor(docItem)}
              >
                <div className="doc-list-left">
                  <span className="doc-list-icon">{info.icon}</span>
                  <div className="doc-list-title-wrap">
                    <div className="doc-list-name">{docItem.name}</div>
                    <div className="doc-list-sub">
                      <span>{docItem.category || 'Personal'}</span>
                      <span>•</span>
                      <span>{formatFileSize(docItem.fileSize)}</span>
                      <span>•</span>
                      <span>
                        {new Date(docItem.updatedAt || docItem.createdAt).toLocaleDateString([], {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="doc-list-right" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="doc-star-btn"
                    onClick={(e) => handleToggleLock(docItem, e)}
                    style={{ fontSize: '14px', opacity: docItem.isLocked ? 1 : 0.6 }}
                    title={docItem.isLocked ? 'Document is Locked. Tap to Unlock' : 'Lock Document'}
                  >
                    {docItem.isLocked ? '🔒' : '🔓'}
                  </button>
                  <button
                    type="button"
                    className="doc-star-btn"
                    onClick={(e) => handleToggleFavorite(docItem, e)}
                    style={{ color: docItem.isFavorite ? '#f59e0b' : '#cbd5e1' }}
                    title={docItem.isFavorite ? 'Unfavorite' : 'Favorite'}
                  >
                    ★
                  </button>
                  <button
                    type="button"
                    className="doc-action-btn primary-action"
                    onClick={() => handleOpenEditor(docItem)}
                    title="Open in Document Editor"
                  >
                    <DocEditIcon size={14} />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    className="doc-action-btn icon-only"
                    onClick={(e) => handleDuplicate(docItem, e)}
                    title="Make a Copy"
                  >
                    <CopyDuplicateIcon size={14} />
                  </button>
                  <button
                    type="button"
                    className="doc-action-btn icon-only"
                    onClick={() => downloadDocument(docItem)}
                    title="Download File"
                  >
                    <DownloadTrayIcon size={14} />
                  </button>
                  <button
                    type="button"
                    className="doc-action-btn icon-only"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenameTarget(docItem);
                      setRenameValue(docItem.name);
                    }}
                    title="Rename"
                  >
                    <EditPenIcon size={14} />
                  </button>
                  <button
                    type="button"
                    className="doc-action-btn icon-only danger-action"
                    onClick={() => setDeleteTarget(docItem)}
                    title="Move to Recycle Bin"
                  >
                    <TrashDeleteIcon size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* ─── GRID VIEW ─── */
        <div className="documents-grid">
          {filteredDocs.map((docItem) => {
            const info = getDocTypeInfo(docItem.name, docItem.mimeType);

            return (
              <div
                key={docItem.id}
                className="document-card"
                onClick={() => handleOpenEditor(docItem)}
                role="button"
                tabIndex={0}
              >
                <div className="doc-card-top">
                  <span className="doc-icon-badge">{info.icon}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                      type="button"
                      className="doc-star-btn"
                      onClick={(e) => handleToggleLock(docItem, e)}
                      style={{ fontSize: '13px', opacity: docItem.isLocked ? 1 : 0.6 }}
                      title={docItem.isLocked ? 'Document is Locked. Tap to Unlock' : 'Lock Document'}
                    >
                      {docItem.isLocked ? '🔒' : '🔓'}
                    </button>
                    <button
                      type="button"
                      className="doc-star-btn"
                      onClick={(e) => handleToggleFavorite(docItem, e)}
                      style={{ color: docItem.isFavorite ? '#f59e0b' : '#cbd5e1' }}
                      title={docItem.isFavorite ? 'Unfavorite' : 'Favorite'}
                    >
                      ★
                    </button>
                    <span className="doc-category-badge">{docItem.category || 'Personal'}</span>
                  </div>
                </div>

                <div className="doc-info">
                  <h4 className="doc-name" title={docItem.name}>
                    {docItem.isLocked && <span style={{ marginRight: '5px' }}>🔒</span>}
                    {docItem.name}
                  </h4>
                  <div className="doc-meta-row">
                    <span className="doc-size">{formatFileSize(docItem.fileSize)}</span>
                    <span className="doc-meta-sep">•</span>
                    <span className="doc-date">
                      {new Date(docItem.updatedAt || docItem.createdAt).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                </div>

                <div className="doc-actions-row" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="doc-action-btn primary-action edit-doc-action"
                    onClick={() => handleOpenEditor(docItem)}
                    title="Open in Google Docs / Word Style Editor"
                  >
                    <DocEditIcon size={14} />
                    <span>Edit</span>
                  </button>

                  <button
                    type="button"
                    className="doc-action-btn view-action"
                    onClick={() => handleOpenPreview(docItem)}
                    title="Quick Preview"
                  >
                    <ViewEyeIcon size={14} />
                    <span>View</span>
                  </button>

                  <button
                    type="button"
                    className="doc-action-btn icon-only"
                    onClick={(e) => handleDuplicate(docItem, e)}
                    title="Make a copy"
                  >
                    <CopyDuplicateIcon size={14} />
                  </button>

                  <button
                    type="button"
                    className="doc-action-btn icon-only"
                    onClick={() => downloadDocument(docItem)}
                    title="Download"
                  >
                    <DownloadTrayIcon size={14} />
                  </button>

                  <button
                    type="button"
                    className="doc-action-btn icon-only"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenameTarget(docItem);
                      setRenameValue(docItem.name);
                    }}
                    title="Rename"
                  >
                    <EditPenIcon size={14} />
                  </button>

                  <button
                    type="button"
                    className="doc-action-btn icon-only danger-action"
                    onClick={() => setDeleteTarget(docItem)}
                    title="Move to Recycle Bin"
                  >
                    <TrashDeleteIcon size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ─── Preview Modal (for PDF, Image, etc.) ─── */}
      {previewDoc && (
        <div className="doc-preview-overlay" onClick={handleClosePreview}>
          <div className="doc-preview-modal" onClick={(e) => e.stopPropagation()}>
            <div className="doc-preview-header">
              <div className="doc-preview-top-row">
                <button type="button" className="doc-preview-back-btn" onClick={handleClosePreview}>
                  <span>← Back</span>
                </button>
                <div className="doc-preview-title-wrap">
                  <h3 className="doc-preview-title">{previewDoc.name}</h3>
                  <div className="doc-preview-sub">
                    <span>{formatFileSize(previewDoc.fileSize)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="doc-header-btn primary-doc-btn"
                  onClick={() => {
                    handleClosePreview();
                    handleOpenEditor(previewDoc);
                  }}
                  style={{ background: 'var(--primary)', color: '#ffffff', fontWeight: 700 }}
                >
                  <DocEditIcon size={15} />
                  <span>Open in Editor</span>
                </button>
                <button type="button" className="doc-close-btn" onClick={handleClosePreview}>
                  ✕
                </button>
              </div>
            </div>

            <div className="doc-preview-body">
              {(() => {
                const info = getDocTypeInfo(previewDoc.name, previewDoc.mimeType);

                if (info.label.includes('PDF') && previewBlob) {
                  return (
                    <PdfViewer
                      blob={previewBlob}
                      fileName={previewDoc.name}
                      onOpenEditor={() => {
                        handleClosePreview();
                        handleOpenEditor(previewDoc);
                      }}
                      onDownload={() => downloadDocument(previewDoc)}
                    />
                  );
                }

                if (info.label.includes('Image') && previewUrl) {
                  return (
                    <div className="doc-image-viewport">
                      <img src={previewUrl} alt={previewDoc.name} className="doc-image-preview" />
                    </div>
                  );
                }

                if (isTextLoading) {
                  return (
                    <div style={{ padding: '60px', textAlign: 'center' }}>
                      <div className="doc-spinner" />
                      <p style={{ marginTop: '12px' }}>Loading document…</p>
                    </div>
                  );
                }

                return (
                  <div style={{ padding: '24px', overflowY: 'auto', maxHeight: '70vh' }}>
                    <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', lineHeight: '1.6' }}>
                      {previewText || '(Empty document or binary file)'}
                    </pre>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ─── Rename Dialog ─── */}
      {renameTarget && (
        <div className="pin-overlay" onClick={() => setRenameTarget(null)}>
          <div className="pin-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="confirm-title">Rename Document</h3>
            <form onSubmit={handleSaveRename}>
              <div className="date-picker-field" style={{ margin: '16px 0' }}>
                <input
                  type="text"
                  required
                  className="date-picker-input text-input"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="pin-actions">
                <button type="button" className="action-btn" onClick={() => setRenameTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="action-btn primary">
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Create Custom Folder Modal ─── */}
      {showNewFolderModal && (
        <div className="pin-overlay" onClick={() => setShowNewFolderModal(false)}>
          <div className="pin-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="confirm-title">New Folder</h3>
            <form onSubmit={handleCreateFolder}>
              <div className="date-picker-field" style={{ margin: '16px 0' }}>
                <input
                  type="text"
                  required
                  placeholder="e.g. Legal, Research, Taxes…"
                  className="date-picker-input text-input"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="pin-actions">
                <button
                  type="button"
                  className="action-btn"
                  onClick={() => setShowNewFolderModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="action-btn primary">
                  Create Folder
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Move to Folder Modal ─── */}
      {moveTarget && (
        <div className="pin-overlay" onClick={() => setMoveTarget(null)}>
          <div className="pin-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="confirm-title">Move "{moveTarget.name}" to:</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', margin: '16px 0' }}>
              {DOCUMENT_CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className="action-btn"
                  onClick={() => handleMoveToFolder(cat)}
                  style={{ justifyContent: 'flex-start' }}
                >
                  📁 {cat}
                </button>
              ))}
              {folders.map((fld) => (
                <button
                  key={fld.id}
                  type="button"
                  className="action-btn"
                  onClick={() => handleMoveToFolder(fld.name)}
                  style={{ justifyContent: 'flex-start' }}
                >
                  📁 {fld.name}
                </button>
              ))}
            </div>
            <div className="pin-actions">
              <button type="button" className="action-btn" onClick={() => setMoveTarget(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Delete Confirmation Dialog (Yes / No with Lock Protection) ─── */}
      {deleteTarget && (
        <div className="pin-overlay" onClick={() => setDeleteTarget(null)} role="dialog" aria-modal="true">
          <div className="pin-modal confirm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="confirm-icon-badge" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span style={{ fontSize: '28px' }}>{deleteTarget.isLocked ? '🔒' : '🗑️'}</span>
            </div>
            <h3 className="confirm-title">
              {deleteTarget.isLocked ? 'Delete Locked Document?' : 'Delete Document?'}
            </h3>
            <p className="confirm-message">
              {deleteTarget.isLocked
                ? `"${deleteTarget.name}" is currently LOCKED to protect it from deletion. Are you sure you want to delete this locked document?`
                : `Are you sure you want to delete "${deleteTarget.name}"? It will be moved to the Recycle Bin and can be recovered within 30 days.`}
            </p>
            <div className="pin-actions confirm-actions" style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                className="pin-cancel action-btn"
                onClick={() => setDeleteTarget(null)}
                style={{ flex: 1, fontWeight: 600 }}
              >
                No, Keep
              </button>
              <button
                type="button"
                className="pin-submit action-btn danger"
                onClick={handleConfirmDelete}
                style={{ flex: 1, fontWeight: 700 }}
              >
                Yes, Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
