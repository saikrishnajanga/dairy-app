// ═══════════════════════════════════════════════════════════
//  VoiceDiary Pro — Full-Screen Note Editor (Google Keep Style)
//  Full-screen distraction-free editor matching Google Keep:
//   - Top bar: [←] Back | [📌] Pin | [🔔] Reminder | [📥] Archive
//   - Title: "Outfitss" (clean, large, borderless)
//   - Content: Seamless writing canvas with interactive checklists
//   - Bottom bar: [+] Add | [🎨] Color | [A] Formatting | [⋮] Menu
//   - Works seamlessly for both Normal Notes and Locked Diaries!
// ═══════════════════════════════════════════════════════════

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  type TextDiaryEntry,
  updateTextEntry,
  deleteTextEntry,
  formatMMDDYYYY,
  resetTextDiaryCache,
  createTextEntry,
} from '../services/textDiary';
import { dbSaveDraft, dbGetDraft, dbDeleteDraft } from '../services/db';
import { exportTextEntryDocx, saveOrShareFile } from '../services/docExport';
import ConfirmDialog from './ConfirmDialog';
import { hapticTap } from '../services/utils';
import { moveNoteToTrash } from '../services/trash';
import './FullScreenEditor.css';

interface Props {
  entry: TextDiaryEntry;
  onBack: () => void;
  onDelete: (id: string) => void;
  showToast: (msg: string) => void;
  isLockedScreen?: boolean;
}

// Google Keep Note Colors (Dark-mode optimized to match the uploaded screenshot)
const KEEP_COLORS = [
  { id: 'default', name: 'Default Dark', bg: '#131418', text: '#e8eaed' },
  { id: 'coral', name: 'Coral', bg: '#5c2b29', text: '#fce8e6' },
  { id: 'peach', name: 'Peach', bg: '#614a19', text: '#feefe3' },
  { id: 'sand', name: 'Sand', bg: '#635d19', text: '#fef7e0' },
  { id: 'mint', name: 'Mint', bg: '#345920', text: '#e6f4ea' },
  { id: 'sage', name: 'Sage Teal', bg: '#16504b', text: '#e0f2f1' },
  { id: 'fog', name: 'Sky Blue', bg: '#2d555e', text: '#e8f0fe' },
  { id: 'storm', name: 'Deep Blue', bg: '#1e3a5f', text: '#e8f0fe' },
  { id: 'lavender', name: 'Lavender', bg: '#42275e', text: '#f3e8fd' },
  { id: 'blossom', name: 'Blossom Pink', bg: '#5b2245', text: '#fce8e6' },
  { id: 'clay', name: 'Clay Brown', bg: '#442f19', text: '#f1f3f4' },
  { id: 'charcoal', name: 'Charcoal', bg: '#202124', text: '#e8eaed' },
];

