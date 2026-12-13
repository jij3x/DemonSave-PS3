import type { OpenDocument } from '../hooks/useEditorDocument';
import { failedSlots } from '../hooks/status';
import { Icon } from './Controls';
import { help } from './help';

export function Toolbar({
  editor,
  busy,
  inert,
}: {
  editor: OpenDocument;
  busy: boolean;
  inert: boolean;
}) {
  const {
    view,
    data,
    current,
    index,
    selectSlot,
    form,
    dirty,
    drafting,
    readOnly,
    toggleEncryption,
    close,
    save,
    exportZip,
  } = editor;
  const { options: req, mismatch } = form;
  const mode = req.encrypted ? 'ON' : 'OFF';
  const source = view.encrypted ? 'encrypted' : 'un-encrypted';
  const encryptionTip =
    'Encryption: ' +
    mode +
    ' — Save/Export will use ' +
    (req.encrypted ? 'encrypted' : 'decrypted') +
    ' format (click to toggle)' +
    (mismatch
      ? '\n\n⚠ Mismatch: the source save is ' +
        source +
        ', but the output will be ' +
        (req.encrypted ? 'encrypted' : 'un-encrypted') +
        '.\nThis will permanently change the encryption state of your save folder on Save, or produce a differently-encrypted ZIP on Export.'
      : '');
  return (
    <div className="toolbar loaded" inert={inert}>
      <button
        id="btnToggleEncrypt"
        role="switch"
        aria-checked={req.encrypted}
        className={mismatch ? 'mismatch' : ''}
        data-tooltip={encryptionTip}
        disabled={busy}
        onClick={toggleEncryption}
      >
        <span className="toggle-switch-track">
          <span className="toggle-switch-thumb" />
        </span>
        <span className="toggle-switch-label">{req.encrypted ? 'Enc' : 'Dec'}</span>
      </button>
      <button
        id="btnSave"
        data-tooltip={
          view.warnings.length
            ? 'Overwrite blocked. ' + view.warnings.join(' · ')
            : readOnly
              ? 'This folder is read-only. Use Export to download a ZIP.'
              : 'Overwrite save folder'
        }
        disabled={busy || !dirty || !!view.warnings.length || readOnly}
        onClick={save}
      >
        <Icon name="save" />
        Save
      </button>
      <button id="btnExport" data-tooltip={help.btnExport} disabled={busy} onClick={exportZip}>
        <Icon name="download" />
        Export
      </button>
      <label id="slotSection" className={current.dirty || drafting ? 'dirty' : ''}>
        Slot:{' '}
        <div className="slot-wrapper">
          <select
            id="saveSlot"
            aria-label="Slot"
            disabled={busy}
            value={index}
            data-tooltip={failedSlots(view) || undefined}
            onChange={(e) => selectSlot(Number(e.target.value))}
          >
            {view.slots.map((s, i) => (
              <option key={s.id} value={i}>
                {s.id}
                {s.dirty || (drafting && index === i) ? '  *  ' : ''}
              </option>
            ))}
            {Object.entries(view.failed).map(([n, text]) => (
              <option
                value="failed"
                disabled
                key={n}
                title={'Slot ' + n + ' could not be loaded: ' + text}
              >
                {n}
              </option>
            ))}
          </select>
          <span className="dirty-dot" />
        </div>
      </label>
      <label id="profileNumLabel" data-tooltip={help.profileNumLabel}>
        Profile:{' '}
        <input
          id="profileNum"
          type="number"
          min={0}
          max={data.maxima.profile}
          value={form.profileValue}
          disabled={busy}
          aria-label="Profile"
          className={req.profile !== view.profile ? 'dirty' : ''}
          onChange={(e) => form.setProfile(e.target.value)}
          onBlur={form.finishProfile}
        />
      </label>
      <label id="accountIdLabel">
        Account ID:{' '}
        <input
          id="accountId"
          type="text"
          size={34}
          maxLength={32}
          pattern="[0-9a-fA-F]{0,32}"
          spellCheck={false}
          disabled={busy || req.account === null}
          aria-label="Account ID"
          className={req.account !== view.account ? 'dirty' : ''}
          data-tooltip={help.accountId}
          value={req.account ?? ''}
          onChange={(e) => form.setAccount(e.target.value)}
        />
      </label>
      <button
        id="btnClose"
        data-tooltip={help.btnClose + '\n\nSource: ' + view.folder + ' (' + source + ')'}
        disabled={busy}
        onClick={() => close()}
      >
        <Icon name="close" />
        Close
      </button>
    </div>
  );
}
