// ═══════════════════════════════════════════════════════════
//  Document Vault — Version History & Snapshot Restore
//  Features:
//   - Timeline view of all historical snapshots
//   - Word count, character count & change summaries
//   - Instant read-only snapshot preview
//   - One-click "Restore this version" with safety confirmation
//   - Manual milestone tagging ("Name this version")
// ═══════════════════════════════════════════════════════════

import { useState } from 'react';
import type { DocumentVersion, DocumentItem } from '../../services/documents';
import ConfirmDialog from '../ConfirmDialog';

interface Props {
  isOpen: boolean;
  doc: DocumentItem;
  currentHtml: string;
  onClose: () => void;
  onRestoreVersion: (version: DocumentVersion) => Promise<void>;
  onCreateMilestone: (name: string) => Promise<void>;
}

export default function DocumentVaultVersionHistory({
  isOpen,
  doc,
  currentHtml,
  onClose,
  onRestoreVersion,
  onCreateMilestone,
}: Props) {
  const [selectedVer, setSelectedVer] = useState<DocumentVersion | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<DocumentVersion | null>(null);
  const [showMilestoneInput, setShowMilestoneInput] = useState(false);
  const [milestoneName, setMilestoneName] = useState('');
  const [isRestoring, setIsRestoring] = useState(false);

  if (!isOpen) return null;

  const versions: DocumentVersion[] = doc.versions || [];
  const reversedVersions = [...versions].reverse();

  const handleSaveMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!milestoneName.trim()) return;
    await onCreateMilestone(milestoneName.trim());
    setMilestoneName('');
    setShowMilestoneInput(false);
  };

  const handleExecuteRestore = async () => {
    if (!confirmRestore) return;
    setIsRestoring(true);
    try {
      await onRestoreVersion(confirmRestore);
      setConfirmRestore(null);
      onClose();
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="doc-version-drawer" role="dialog" aria-modal="true" aria-labelledby="version-history-title">
      {/* Header */}
      <div className="doc-version-header">
        <div>
          <h3 id="version-history-title" style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>
            🕒 Version History
          </h3>
          <p style={{ margin: 0, fontSize: '11.5px', color: 'var(--text-muted, #64748b)' }}>
            {versions.length} version{versions.length === 1 ? '' : 's'} recorded
          </p>
        </div>
        <button
          type="button"
          className="doc-ribbon-btn"
          onClick={onClose}
          title="Close version history"
          style={{ width: '28px', height: '28px', borderRadius: '50%' }}
        >
          ✕
        </button>
      </div>

      {/* Milestone Checkpoint Creator */}
      <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--border, #e2e8f0)' }}>
        {showMilestoneInput ? (
          <form onSubmit={handleSaveMilestone} style={{ display: 'flex', gap: '6px' }}>
            <input
              type="text"
              autoFocus
              placeholder="e.g. Final Draft, Review V1…"
              value={milestoneName}
              onChange={(e) => setMilestoneName(e.target.value)}
              className="doc-find-input"
              style={{ fontSize: '12px', padding: '4px 8px' }}
            />
            <button
              type="submit"
              className="doc-ribbon-btn active"
              style={{ padding: '0 8px', fontSize: '12px' }}
            >
              Save
            </button>
            <button
              type="button"
              className="doc-ribbon-btn"
              onClick={() => setShowMilestoneInput(false)}
            >
              ✕
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="doc-ribbon-btn"
            onClick={() => setShowMilestoneInput(true)}
            style={{ width: '100%', justifyContent: 'center', gap: '6px', fontSize: '12px' }}
          >
            <span>🏷️</span>
            <span>Name current version checkpoint</span>
          </button>
        )}
      </div>

      {/* Version List */}
      <div className="doc-version-list">
        {/* Current Working Version Item */}
        <div
          className={`doc-version-item ${selectedVer === null ? 'selected' : ''}`}
          onClick={() => setSelectedVer(null)}
        >
          <div className="doc-version-time" style={{ color: '#2563eb' }}>
            ● Current Version (Live)
          </div>
          <div className="doc-version-meta">
            <span>Now</span>
            <span>•</span>
            <span>Editable</span>
          </div>
        </div>

        {/* Historical Snapshots */}
        {reversedVersions.map((ver, idx) => {
          const isSelected = selectedVer?.id === ver.id;
          const date = new Date(ver.timestamp);
          const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          const dateStr = date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

          return (
            <div
              key={ver.id || idx}
              className={`doc-version-item ${isSelected ? 'selected' : ''}`}
              onClick={() => setSelectedVer(ver)}
            >
              <div className="doc-version-time">
                {ver.note ? `🏷️ ${ver.note}` : `${dateStr} at ${timeStr}`}
              </div>
              <div className="doc-version-meta">
                <span>{ver.wordCount || 0} words</span>
                <span>•</span>
                <span>{ver.charCount || 0} chars</span>
              </div>

              {isSelected && (
                <div style={{ marginTop: '8px', display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="doc-ribbon-btn active"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmRestore(ver);
                    }}
                    style={{ flex: 1, justifyContent: 'center', fontSize: '12px', padding: '4px 8px' }}
                  >
                    Restore this version
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Snapshot Preview Window (at bottom of drawer) */}
      <div
        style={{
          borderTop: '1px solid var(--border, #e2e8f0)',
          padding: '12px 16px',
          maxHeight: '220px',
          overflowY: 'auto',
          background: 'var(--surface-raised, #f8fafc)',
          fontSize: '12px',
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: '6px', color: 'var(--text-secondary, #64748b)' }}>
          {selectedVer ? `Preview: ${selectedVer.note || new Date(selectedVer.timestamp).toLocaleTimeString()}` : 'Live Editor Preview'}
        </div>
        <div
          dangerouslySetInnerHTML={{
            __html: selectedVer ? selectedVer.contentHtml : currentHtml,
          }}
          style={{ opacity: 0.85, lineHeight: 1.5 }}
        />
      </div>

      {/* Restore Confirmation Dialog */}
      {confirmRestore && (
        <ConfirmDialog
          title="Restore this version?"
          message={`Your document will be restored to the version from ${new Date(
            confirmRestore.timestamp
          ).toLocaleString()}. Your current work will be archived as a safety checkpoint.`}
          confirmLabel={isRestoring ? 'Restoring…' : 'Restore Version'}
          onConfirm={handleExecuteRestore}
          onCancel={() => setConfirmRestore(null)}
        />
      )}
    </div>
  );
}

