// ═══════════════════════════════════════════════════════════
//  Document Vault 2.0 — Google Docs & MS Word Style Editor
//  Features:
//   - Centered realistic page canvas with standard dimensions & margins
//   - Full formatting ribbon (fonts, sizes, colors, headings, alignments)
//   - Tables with editable rows & columns + contextual floating controls
//   - Image insertion (local upload & URL) with resizing
//   - Hyperlinks, Horizontal lines, Page breaks, Headers & Footers
//   - Find & Replace (Ctrl+F, Ctrl+H)
//   - Version history & snapshot restore
//   - Debounced autosave with persistence confirmation
//   - Multi-format export (PDF, DOCX, TXT, Print)
// ═══════════════════════════════════════════════════════════

import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { DocumentItem, DocumentVersion } from '../../services/documents';
import {
  saveNativeDocument,
  getNativeDocumentHtml,
  toggleFavoriteDocument,
  toggleLockDocument,
  getHtmlStats,
} from '../../services/documents';
import DocumentVaultFindReplace from './DocumentVaultFindReplace';
import DocumentVaultVersionHistory from './DocumentVaultVersionHistory';
import {
  exportDocumentAsPdf,
  exportDocumentAsDocx,
  exportDocumentAsTxt,
  printDocument,
} from './documentVaultExport';
import './documentVault.css';

interface Props {
  documentItem: DocumentItem;
  onBack: () => void;
  showToast: (msg: string) => void;
  onDocumentUpdated?: (updated: DocumentItem) => void;
}

type SaveState = 'saved' | 'saving' | 'unsaved' | 'error';

const FONT_FAMILIES = [
  { label: 'Arial', value: 'Arial' },
  { label: 'Times New Roman', value: 'Times New Roman' },
  { label: 'Georgia', value: 'Georgia' },
  { label: 'Courier New', value: 'Courier New' },
  { label: 'Verdana', value: 'Verdana' },
  { label: 'Trebuchet MS', value: 'Trebuchet MS' },
  { label: 'Garamond', value: 'Garamond' },
  { label: 'Roboto', value: 'Roboto' },
  { label: 'Impact', value: 'Impact' },
  { label: 'Monospace', value: 'monospace' },
];

const FONT_SIZES = ['8pt', '9pt', '10pt', '11pt', '12pt', '14pt', '16pt', '18pt', '20pt', '24pt', '30pt', '36pt', '48pt'];

const TEXT_COLORS = [
  '#fcf7ef', '#ffffff', '#000000', '#4b5563', '#1e3a8a', '#2563eb', '#0284c7',
  '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777',
];

const HIGHLIGHT_COLORS = [
  'transparent', '#fef08a', '#bbf7d0', '#bae6fd', '#fbcfe8',
  '#fed7aa', '#ddd6fe', '#e2e8f0',
];