export default function FullScreenEditor({
  entry,
  onBack,
  onDelete,
  showToast,
  isLockedScreen = false,
}: Props) {
  const [title, setTitle] = useState(entry.title || '');
  const [entryDate, setEntryDate] = useState(entry.entryDate || formatMMDDYYYY(entry.timestamp));
  const [isPinned, setIsPinned] = useState(!!entry.pinned);
  const [isArchived, setIsArchived] = useState(!!entry.archived);
  const [isLocked, setIsLocked] = useState(!!entry.locked || isLockedScreen);
  const [hasReminder, setHasReminder] = useState(!!entry.reminderDate);
  const [reminderText, setReminderText] = useState(entry.reminderDate || '');
  const [noteColor, setNoteColor] = useState(entry.color || '#131418');

  // Editor states
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'offline' | 'error'>('saved');
  const [lastEditedLabel, setLastEditedLabel] = useState(entry.time ? `Edited ${entry.time}` : 'Edited just now');
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);

  // Modals & Bottom Sheets
  const [showAddSheet, setShowAddSheet] = useState(false);
  const [showColorSheet, setShowColorSheet] = useState(false);
  const [showFormattingRibbon, setShowFormattingRibbon] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [showDetailsModal, setShowDetailsModal] = useState(false);

  // Voice dictation
  const [isVoiceRecording, setIsVoiceRecording] = useState(false);
  const [voiceLang, setVoiceLang] = useState<'te-IN' | 'en-IN'>('te-IN');

  const editorRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognitionRef = useRef<any>(null);

  // Find active color option
  const activeColor = KEEP_COLORS.find((c) => c.bg === noteColor) || KEEP_COLORS[0];

  // Update live word & character stats
  const updateStats = useCallback(() => {
    if (!editorRef.current) return;
    const text = editorRef.current.innerText || '';
    const words = text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0;
    setWordCount(words);
    setCharCount(text.length);
  }, []);

  // Initial Content Load with Draft Restoration
  useEffect(() => {
    let active = true;
    const init = async () => {
      const draft = await dbGetDraft(entry.id);
      if (!active) return;

      if (editorRef.current) {
        if (draft && draft.content && draft.updatedAt > (entry.updatedAt || entry.lastEdited)) {
          editorRef.current.innerHTML = draft.content;
          if (draft.title) setTitle(draft.title);
          showToast('Draft restored from local autosave');
        } else {
          editorRef.current.innerHTML = entry.content || '';
        }
        updateStats();
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [entry.id, entry.content, entry.title, entry.updatedAt, entry.lastEdited, showToast, updateStats]);

  // Debounced Autosave Engine
  const triggerSave = useCallback(() => {
    if (!editorRef.current) return;
    const currentHtml = editorRef.current.innerHTML;

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    setSaveStatus('saving');
    saveTimeoutRef.current = setTimeout(async () => {
      try {
        updateTextEntry(entry.id, {
          title: title.trim() || 'Untitled Note',
          content: currentHtml,
          entryDate,
          pinned: isPinned,
          color: noteColor,
          archived: isArchived,
          locked: isLocked,
          reminderDate: reminderText,
        });

        await dbSaveDraft({
          id: entry.id,
          title: title.trim() || 'Untitled Note',
          content: currentHtml,
          entryDate,
          updatedAt: Date.now(),
        });

        setSaveStatus('saved');
        const now = new Date();
        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setLastEditedLabel(`Edited ${timeStr}`);
      } catch (err) {
        console.error('Autosave error:', err);
        setSaveStatus('error');
      }
    }, 700);
  }, [entry.id, title, entryDate, isPinned, noteColor, isArchived, isLocked, reminderText]);

  // Input change handler
  const handleContentInput = () => {
    updateStats();
    triggerSave();
  };

  // Safe Exit on Back button click
  const handleBack = () => {
    hapticTap();
    if (editorRef.current) {
      updateTextEntry(entry.id, {
        title: title.trim() || 'Untitled Note',
        content: editorRef.current.innerHTML,
        entryDate,
        pinned: isPinned,
        color: noteColor,
        archived: isArchived,
        locked: isLocked,
        reminderDate: reminderText,
      });
      void dbDeleteDraft(entry.id);
    }
    resetTextDiaryCache();
    onBack();
  };

  // Execute formatting command
  const execCmd = (cmd: string, val: string | undefined = undefined) => {
    hapticTap();
    document.execCommand(cmd, false, val);
    editorRef.current?.focus();
    updateStats();
    triggerSave();
  };

  // Toggle Checkboxes / Checklist Mode
  const handleInsertChecklist = () => {
    hapticTap();
    setShowAddSheet(false);
    if (!editorRef.current) return;
    editorRef.current.focus();

    const checkboxHtml = `<div class="keep-checkbox-item"><input type="checkbox" class="keep-checkbox-input" /><span class="keep-checkbox-text" contenteditable="true">&nbsp;</span></div><p><br></p>`;
    document.execCommand('insertHTML', false, checkboxHtml);
    handleContentInput();
  };

  // Delegate interactive checkbox clicking inside canvas
  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target && target.classList.contains('keep-checkbox-input')) {
      const checkbox = target as HTMLInputElement;
      const parent = checkbox.closest('.keep-checkbox-item');
      if (parent) {
        hapticTap();
        if (checkbox.checked) {
          parent.classList.add('checked');
          checkbox.setAttribute('checked', 'true');
        } else {
          parent.classList.remove('checked');
          checkbox.removeAttribute('checked');
        }
        triggerSave();
      }
    }
  };

  // Delegate Enter and Backspace key inside checklist items
  const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const sel = window.getSelection();
    if (!sel || !sel.anchorNode) return;

    let node: Node | null = sel.anchorNode;
    while (node && node !== editorRef.current) {
      if ((node as HTMLElement).classList?.contains('keep-checkbox-item')) {
        const itemEl = node as HTMLElement;
        const textEl = itemEl.querySelector('.keep-checkbox-text');
        const textContent = textEl?.textContent?.replace(/\u00a0/g, ' ').trim() || '';

        if (e.key === 'Enter') {
          e.preventDefault();
          if (!textContent) {
            itemEl.remove();
            document.execCommand('insertParagraph', false);
            handleContentInput();
            return;
          }
          const newItem = `<div class="keep-checkbox-item"><input type="checkbox" class="keep-checkbox-input" /><span class="keep-checkbox-text" contenteditable="true">&nbsp;</span></div>`;
          document.execCommand('insertHTML', false, newItem);
          handleContentInput();
          return;
        }

        if (e.key === 'Backspace' && !textContent) {
          e.preventDefault();
          itemEl.remove();
          handleContentInput();
          return;
        }
      }
      node = node.parentNode;
    }
  };

  // Image insertion
  const handleImageSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setShowAddSheet(false);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const imgHtml = `<p><img src="${dataUrl}" style="max-width:100%; border-radius:8px; margin:10px 0;" alt="Note Image" /></p><p><br></p>`;
      document.execCommand('insertHTML', false, imgHtml);
      handleContentInput();
    };
    reader.readAsDataURL(file);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  // Voice Dictation
  const toggleVoiceInput = () => {
    hapticTap();
    setShowAddSheet(false);
    const SR = window.SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      showToast('Speech recognition not supported in this browser.');
      return;
    }

    if (isVoiceRecording) {
      recognitionRef.current?.stop();
      setIsVoiceRecording(false);
      showToast('Voice dictation stopped');
      return;
    }

    const rec = new SR();
    rec.lang = voiceLang;
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => {
      setIsVoiceRecording(true);
      showToast(`🎙️ Listening in ${voiceLang === 'te-IN' ? 'Telugu' : 'English'}…`);
    };

    rec.onresult = (event: any) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          const text = event.results[i][0].transcript;
          execCmd('insertText', ' ' + text);
        }
      }
    };

    rec.onerror = () => setIsVoiceRecording(false);
    rec.onend = () => setIsVoiceRecording(false);

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setIsVoiceRecording(false);
    }
  };

  // Pin Toggle
  const handleTogglePin = () => {
    hapticTap();
    const next = !isPinned;
    setIsPinned(next);
    showToast(next ? '📌 Note pinned to top' : 'Note unpinned');
    triggerSave();
  };

  // Archive Toggle
  const handleToggleArchive = () => {
    hapticTap();
    const next = !isArchived;
    setIsArchived(next);
    showToast(next ? '📥 Note archived' : 'Note unarchived');
    triggerSave();
  };

  // Duplicate Note ("Make a copy")
  const handleMakeCopy = () => {
    hapticTap();
    setShowMoreMenu(false);
    try {
      const copy = createTextEntry(`Copy of ${title || 'Note'}`, editorRef.current?.innerHTML || '');
      showToast(`Created "${copy.title}"`);
    } catch {
      showToast('Could not duplicate note');
    }
  };

  // Lock / Unlock Note Toggle
  const handleToggleLock = () => {
    hapticTap();
    setShowMoreMenu(false);
    const next = !isLocked;
    setIsLocked(next);
    showToast(next ? '🔒 Moved to Locked Diaries Vault' : '🔓 Unlocked & moved to Normal Notes');
    triggerSave();
  };

  // Copy full text with line breaks
  const handleCopyText = async () => {
    hapticTap();
    setShowMoreMenu(false);
    if (!editorRef.current) return;
    const plainText = editorRef.current.innerText || '';
    const full = `${title}\n\n${plainText}`.trim();
    try {
      await navigator.clipboard.writeText(full);
      showToast('📋 Copied note to clipboard');
    } catch {
      showToast('Could not copy text');
    }
  };

  // Export as Word Document (.docx)
  const handleExportWord = async () => {
    hapticTap();
    setShowMoreMenu(false);
    if (!editorRef.current) return;
    try {
      showToast('Exporting Word document…');
      await exportTextEntryDocx({ ...entry, title, entryDate }, editorRef.current.innerHTML);
    } catch (e: any) {
      showToast('Export failed: ' + (e?.message || e));
    }
  };

  // Export as PDF
  const handleExportPdf = async () => {
    hapticTap();
    setShowMoreMenu(false);
    if (!editorRef.current) return;
    try {
      showToast('Exporting PDF…');
      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const margin = 20;
      const contentWidth = pageWidth - margin * 2;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(20);
      doc.setTextColor(30, 30, 30);
      const titleLines = doc.splitTextToSize(title || 'Note', contentWidth);
      doc.text(titleLines, margin, 24);
      let cursorY = 24 + titleLines.length * 9 + 4;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(120, 120, 120);
      doc.text(`Date: ${entryDate} | Last Edited: ${lastEditedLabel}`, margin, cursorY);
      cursorY += 8;

      doc.setDrawColor(210, 210, 210);
      doc.line(margin, cursorY, pageWidth - margin, cursorY);
      cursorY += 10;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(11);
      doc.setTextColor(45, 45, 45);
      const text = editorRef.current.innerText || '';
      const lines = doc.splitTextToSize(text, contentWidth);
      for (const line of lines) {
        if (cursorY > pageHeight - 20) {
          doc.addPage();
          cursorY = 20;
        }
        doc.text(line, margin, cursorY);
        cursorY += 6.5;
      }

      const bytes = new Uint8Array(doc.output('arraybuffer'));
      await saveOrShareFile({
        filename: `${(title || 'Note').replace(/[^\w-]/g, '_')}.pdf`,
        bytes,
        mime: 'application/pdf',
        title: title || 'Note',
      });
      showToast('📑 PDF exported');
    } catch (e: any) {
      showToast('PDF export failed: ' + (e?.message || e));
    }
  };

  // Quick Reminder Picker
  const handleSetQuickReminder = (preset: string) => {
    hapticTap();
    setReminderText(preset);
    setHasReminder(true);
    setShowReminderModal(false);
    showToast(`🔔 Reminder set: ${preset}`);
    triggerSave();
  };

  return (
    <div
      className="keep-editor-root"
      style={
        {
          '--keep-bg-color': activeColor.bg,
          '--keep-text-color': activeColor.text,
        } as React.CSSProperties
      }
      role="region"
      aria-label="Google Keep Style Note Editor"
    >
      {/* ─── Top Bar (Google Keep / Reference Diary Style) ─── */}
      <header className="keep-topbar">
        <div className="keep-topbar-left">
          <button
            type="button"
            className="keep-icon-btn"
            onClick={handleBack}
            title="Back to notes list"
            aria-label="Back"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <span className="keep-topbar-title">{isLocked ? 'Locked Vault' : 'Diary'}</span>
        </div>

        <div className="keep-topbar-right">
          {/* Pin Button */}
          <button
            type="button"
            className={`keep-icon-btn ${isPinned ? 'active' : ''}`}
            onClick={handleTogglePin}
            title={isPinned ? 'Unpin note' : 'Pin note'}
            aria-label="Pin Note"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill={isPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="17" x2="12" y2="22" />
              <path d="M5 17h14v-2l-3-3V5a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v7l-3 3v2z" />
            </svg>
          </button>

          {/* Reminder Bell Button */}
          <button
            type="button"
            className={`keep-icon-btn ${hasReminder ? 'active' : ''}`}
            onClick={() => setShowReminderModal(true)}
            title="Add reminder"
            aria-label="Reminder"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill={hasReminder ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          </button>

          {/* Archive Button */}
          <button
            type="button"
            className={`keep-icon-btn ${isArchived ? 'active' : ''}`}
            onClick={handleToggleArchive}
            title={isArchived ? 'Unarchive note' : 'Archive note'}
            aria-label="Archive"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill={isArchived ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="21 8 21 21 3 21 3 8" />
              <rect x="1" y="3" width="22" height="5" />
              <line x1="10" y1="12" x2="14" y2="12" />
            </svg>
          </button>

          {/* Quick Top-Right Note Options Trigger */}
          <button
            type="button"
            className="keep-icon-btn"
            onClick={() => {
              setShowMoreMenu(true);
              setShowAddSheet(false);
              setShowColorSheet(false);
            }}
            title="Note options"
            aria-label="Note options"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="5" r="1" />
              <circle cx="12" cy="12" r="1" />
              <circle cx="12" cy="19" r="1" />
            </svg>
          </button>
        </div>
      </header>

      {/* ─── Main Scrollable Note Body (Title + Canvas) ─── */}
      <main className="keep-scroll-area" ref={scrollAreaRef}>
        <div className="keep-editor-body">
          {/* Large Borderless Title */}
          <input
            type="text"
            className="keep-title-input"
            placeholder="Title"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              triggerSave();
            }}
            maxLength={160}
          />

          {/* Subtle Google Keep Chips (Reminders / Vault Status) */}
          {(hasReminder || isLocked) && (
            <div className="keep-chips-row">
              {hasReminder && (
                <span className="keep-pill-chip">
                  <span>🔔 {reminderText}</span>
                  <button
                    type="button"
                    className="keep-chip-close"
                    onClick={() => {
                      setHasReminder(false);
                      setReminderText('');
                      triggerSave();
                    }}
                    title="Remove reminder"
                  >
                    ✕
                  </button>
                </span>
              )}
              {isLocked && (
                <span className="keep-pill-chip locked">
                  <span>🔒 Private Vault</span>
                </span>
              )}
            </div>
          )}

          {/* Clean Distraction-Free Note Canvas */}
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            className="keep-content-canvas"
            onInput={handleContentInput}
            onClick={handleCanvasClick}
            onKeyDown={handleCanvasKeyDown}
            role="textbox"
            aria-multiline="true"
            data-placeholder="Note"
          />
        </div>
      </main>

      {/* ─── Optional Formatting Ribbon (Toggled via [A]) ─── */}
      {showFormattingRibbon && (
        <section className="keep-format-ribbon" aria-label="Text Formatting">
          <button type="button" className="keep-format-btn" onClick={() => execCmd('bold')} title="Bold">
            <strong>B</strong>
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('italic')} title="Italic">
            <em>I</em>
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('underline')} title="Underline">
            <u>U</u>
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('strikeThrough')} title="Strikethrough">
            <s>S</s>
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('formatBlock', '<h1>')} title="Large Heading">
            H1
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('formatBlock', '<h2>')} title="Medium Heading">
            H2
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('formatBlock', '<p>')} title="Body text">
            Body
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('insertUnorderedList')} title="Bullet list">
            • List
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('insertOrderedList')} title="Numbered list">
            1. List
          </button>
          <button type="button" className="keep-format-btn" onClick={() => execCmd('removeFormat')} title="Clear format">
            🧹
          </button>
        </section>
      )}

      {/* ─── Bottom Bar (Google Keep Style) ─── */}
      <footer className="keep-bottombar">
        {/* Left Action Buttons: [+] Add | [🎨] Color | [A] Formatting */}
        <div className="keep-bottom-left">
          {/* [+] Add Button */}
          <button
            type="button"
            className="keep-icon-btn"
            onClick={() => {
              setShowAddSheet(true);
              setShowColorSheet(false);
              setShowMoreMenu(false);
            }}
            title="Add to note"
            aria-label="Add elements"
          >
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="4" ry="4" />
              <line x1="12" y1="8" x2="12" y2="16" />
              <line x1="8" y1="12" x2="16" y2="12" />
            </svg>
          </button>

          {/* [🎨] Palette Button */}
          <button
            type="button"
            className="keep-icon-btn"
            onClick={() => {
              setShowColorSheet(true);
              setShowAddSheet(false);
              setShowMoreMenu(false);
            }}
            title="Change background color"
            aria-label="Change color"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
              <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
              <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
              <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
              <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 9.5 10c.8 0 1.5-.7 1.5-1.5 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.8.7-1.5 1.5-1.5H16c3.3 0 6-2.7 6-6 0-5.5-4.5-9.8-10-9.8z" />
            </svg>
          </button>

          {/* [A] Text Formatting Toggle Button */}
          <button
            type="button"
            className={`keep-icon-btn ${showFormattingRibbon ? 'active' : ''}`}
            onClick={() => setShowFormattingRibbon(!showFormattingRibbon)}
            title="Text formatting"
            aria-label="Text Formatting"
          >
            <span className="keep-format-a-icon">A</span>
          </button>

          <span className="keep-bottom-sep" aria-hidden="true" />
        </div>

        {/* Center: "Edited 8:06 PM" / Save Status */}
        <div className="keep-bottom-center">
          <span>{saveStatus === 'saving' ? 'Saving…' : lastEditedLabel}</span>
        </div>

        {/* Right: [⋮] Three Dots Menu */}
        <div className="keep-bottom-right">
          <button
            type="button"
            className="keep-icon-btn"
            onClick={() => {
              setShowMoreMenu(true);
              setShowAddSheet(false);
              setShowColorSheet(false);
            }}
            title="More options"
            aria-label="More options"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="5" r="1" />
              <circle cx="12" cy="12" r="1" />
              <circle cx="12" cy="19" r="1" />
            </svg>
          </button>
        </div>
      </footer>

      {/* ─── [+] Add Bottom Sheet ─── */}
      {showAddSheet && (
        <>
          <div className="keep-sheet-backdrop" onClick={() => setShowAddSheet(false)} />
          <div className="keep-bottom-sheet">
            <div className="keep-sheet-handle" aria-hidden="true" />
            <div className="keep-sheet-title">Add to note</div>

            <button type="button" className="keep-sheet-item" onClick={handleInsertChecklist}>
              <span className="keep-sheet-icon">☑️</span>
              <span>Checkboxes</span>
            </button>

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleImageSelected}
            />
            <button
              type="button"
              className="keep-sheet-item"
              onClick={() => imageInputRef.current?.click()}
            >
              <span className="keep-sheet-icon">📷</span>
              <span>Add image</span>
            </button>

            <button type="button" className="keep-sheet-item" onClick={toggleVoiceInput}>
              <span className="keep-sheet-icon">{isVoiceRecording ? '🔴' : '🎙️'}</span>
              <span>{isVoiceRecording ? 'Stop recording' : `Voice dictation (${voiceLang === 'te-IN' ? 'Telugu' : 'English'})`}</span>
            </button>

            <button
              type="button"
              className="keep-sheet-item"
              onClick={() => {
                setShowAddSheet(false);
                const stamp = ` ${new Date().toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} `;
                execCmd('insertText', stamp);
              }}
            >
              <span className="keep-sheet-icon">📅</span>
              <span>Insert Date & Time</span>
            </button>

            <button type="button" className="keep-sheet-item" onClick={handleMakeCopy}>
              <span className="keep-sheet-icon">⎘</span>
              <span>Make a copy</span>
            </button>
          </div>
        </>
      )}

      {/* ─── [🎨] Color Palette Bottom Sheet ─── */}
      {showColorSheet && (
        <>
          <div className="keep-sheet-backdrop" onClick={() => setShowColorSheet(false)} />
          <div className="keep-bottom-sheet">
            <div className="keep-sheet-handle" aria-hidden="true" />
            <div className="keep-sheet-title">Note Color</div>
            <div className="keep-color-palette">
              {KEEP_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`keep-color-bubble ${noteColor === c.bg ? 'active' : ''}`}
                  style={{ backgroundColor: c.bg }}
                  onClick={() => {
                    hapticTap();
                    setNoteColor(c.bg);
                    setShowColorSheet(false);
                    triggerSave();
                  }}
                  title={c.name}
                >
                  {noteColor === c.bg && (
                    <span style={{ color: c.text, fontSize: '14px', fontWeight: 900 }}>✔</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* ─── [⋮] Three-Dots More Menu Sheet (Matches Reference UI) ─── */}
      {showMoreMenu && (
        <>
          <div className="keep-sheet-backdrop" onClick={() => setShowMoreMenu(false)} />
          <div className="keep-bottom-sheet keep-options-sheet">
            <div className="keep-sheet-handle" aria-hidden="true" />
            <div className="keep-sheet-title">NOTE OPTIONS</div>

            <button
              type="button"
              className="keep-sheet-item keep-option-row"
              onClick={() => {
                setShowMoreMenu(false);
                setShowConfirmDelete(true);
              }}
            >
              <span className="keep-option-icon red" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  <line x1="10" y1="11" x2="10" y2="17" />
                  <line x1="14" y1="11" x2="14" y2="17" />
                </svg>
              </span>
              <span>Delete note</span>
            </button>

            <button type="button" className="keep-sheet-item keep-option-row" onClick={handleMakeCopy}>
              <span className="keep-option-icon neutral" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              </span>
              <span>Make a copy</span>
            </button>

            <button type="button" className="keep-sheet-item keep-option-row" onClick={handleToggleLock}>
              <span className="keep-option-icon amber" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  {isLocked ? (
                    <path d="M12 1a5 5 0 0 0-5 5v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H9V6a3 3 0 0 1 5.9-.8 1 1 0 1 0 1.93-.5A5 5 0 0 0 12 1z" />
                  ) : (
                    <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2z" />
                  )}
                </svg>
              </span>
              <span>{isLocked ? 'Unlock note (Move to Normal Notes)' : 'Lock note (Move to Locked Vault)'}</span>
            </button>

            <button type="button" className="keep-sheet-item keep-option-row" onClick={handleCopyText}>
              <span className="keep-option-icon cream" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                  <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
                </svg>
              </span>
              <span>Copy full text</span>
            </button>

            <button type="button" className="keep-sheet-item keep-option-row" onClick={handleExportWord}>
              <span className="keep-option-doc-badge word" aria-hidden="true">W</span>
              <span>Export as Word (.docx)</span>
            </button>

            <button type="button" className="keep-sheet-item keep-option-row" onClick={handleExportPdf}>
              <span className="keep-option-doc-badge pdf" aria-hidden="true">PDF</span>
              <span>Export as PDF</span>
            </button>

            <button
              type="button"
              className="keep-sheet-item keep-option-row"
              onClick={() => {
                setShowMoreMenu(false);
                setShowDetailsModal(true);
              }}
            >
              <span className="keep-option-info-badge" aria-hidden="true">i</span>
              <span>Note details ({wordCount} words)</span>
            </button>
          </div>
        </>
      )}

      {/* ─── Reminder Modal ─── */}
      {showReminderModal && (
        <>
          <div className="keep-sheet-backdrop" onClick={() => setShowReminderModal(false)} />
          <div className="keep-bottom-sheet">
            <div className="keep-sheet-title">Set Reminder</div>
            <button
              type="button"
              className="keep-sheet-item"
              onClick={() => handleSetQuickReminder('Later today, 6:00 PM')}
            >
              <span className="keep-sheet-icon">🌆</span>
              <span>Later today (6:00 PM)</span>
            </button>
            <button
              type="button"
              className="keep-sheet-item"
              onClick={() => handleSetQuickReminder('Tomorrow, 8:00 AM')}
            >
              <span className="keep-sheet-icon">🌅</span>
              <span>Tomorrow morning (8:00 AM)</span>
            </button>
            <button
              type="button"
              className="keep-sheet-item"
              onClick={() => handleSetQuickReminder('Next week, 9:00 AM')}
            >
              <span className="keep-sheet-icon">📅</span>
              <span>Next week (Monday 9:00 AM)</span>
            </button>
            {hasReminder && (
              <button
                type="button"
                className="keep-sheet-item"
                style={{ color: '#f87171' }}
                onClick={() => {
                  setHasReminder(false);
                  setReminderText('');
                  setShowReminderModal(false);
                  showToast('Reminder removed');
                  triggerSave();
                }}
              >
                <span className="keep-sheet-icon">✕</span>
                <span>Delete reminder</span>
              </button>
            )}
          </div>
        </>
      )}

      {/* ─── Note Details Modal ─── */}
      {showDetailsModal && (
        <div className="pin-overlay" onClick={() => setShowDetailsModal(false)}>
          <div className="pin-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '380px' }}>
            <h3 className="confirm-title" style={{ margin: '0 0 12px' }}>
              ℹ️ Note Details
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' }}>
              <div><strong>Words:</strong> {wordCount}</div>
              <div><strong>Characters:</strong> {charCount}</div>
              <div><strong>Reading time:</strong> ~{Math.max(1, Math.ceil(wordCount / 180))} min</div>
              <div><strong>Calendar Date:</strong> {entryDate}</div>
              <div><strong>Created:</strong> {new Date(entry.createdAt || entry.timestamp).toLocaleString()}</div>
              <div><strong>Status:</strong> {isLocked ? '🔒 Encrypted Vault Note' : '📝 Public Diary Note'}</div>
              {hasReminder && <div><strong>Reminder:</strong> 🔔 {reminderText}</div>}
            </div>
            <div className="pin-actions" style={{ marginTop: '16px' }}>
              <button type="button" className="action-btn primary" onClick={() => setShowDetailsModal(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Delete Confirmation Dialog ─── */}
      {showConfirmDelete && (
        <ConfirmDialog
          title="Move note to Recycle Bin?"
          message={`"${title || 'Untitled Note'}" will be moved to the Recycle Bin and can be restored within 30 days.`}
          confirmLabel="Move to Bin"
          onConfirm={() => {
            setShowConfirmDelete(false);
            moveNoteToTrash(entry);
            deleteTextEntry(entry.id);
            void dbDeleteDraft(entry.id);
            onDelete(entry.id);
            showToast('🗑️ Moved to Recycle Bin');
          }}
          onCancel={() => setShowConfirmDelete(false)}
        />
      )}
    </div>
  );
}
