// ═══════════════════════════════════════════════════════════
//  Document Vault — Google Docs Style Find & Replace
//  Features:
//   - Ctrl+F / Ctrl+H triggers
//   - Case-sensitive toggle
//   - Match count indicator ("Match 2 of 5")
//   - Next / Previous match navigation
//   - Replace current match / Replace all matches
//   - Non-destructive DOM searching
// ═══════════════════════════════════════════════════════════

import React, { useState, useEffect, useRef } from 'react';

interface Props {
  isOpen: boolean;
  isReplaceMode: boolean;
  editorRef: React.RefObject<HTMLDivElement>;
  onClose: () => void;
  onContentChanged?: () => void;
}

export default function DocumentVaultFindReplace({
  isOpen,
  isReplaceMode,
  editorRef,
  onClose,
  onContentChanged,
}: Props) {
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [showReplace, setShowReplace] = useState(isReplaceMode);
  const [matchIndex, setMatchIndex] = useState(0);
  const [matchCount, setMatchCount] = useState(0);

  const findInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setShowReplace(isReplaceMode);
  }, [isReplaceMode]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => findInputRef.current?.focus(), 50);
    } else {
      clearHighlights();
    }
  }, [isOpen]);

  // Clean all highlight spans from the editor
  const clearHighlights = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const highlights = editor.querySelectorAll('mark.doc-find-highlight');
    highlights.forEach((mark) => {
      const parent = mark.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
        parent.normalize();
      }
    });
  };

  // Perform highlighting & count matches
  const performSearch = () => {
    clearHighlights();
    const editor = editorRef.current;
    if (!editor || !findText.trim()) {
      setMatchCount(0);
      setMatchIndex(0);
      return;
    }

    const query = matchCase ? findText : findText.toLowerCase();
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];

    let node: Node | null;
    while ((node = walker.nextNode())) {
      textNodes.push(node as Text);
    }

    let count = 0;
    const matchedMarks: HTMLElement[] = [];

    for (const textNode of textNodes) {
      const nodeText = textNode.nodeValue || '';
      const compareText = matchCase ? nodeText : nodeText.toLowerCase();
      let index = compareText.indexOf(query);

      if (index === -1) continue;

      const fragment = document.createDocumentFragment();
      let lastIdx = 0;

      while (index !== -1) {
        // Text before match
        if (index > lastIdx) {
          fragment.appendChild(document.createTextNode(nodeText.substring(lastIdx, index)));
        }

        // Highlighted match mark
        const mark = document.createElement('mark');
        mark.className = 'doc-find-highlight';
        mark.style.backgroundColor = count === 0 ? '#fde047' : '#fef08a';
        mark.style.color = '#1f2937';
        mark.style.borderRadius = '2px';
        mark.style.padding = '0 1px';
        mark.textContent = nodeText.substr(index, query.length);

        fragment.appendChild(mark);
        matchedMarks.push(mark);
        count++;

        lastIdx = index + query.length;
        index = compareText.indexOf(query, lastIdx);
      }

      if (lastIdx < nodeText.length) {
        fragment.appendChild(document.createTextNode(nodeText.substring(lastIdx)));
      }

      textNode.parentNode?.replaceChild(fragment, textNode);
    }

    setMatchCount(count);
    if (count > 0) {
      setMatchIndex(1);
      matchedMarks[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      setMatchIndex(0);
    }
  };

  useEffect(() => {
    if (isOpen) {
      performSearch();
    }
  }, [findText, matchCase, isOpen]);

  // Navigate next match
  const handleNextMatch = () => {
    const editor = editorRef.current;
    if (!editor || matchCount === 0) return;

    const highlights = editor.querySelectorAll<HTMLElement>('mark.doc-find-highlight');
    if (highlights.length === 0) return;

    const nextIdx = matchIndex >= highlights.length ? 1 : matchIndex + 1;

    // Reset styles
    highlights.forEach((h, i) => {
      h.style.backgroundColor = i === nextIdx - 1 ? '#fde047' : '#fef08a';
      h.style.outline = i === nextIdx - 1 ? '2px solid #2563eb' : 'none';
    });

    highlights[nextIdx - 1]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setMatchIndex(nextIdx);
  };

  // Navigate previous match
  const handlePrevMatch = () => {
    const editor = editorRef.current;
    if (!editor || matchCount === 0) return;

    const highlights = editor.querySelectorAll<HTMLElement>('mark.doc-find-highlight');
    if (highlights.length === 0) return;

    const prevIdx = matchIndex <= 1 ? highlights.length : matchIndex - 1;

    highlights.forEach((h, i) => {
      h.style.backgroundColor = i === prevIdx - 1 ? '#fde047' : '#fef08a';
      h.style.outline = i === prevIdx - 1 ? '2px solid #2563eb' : 'none';
    });

    highlights[prevIdx - 1]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setMatchIndex(prevIdx);
  };

  // Replace single match
  const handleReplaceCurrent = () => {
    const editor = editorRef.current;
    if (!editor || matchCount === 0 || matchIndex === 0) return;

    const highlights = editor.querySelectorAll<HTMLElement>('mark.doc-find-highlight');
    const targetMark = highlights[matchIndex - 1];
    if (!targetMark) return;

    const replacement = document.createTextNode(replaceText);
    targetMark.parentNode?.replaceChild(replacement, targetMark);
    onContentChanged?.();
    performSearch();
  };

  // Replace all matches
  const handleReplaceAll = () => {
    const editor = editorRef.current;
    if (!editor || matchCount === 0) return;

    const highlights = editor.querySelectorAll<HTMLElement>('mark.doc-find-highlight');
    highlights.forEach((mark) => {
      const replacement = document.createTextNode(replaceText);
      mark.parentNode?.replaceChild(replacement, mark);
    });

    onContentChanged?.();
    performSearch();
  };

  if (!isOpen) return null;

  return (
    <div
      className="doc-find-replace-bar"
      role="search"
      aria-label="Find and replace in document"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (e.shiftKey) {
            handlePrevMatch();
          } else {
            handleNextMatch();
          }
        }
      }}
    >
      {/* Top Find Row */}
      <div className="doc-find-row">
        <input
          ref={findInputRef}
          type="text"
          className="doc-find-input"
          placeholder="Find in document…"
          value={findText}
          onChange={(e) => setFindText(e.target.value)}
        />
        <span className="doc-find-counter">
          {matchCount > 0 ? `${matchIndex} of ${matchCount}` : findText ? '0 results' : ''}
        </span>
        <button
          type="button"
          className="doc-ribbon-btn"
          onClick={handlePrevMatch}
          disabled={matchCount === 0}
          title="Previous match (Shift+Enter)"
        >
          ▲
        </button>
        <button
          type="button"
          className="doc-ribbon-btn"
          onClick={handleNextMatch}
          disabled={matchCount === 0}
          title="Next match (Enter)"
        >
          ▼
        </button>
        <button
          type="button"
          className={`doc-ribbon-btn ${matchCase ? 'active' : ''}`}
          onClick={() => setMatchCase(!matchCase)}
          title="Match Case (Aa)"
        >
          Aa
        </button>
        <button
          type="button"
          className={`doc-ribbon-btn ${showReplace ? 'active' : ''}`}
          onClick={() => setShowReplace(!showReplace)}
          title="Toggle Replace"
        >
          ⇄
        </button>
        <button
          type="button"
          className="doc-ribbon-btn"
          onClick={onClose}
          title="Close (Esc)"
        >
          ✕
        </button>
      </div>

      {/* Replace Row */}
      {showReplace && (
        <div className="doc-find-row" style={{ marginTop: 4 }}>
          <input
            type="text"
            className="doc-find-input"
            placeholder="Replace with…"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
          />
          <button
            type="button"
            className="doc-ribbon-btn"
            onClick={handleReplaceCurrent}
            disabled={matchCount === 0}
            title="Replace current match"
            style={{ fontWeight: 600, padding: '0 8px' }}
          >
            Replace
          </button>
          <button
            type="button"
            className="doc-ribbon-btn"
            onClick={handleReplaceAll}
            disabled={matchCount === 0}
            title="Replace all occurrences"
            style={{ fontWeight: 600, padding: '0 8px' }}
          >
            All
          </button>
        </div>
      )}
    </div>
  );
}