export default function DocumentVaultEditor({
  documentItem,
  onBack,
  showToast,
  onDocumentUpdated,
}: Props) {
  const [doc, setDoc] = useState<DocumentItem>(documentItem);
  const [title, setTitle] = useState(documentItem.name.replace(/\.[^/.]+$/, ''));
  const [isFavorite, setIsFavorite] = useState(!!documentItem.isFavorite);
  const [isLocked, setIsLocked] = useState(!!documentItem.isLocked);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Formatting state
  const [selectedFont, setSelectedFont] = useState('Arial');
  const [selectedFontSize, setSelectedFontSize] = useState('11pt');
  const [selectedHeading, setSelectedHeading] = useState('p');
  const [showTextColorPicker, setShowTextColorPicker] = useState(false);
  const [showHighlightPicker, setShowHighlightPicker] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);

  // Stats
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);

  // Floating controls & modals
  const [isFindOpen, setIsFindOpen] = useState(false);
  const [isReplaceMode, setIsReplaceMode] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [showTableModal, setShowTableModal] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [activeTable, setActiveTable] = useState<HTMLTableElement | null>(null);

  // Header & Footer
  const [hasHeader, setHasHeader] = useState(false);
  const [hasFooter, setHasFooter] = useState(true);
  const [headerText, setHeaderText] = useState('');
  const [footerText, setFooterText] = useState('Confidential');

  const editorRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedHtmlRef = useRef<string>('');
  const savedRangeRef = useRef<Range | null>(null);

  // Selection Preservation Helpers
  const saveSelection = useCallback(() => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  }, []);

  const restoreSelection = useCallback(() => {
    if (!savedRangeRef.current) return false;
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
        savedRangeRef.current = sel.getRangeAt(0).cloneRange();
      }
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, []);

  // Initial Content Load & Caret Placement at Top-Left
  useEffect(() => {
    let isMounted = true;
    void (async () => {
      try {
        let html = await getNativeDocumentHtml(doc);
        if (!html || !html.trim() || html === '<p><br></p>') {
          html = '<p style="text-align:left; margin:0 0 10px 0;"><br></p>';
        }
        if (isMounted && editorRef.current) {
          editorRef.current.innerHTML = html;
          lastSavedHtmlRef.current = html;
          const stats = getHtmlStats(html);
          setWordCount(stats.words);
          setCharCount(stats.chars);

          // Position cursor at top-left
          setTimeout(() => {
            if (!editorRef.current) return;
            const sel = window.getSelection();
            if (sel) {
              const range = document.createRange();
              const firstChild = editorRef.current.firstChild || editorRef.current;
              range.setStart(firstChild, 0);
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
            }
          }, 50);
        }
      } catch (err) {
        console.warn('Could not load native document html:', err);
      }
    })();
    return () => {
      isMounted = false;
    };
  }, [doc.id]);

  // Mobile Keyboard & Caret Visibility Handling
  useEffect(() => {
    const handleViewportResize = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !editorRef.current?.contains(sel.anchorNode)) return;
      try {
        const range = sel.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        if (rect && rect.top > 0) {
          const desk = editorRef.current.closest('.doc-workspace-desk');
          if (desk) {
            const deskRect = desk.getBoundingClientRect();
            if (rect.bottom > deskRect.bottom - 40) {
              desk.scrollBy({ top: rect.bottom - deskRect.bottom + 60, behavior: 'smooth' });
            }
          }
        }
      } catch {}
    };

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', handleViewportResize);
      return () => window.visualViewport?.removeEventListener('resize', handleViewportResize);
    }
  }, []);

  // Quick Clipboard Helpers (Cut, Copy, Paste)
  const handleClipboard = async (action: 'copy' | 'cut' | 'paste') => {
    if ((action === 'cut' || action === 'paste') && isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    if (!editorRef.current) return;
    editorRef.current.focus();

    if (action === 'copy') {
      const sel = window.getSelection();
      const selectedText = sel ? sel.toString() : '';
      if (!selectedText) {
        showToast('Select text first to copy');
        return;
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(selectedText);
          showToast('📋 Copied selection');
          return;
        }
      } catch {}
      document.execCommand('copy');
      showToast('📋 Copied selection');
    } else if (action === 'cut') {
      const sel = window.getSelection();
      const selectedText = sel ? sel.toString() : '';
      if (!selectedText) {
        showToast('Select text first to cut');
        return;
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(selectedText);
        }
      } catch {}
      document.execCommand('cut');
      handleEditorInput();
      showToast('✂️ Cut selection');
    } else if (action === 'paste') {
      try {
        if (navigator.clipboard && navigator.clipboard.readText) {
          const text = await navigator.clipboard.readText();
          if (text) {
            document.execCommand('insertText', false, text);
            handleEditorInput();
            showToast('📋 Pasted at cursor');
            return;
          }
        }
      } catch {}
      document.execCommand('paste');
      handleEditorInput();
    }
  };

  // Safe Paste Event Handler (inserts cleanly at cursor without replacing entire document)
  const handleEditorPaste = () => {
    setTimeout(() => {
      handleEditorInput();
    }, 0);
  };

  // Execute rich text formatting command with selection restoration
  const execCmd = (command: string, value: string | undefined = undefined) => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    try {
      document.execCommand('styleWithCSS', false, 'true');
    } catch {}
    document.execCommand(command, false, value);
    saveSelection();
    handleEditorInput();
  };

  // Precise Font Family Styler (Supports Times New Roman, Arial, etc.)
  const applyFontFamily = (fontName: string) => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    setSelectedFont(fontName);
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();

    try {
      document.execCommand('styleWithCSS', false, 'true');
    } catch {}
    document.execCommand('fontName', false, fontName);

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorRef.current.contains(sel.anchorNode)) {
      try {
        const range = sel.getRangeAt(0);
        const span = document.createElement('span');
        span.style.fontFamily = `"${fontName}", serif`;
        span.appendChild(range.extractContents());
        range.insertNode(span);
        const newRange = document.createRange();
        newRange.selectNodeContents(span);
        sel.removeAllRanges();
        sel.addRange(newRange);
      } catch {}
    } else if (editorRef.current && (!editorRef.current.innerText.trim() || editorRef.current.innerHTML === '<p><br></p>')) {
      editorRef.current.style.fontFamily = `"${fontName}", serif`;
    }

    saveSelection();
    handleEditorInput();
  };

  // True Font Size Styler (Applies selected pt directly to span/range)
  const applyFontSize = (sizeStr: string) => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    setSelectedFontSize(sizeStr);
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorRef.current.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      try {
        const span = document.createElement('span');
        span.style.fontSize = sizeStr;
        span.appendChild(range.extractContents());
        range.insertNode(span);
        const newRange = document.createRange();
        newRange.selectNodeContents(span);
        sel.removeAllRanges();
        sel.addRange(newRange);
      } catch {
        document.execCommand('fontSize', false, '4');
      }
    } else if (editorRef.current && (!editorRef.current.innerText.trim() || editorRef.current.innerHTML === '<p><br></p>')) {
      editorRef.current.style.fontSize = sizeStr;
    } else {
      try {
        const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
        if (range) {
          const span = document.createElement('span');
          span.style.fontSize = sizeStr;
          span.innerHTML = '&#8203;';
          range.insertNode(span);
          range.setStartAfter(span.firstChild!);
          range.collapse(true);
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      } catch {}
    }

    saveSelection();
    handleEditorInput();
  };

  // Heading & Block Formatter
  const applyHeading = (headingTag: string) => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    setSelectedHeading(headingTag);
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();

    try {
      document.execCommand('formatBlock', false, `<${headingTag}>`);
    } catch {
      try {
        document.execCommand('formatBlock', false, headingTag);
      } catch {}
    }

    saveSelection();
    handleEditorInput();
  };

  // Text Color Applicator
  const applyTextColor = (color: string) => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    try {
      document.execCommand('styleWithCSS', false, 'true');
    } catch {}
    document.execCommand('foreColor', false, color);
    saveSelection();
    handleEditorInput();
    setShowTextColorPicker(false);
  };

  // Text Highlight Applicator
  const applyHighlightColor = (color: string) => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    try {
      document.execCommand('styleWithCSS', false, 'true');
    } catch {}
    if (!document.execCommand('hiliteColor', false, color)) {
      document.execCommand('backColor', false, color);
    }
    saveSelection();
    handleEditorInput();
    setShowHighlightPicker(false);
  };

  // Safe Document Saving Function
  const saveDocument = useCallback(
    async (forceSnapshot = false, milestoneNote?: string) => {
      if (!editorRef.current) return;
      const currentHtml = editorRef.current.innerHTML;

      // Avoid unnecessary writes if nothing changed and not forcing snapshot
      if (!forceSnapshot && currentHtml === lastSavedHtmlRef.current && saveState === 'saved') {
        return;
      }

      setSaveState('saving');
      try {
        const updated = await saveNativeDocument(doc.id, title, currentHtml, {
          forceSnapshot,
          note: milestoneNote,
        });

        lastSavedHtmlRef.current = currentHtml;
        setDoc(updated);
        setSaveState('saved');
        setHasUnsavedChanges(false);
        onDocumentUpdated?.(updated);
      } catch (err: any) {
        console.warn('Save document error:', err);
        setSaveState('error');
        showToast('Save failed: ' + (err?.message || err));
      }
    },
    [doc.id, title, saveState, onDocumentUpdated, showToast]
  );

  // Debounced Autosave Trigger
  const handleEditorInput = () => {
    if (!editorRef.current) return;
    const currentHtml = editorRef.current.innerHTML;

    // Update stats
    const stats = getHtmlStats(currentHtml);
    setWordCount(stats.words);
    setCharCount(stats.chars);

    setSaveState('unsaved');
    setHasUnsavedChanges(true);

    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
    }

    autosaveTimerRef.current = setTimeout(() => {
      void saveDocument();
    }, 750);
  };

  // Keyboard Shortcuts Handler
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrlOrMeta = e.ctrlKey || e.metaKey;

      if (isCtrlOrMeta && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveDocument(true, 'Manual Save');
        showToast('💾 Document Saved');
      } else if (isCtrlOrMeta && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setIsReplaceMode(false);
        setIsFindOpen(true);
      } else if (isCtrlOrMeta && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setIsReplaceMode(true);
        setIsFindOpen(true);
      } else if (isCtrlOrMeta && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        printDocument(title);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [saveDocument, title, showToast]);

  // Contextual Table Focus Listener
  useEffect(() => {
    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || !sel.anchorNode || !editorRef.current?.contains(sel.anchorNode)) {
        setActiveTable(null);
        return;
      }
      let node: Node | null = sel.anchorNode;
      while (node && node !== editorRef.current) {
        if (node.nodeName.toLowerCase() === 'table') {
          setActiveTable(node as HTMLTableElement);
          return;
        }
        node = node.parentNode;
      }
      setActiveTable(null);
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, []);

  // Table Manipulation Controls
  const handleInsertTable = () => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    let tableHtml = '<table style="width:100%; border-collapse:collapse; margin:16px 0;"><thead><tr>';
    for (let c = 0; c < tableCols; c++) {
      tableHtml += `<th style="border:1px solid #cbd5e1; padding:8px 12px; background:rgba(128,128,128,0.15);">Header ${c + 1}</th>`;
    }
    tableHtml += '</tr></thead><tbody>';
    for (let r = 0; r < tableRows - 1; r++) {
      tableHtml += '<tr>';
      for (let c = 0; c < tableCols; c++) {
        tableHtml += '<td style="border:1px solid #cbd5e1; padding:8px 12px;">Cell</td>';
      }
      tableHtml += '</tr>';
    }
    tableHtml += '</tbody></table><p><br></p>';

    document.execCommand('insertHTML', false, tableHtml);
    setShowTableModal(false);
    saveSelection();
    handleEditorInput();
  };

  const handleAddTableRow = () => {
    if (!activeTable) return;
    const cols = activeTable.rows[0]?.cells.length || 1;
    const row = activeTable.insertRow();
    for (let i = 0; i < cols; i++) {
      const cell = row.insertCell();
      cell.style.border = '1px solid #cbd5e1';
      cell.style.padding = '8px 12px';
      cell.textContent = 'Cell';
    }
    handleEditorInput();
  };

  const handleAddTableCol = () => {
    if (!activeTable) return;
    for (let i = 0; i < activeTable.rows.length; i++) {
      const row = activeTable.rows[i];
      const cell = i === 0 && row.parentElement?.tagName.toLowerCase() === 'thead'
        ? document.createElement('th')
        : row.insertCell();
      cell.style.border = '1px solid #cbd5e1';
      cell.style.padding = '8px 12px';
      cell.textContent = i === 0 ? 'Header' : 'Cell';
      if (cell.tagName.toLowerCase() === 'th') {
        cell.style.background = '#f1f5f9';
        row.appendChild(cell);
      }
    }
    handleEditorInput();
  };

  const handleDeleteTableRow = () => {
    if (!activeTable || activeTable.rows.length <= 1) return;
    activeTable.deleteRow(activeTable.rows.length - 1);
    handleEditorInput();
  };

  const handleDeleteTableCol = () => {
    if (!activeTable) return;
    for (let i = 0; i < activeTable.rows.length; i++) {
      const row = activeTable.rows[i];
      if (row.cells.length > 1) {
        row.deleteCell(row.cells.length - 1);
      }
    }
    handleEditorInput();
  };

  const handleDeleteTable = () => {
    if (!activeTable) return;
    activeTable.remove();
    setActiveTable(null);
    handleEditorInput();
  };

  // Image Upload Insertion
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      if (!editorRef.current) return;
      editorRef.current.focus();
      restoreSelection();
      const imgHtml = `<p><img src="${dataUrl}" style="max-width:100%; height:auto; border-radius:4px; margin:12px 0;" alt="Inserted Document Image" /></p><p><br></p>`;
      document.execCommand('insertHTML', false, imgHtml);
      saveSelection();
      handleEditorInput();
    };
    reader.readAsDataURL(file);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  // Insert Hyperlink Dialog
  const handleInsertLink = () => {
    if (isLocked) {
      showToast('🔒 Document is locked. Unlock to make edits.');
      return;
    }
    const url = prompt('Enter URL for link (e.g. https://example.com):');
    if (!url) return;
    const cleanUrl = url.startsWith('http') ? url : `https://${url}`;
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    document.execCommand('createLink', false, cleanUrl);
    saveSelection();
    handleEditorInput();
  };

  // Toggle Favorite
  const handleToggleFavorite = async () => {
    try {
      const newState = await toggleFavoriteDocument(doc.id);
      setIsFavorite(newState);
      showToast(newState ? '⭐ Added to Favorites' : 'Removed from Favorites');
    } catch {
      showToast('Could not update favorite');
    }
  };

  // Toggle Document Lock (protect against edits & deletion)
  const handleToggleLock = async () => {
    try {
      const newState = await toggleLockDocument(doc.id);
      setIsLocked(newState);
      setDoc((prev) => ({ ...prev, isLocked: newState }));
      onDocumentUpdated?.({ ...doc, isLocked: newState });
      showToast(newState ? '🔒 Document Locked (Protected)' : '🔓 Document Unlocked for editing');
    } catch {
      showToast('Could not update lock');
    }
  };

  // Handle Back with Unsaved Check
  const handleSafeBack = () => {
    if (hasUnsavedChanges) {
      if (confirm('You have unsaved changes. Save before returning?')) {
        void saveDocument(true).then(() => onBack());
        return;
      }
    }
    onBack();
  };

  return (
    <div className="document-vault-editor" role="main">
      {/* ─── Top App Bar ─── */}
      <header className="doc-editor-topbar">
        <div className="doc-topbar-left">
          <button
            type="button"
            className="doc-back-btn"
            onClick={handleSafeBack}
            title="Return to Document Vault"
          >
            <span>←</span>
            <span>Vault</span>
          </button>

          <span className="doc-editor-icon-badge" style={{ fontSize: '20px' }}>📘</span>

          <div className="doc-title-editor-wrap">
            <input
              type="text"
              className="doc-title-input"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setSaveState('unsaved');
                setHasUnsavedChanges(true);
              }}
              onBlur={() => void saveDocument()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  (e.target as HTMLInputElement).blur();
                }
              }}
              title="Click to rename document"
              placeholder="Untitled Document"
            />
            <button
              type="button"
              className="doc-star-btn"
              onClick={handleToggleLock}
              style={{ fontSize: '15px' }}
              title={isLocked ? 'Document is locked (Protected). Tap to unlock.' : 'Lock document to protect against edits & deletion'}
            >
              {isLocked ? '🔒' : '🔓'}
            </button>
            <button
              type="button"
              className={`doc-star-btn ${isFavorite ? 'starred' : ''}`}
              onClick={handleToggleFavorite}
              title={isFavorite ? 'Remove from favorites' : 'Mark as favorite'}
            >
              ★
            </button>
          </div>

          {/* Real-time Save Status Pill */}
          <div className={`doc-save-status-pill ${saveState}`} title={saveState}>
            <span className="doc-save-text-full">
              {saveState === 'saved'
                ? '🟢 Saved to Vault'
                : saveState === 'saving'
                ? '🟡 Saving changes…'
                : saveState === 'error'
                ? '🔴 Offline Draft'
                : '🟠 Unsaved edits'}
            </span>
            <span className="doc-save-text-short">
              {saveState === 'saved'
                ? '🟢 Saved'
                : saveState === 'saving'
                ? '🟡 Saving'
                : saveState === 'error'
                ? '🔴 Offline'
                : '🟠 Draft'}
            </span>
            <span className="doc-save-dot-mobile">
              {saveState === 'saved' ? '🟢' : saveState === 'saving' ? '🟡' : saveState === 'error' ? '🔴' : '🟠'}
            </span>
          </div>
        </div>

        <div className="doc-topbar-right">
          {/* Version History Button */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onClick={() => setIsHistoryOpen(true)}
            title="Document Version History & Snapshots"
            style={{ gap: '4px', padding: '0 8px', height: '32px' }}
          >
            <span>🕒</span>
            <span className="doc-btn-label">History</span>
          </button>

          {/* Export Dropdown */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="doc-ribbon-btn active"
              onClick={() => setShowExportMenu(!showExportMenu)}
              title="Export Document"
              style={{ gap: '4px', padding: '0 8px', height: '32px', fontWeight: 600 }}
            >
              <span>📄</span>
              <span className="doc-btn-label">Export</span>
              <span style={{ fontSize: '10px' }}>▼</span>
            </button>

            {showExportMenu && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 4px)',
                  right: 0,
                  background: 'var(--surface, #ffffff)',
                  border: '1px solid var(--border, #cbd5e1)',
                  borderRadius: '8px',
                  boxShadow: '0 10px 25px rgba(0,0,0,0.15)',
                  minWidth: '200px',
                  zIndex: 10000,
                  padding: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                }}
              >
                <button
                  type="button"
                  className="doc-ribbon-btn"
                  style={{ width: '100%', justifyContent: 'flex-start', padding: '8px 10px', gap: '8px' }}
                  onClick={async () => {
                    setShowExportMenu(false);
                    showToast('Generating PDF…');
                    await exportDocumentAsPdf(title, editorRef.current, headerText, footerText);
                  }}
                >
                  <span>📕</span>
                  <span>PDF Document (.pdf)</span>
                </button>
                <button
                  type="button"
                  className="doc-ribbon-btn"
                  style={{ width: '100%', justifyContent: 'flex-start', padding: '8px 10px', gap: '8px' }}
                  onClick={async () => {
                    setShowExportMenu(false);
                    showToast('Generating Word Document…');
                    await exportDocumentAsDocx(title, editorRef.current);
                  }}
                >
                  <span>📘</span>
                  <span>Word Document (.docx)</span>
                </button>
                <button
                  type="button"
                  className="doc-ribbon-btn"
                  style={{ width: '100%', justifyContent: 'flex-start', padding: '8px 10px', gap: '8px' }}
                  onClick={async () => {
                    setShowExportMenu(false);
                    await exportDocumentAsTxt(title, editorRef.current);
                  }}
                >
                  <span>📄</span>
                  <span>Plain Text (.txt)</span>
                </button>
              </div>
            )}
          </div>

          {/* Print Button */}
          <button
            type="button"
            className="doc-ribbon-btn doc-print-btn"
            onClick={() => printDocument(title)}
            title="Print document (Ctrl+P)"
            style={{ width: '32px', height: '32px' }}
          >
            🖨️
          </button>

          {/* Manual Save Button */}
          <button
            type="button"
            className="doc-ribbon-btn active"
            onClick={() => {
              void saveDocument(true, 'Manual Save');
              showToast('💾 Saved to Vault');
            }}
            title="Save changes (Ctrl+S)"
            style={{ gap: '4px', padding: '0 8px', height: '32px', fontWeight: 700 }}
          >
            <span>💾</span>
            <span className="doc-btn-label">Save</span>
          </button>
        </div>
      </header>

      {/* ─── Google Docs & MS Word Style Formatting Ribbon ─── */}
      <section className="doc-ribbon-container" aria-label="Formatting Ribbon">
        {/* Row 1: Font, Size, Style, Text Formatting */}
        <div className="doc-ribbon-row">
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('undo')}
            title="Undo (Ctrl+Z)"
          >
            ↺
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('redo')}
            title="Redo (Ctrl+Y)"
          >
            ↻
          </button>

          <div className="doc-ribbon-sep" />

          {/* Native Clipboard Group */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleClipboard('cut')}
            title="Cut Selected Text (Ctrl+X)"
          >
            ✂️
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleClipboard('copy')}
            title="Copy Selected Text (Ctrl+C)"
          >
            📋
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleClipboard('paste')}
            title="Paste at Cursor (Ctrl+V)"
          >
            📥
          </button>

          <div className="doc-ribbon-sep" />

          {/* Font Family Selector */}
          <select
            className="doc-ribbon-select"
            value={selectedFont}
            onChange={(e) => {
              applyFontFamily(e.target.value);
            }}
            title="Font Family"
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>

          {/* Font Size Selector */}
          <select
            className="doc-ribbon-select"
            value={selectedFontSize}
            onChange={(e) => {
              applyFontSize(e.target.value);
            }}
            title="Font Size"
            style={{ width: '70px' }}
          >
            {FONT_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {/* Headings Selector */}
          <select
            className="doc-ribbon-select"
            value={selectedHeading}
            onChange={(e) => {
              applyHeading(e.target.value);
            }}
            title="Paragraph Style"
          >
            <option value="p">Normal Text</option>
            <option value="h1">Title (H1)</option>
            <option value="h2">Subtitle (H2)</option>
            <option value="h3">Heading (H3)</option>
            <option value="h4">Subheading (H4)</option>
            <option value="blockquote">Quote</option>
          </select>

          <div className="doc-ribbon-sep" />

          {/* Bold, Italic, Underline, Strikethrough */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('bold')}
            title="Bold (Ctrl+B)"
            style={{ fontWeight: 800 }}
          >
            B
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('italic')}
            title="Italic (Ctrl+I)"
            style={{ fontStyle: 'italic' }}
          >
            I
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('underline')}
            title="Underline (Ctrl+U)"
            style={{ textDecoration: 'underline' }}
          >
            U
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('strikeThrough')}
            title="Strikethrough"
            style={{ textDecoration: 'line-through' }}
          >
            S
          </button>

          {/* Text Color Picker */}
          <div className="doc-color-swatch-wrap">
            <button
              type="button"
              className="doc-ribbon-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowTextColorPicker(!showTextColorPicker)}
              title="Text Color"
              style={{ fontWeight: 700, borderBottom: '3px solid #2563eb' }}
            >
              A
            </button>
            {showTextColorPicker && (
              <div className="doc-color-palette-popover">
                {TEXT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="doc-color-circle"
                    style={{ backgroundColor: c, border: c === '#ffffff' || c === '#fcf7ef' ? '1px solid #94a3b8' : undefined }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyTextColor(c)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Highlight Color Picker */}
          <div className="doc-color-swatch-wrap">
            <button
              type="button"
              className="doc-ribbon-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowHighlightPicker(!showHighlightPicker)}
              title="Highlight Color"
              style={{ background: '#fef08a', color: '#1f2937' }}
            >
              ✎
            </button>
            {showHighlightPicker && (
              <div className="doc-color-palette-popover">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="doc-color-circle"
                    style={{ backgroundColor: c, border: c === 'transparent' ? '1px dashed #94a3b8' : undefined }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyHighlightColor(c)}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="doc-ribbon-sep" />

          {/* Text Alignment */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('justifyLeft')}
            title="Align Left"
          >
            ≡
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('justifyCenter')}
            title="Align Center"
          >
            ⩶
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('justifyRight')}
            title="Align Right"
          >
            ≣
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('justifyFull')}
            title="Justify"
          >
            ▤
          </button>
        </div>

        {/* Row 2: Lists, Indent, Tables, Images, Links, Breaks, Header/Footer, Find */}
        <div className="doc-ribbon-row">
          {/* Lists */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('insertUnorderedList')}
            title="Bulleted List"
          >
            •≡
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('insertOrderedList')}
            title="Numbered List"
          >
            1.≡
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('outdent')}
            title="Decrease Indent"
          >
            ⇤
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('indent')}
            title="Increase Indent"
          >
            ⇥
          </button>

          <div className="doc-ribbon-sep" />

          {/* Insert Table */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setShowTableModal(true)}
            title="Insert Table"
            style={{ gap: '4px' }}
          >
            <span>▦</span>
            <span>Table</span>
          </button>

          {/* Insert Image */}
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleImageUpload}
          />
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => imageInputRef.current?.click()}
            title="Insert Image from device"
            style={{ gap: '4px' }}
          >
            <span>🖼️</span>
            <span>Image</span>
          </button>

          {/* Insert Link */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleInsertLink}
            title="Insert Link"
          >
            🔗
          </button>

          {/* Horizontal Rule */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('insertHorizontalRule')}
            title="Horizontal Line"
          >
            ―
          </button>

          {/* Page Break */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const breakHtml = '<div class="doc-page-break" style="page-break-after:always; border-top:2px dashed #cbd5e1; margin:28px 0; text-align:center; color:#94a3b8; font-size:11px; user-select:none;">--- Page Break ---</div><p><br></p>';
              document.execCommand('insertHTML', false, breakHtml);
              handleEditorInput();
            }}
            title="Insert Page Break"
          >
            ⎘ Break
          </button>

          {/* Date & Time */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const dateStr = new Date().toLocaleDateString([], {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              });
              document.execCommand('insertText', false, ` ${dateStr} `);
              handleEditorInput();
            }}
            title="Insert Date Stamp"
          >
            📅 Date
          </button>

          <div className="doc-ribbon-sep" />

          {/* Header & Footer Toggles */}
          <button
            type="button"
            className={`doc-ribbon-btn ${hasHeader ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setHasHeader(!hasHeader)}
            title="Toggle Document Header"
          >
            Header
          </button>
          <button
            type="button"
            className={`doc-ribbon-btn ${hasFooter ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setHasFooter(!hasFooter)}
            title="Toggle Document Footer"
          >
            Footer
          </button>

          <div className="doc-ribbon-sep" />

          {/* Clear Formatting */}
          <button
            type="button"
            className="doc-ribbon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd('removeFormat')}
            title="Clear Formatting"
          >
            ⌫ Clear
          </button>

          {/* Find & Replace Trigger */}
          <button
            type="button"
            className={`doc-ribbon-btn ${isFindOpen ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setIsReplaceMode(false);
              setIsFindOpen(!isFindOpen);
            }}
            title="Find and Replace (Ctrl+F)"
            style={{ gap: '4px', marginLeft: 'auto' }}
          >
            <span>🔍</span>
            <span>Find & Replace</span>
          </button>
        </div>
      </section>

      {/* ─── Main Editing Workspace Canvas ─── */}
      <main className="doc-workspace-desk">
        <div style={{ position: 'relative', width: '100%', maxWidth: '816px' }}>
          {/* Floating Contextual Table Toolbar */}
          {activeTable && (
            <div className="doc-table-floating-bar" role="toolbar" aria-label="Table controls">
              <span>▦ Table:</span>
              <button type="button" className="doc-table-btn" onClick={handleAddTableRow}>
                + Row
              </button>
              <button type="button" className="doc-table-btn" onClick={handleAddTableCol}>
                + Col
              </button>
              <button type="button" className="doc-table-btn" onClick={handleDeleteTableRow}>
                - Row
              </button>
              <button type="button" className="doc-table-btn" onClick={handleDeleteTableCol}>
                - Col
              </button>
              <button type="button" className="doc-table-btn danger" onClick={handleDeleteTable}>
                Delete Table
              </button>
            </div>
          )}

          {/* Realistic Centered Page Canvas */}
          <div
            className="doc-page-canvas"
            onClick={(e) => {
              if (e.target === e.currentTarget && editorRef.current) {
                editorRef.current.focus();
                const sel = window.getSelection();
                if (sel) {
                  const range = document.createRange();
                  range.selectNodeContents(editorRef.current);
                  range.collapse(false);
                  sel.removeAllRanges();
                  sel.addRange(range);
                }
              }
            }}
          >
            {/* Optional Header Area */}
            {hasHeader && (
              <div className="doc-canvas-header" contentEditable={false}>
                <input
                  type="text"
                  placeholder="Document Header Text…"
                  value={headerText}
                  onChange={(e) => setHeaderText(e.target.value)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    fontSize: '11px',
                    color: '#94a3b8',
                    outline: 'none',
                    width: '70%',
                  }}
                />
                <span>Voice Diary Document Vault</span>
              </div>
            )}

            {/* Optional Protected Document Banner */}
            {isLocked && (
              <div
                className="doc-locked-banner"
                contentEditable={false}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  marginBottom: '16px',
                  borderRadius: '6px',
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  fontSize: '12px',
                  color: 'var(--text)',
                  userSelect: 'none',
                }}
              >
                <span>🔒 <strong>Protected Document</strong> — Locked against edits and accidental deletion.</span>
                <button
                  type="button"
                  onClick={handleToggleLock}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--doc-accent)',
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: '2px 8px',
                  }}
                >
                  Unlock
                </button>
              </div>
            )}

            {/* Main Rich Text Content Area */}
            <div
              ref={editorRef}
              contentEditable={!isLocked}
              suppressContentEditableWarning
              onInput={isLocked ? undefined : handleEditorInput}
              onPaste={isLocked ? (e) => e.preventDefault() : handleEditorPaste}
              onKeyUp={saveSelection}
              onMouseUp={saveSelection}
              onTouchEnd={saveSelection}
              style={{
                minHeight: '750px',
                outline: 'none',
                textAlign: 'left',
                direction: 'ltr',
                color: 'var(--doc-page-text, #fcf7ef)',
                caretColor: 'var(--doc-accent, #f59e0b)',
                opacity: isLocked ? 0.95 : 1,
                cursor: isLocked ? 'default' : 'text',
              }}
              aria-label="Document Content"
              aria-readonly={isLocked}
            />

            {/* Optional Footer Area with Page Numbers */}
            {hasFooter && (
              <div className="doc-canvas-footer" contentEditable={false}>
                <input
                  type="text"
                  placeholder="Footer Note…"
                  value={footerText}
                  onChange={(e) => setFooterText(e.target.value)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    fontSize: '11px',
                    color: '#94a3b8',
                    outline: 'none',
                    width: '60%',
                  }}
                />
                <span>Page 1</span>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* ─── Bottom Status Bar ─── */}
      <footer className="doc-editor-statusbar">
        <div className="doc-statusbar-left">
          <span>
            <strong>{wordCount}</strong> words
          </span>
          <span>•</span>
          <span>
            <strong>{charCount}</strong> chars
          </span>
          <span className="doc-statusbar-readtime">•</span>
          <span className="doc-statusbar-readtime">
            ~{Math.max(1, Math.ceil(wordCount / 200))} min read
          </span>
        </div>

        <div className="doc-statusbar-right">
          <span>Page 1 of 1</span>
          <span>•</span>
          <span>100% standard layout</span>
        </div>
      </footer>

      {/* ─── Find & Replace Floating Bar ─── */}
      <DocumentVaultFindReplace
        isOpen={isFindOpen}
        isReplaceMode={isReplaceMode}
        editorRef={editorRef}
        onClose={() => setIsFindOpen(false)}
        onContentChanged={handleEditorInput}
      />

      {/* ─── Version History Drawer ─── */}
      <DocumentVaultVersionHistory
        isOpen={isHistoryOpen}
        doc={doc}
        currentHtml={editorRef.current?.innerHTML || ''}
        onClose={() => setIsHistoryOpen(false)}
        onCreateMilestone={async (name) => {
          await saveDocument(true, name);
          showToast(`Snapshot "${name}" saved!`);
        }}
        onRestoreVersion={async (version: DocumentVersion) => {
          if (editorRef.current) {
            editorRef.current.innerHTML = version.contentHtml;
            handleEditorInput();
            await saveDocument(true, `Restored from ${new Date(version.timestamp).toLocaleTimeString()}`);
            showToast('Document restored successfully');
          }
        }}
      />

      {/* ─── Table Insertion Modal ─── */}
      {showTableModal && (
        <div className="pin-overlay" onClick={() => setShowTableModal(false)}>
          <div className="pin-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '360px' }}>
            <h3 className="confirm-title">Insert Table</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', margin: '16px 0' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: 4 }}>
                  Rows
                </label>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={tableRows}
                  onChange={(e) => setTableRows(Math.max(1, parseInt(e.target.value) || 1))}
                  className="date-picker-input text-input"
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: 4 }}>
                  Columns
                </label>
                <input
                  type="number"
                  min="1"
                  max="10"
                  value={tableCols}
                  onChange={(e) => setTableCols(Math.max(1, parseInt(e.target.value) || 1))}
                  className="date-picker-input text-input"
                />
              </div>
            </div>
            <div className="pin-actions">
              <button type="button" className="action-btn" onClick={() => setShowTableModal(false)}>
                Cancel
              </button>
              <button type="button" className="action-btn primary" onClick={handleInsertTable}>
                Insert Table
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
