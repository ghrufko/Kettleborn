import React, { useEffect, useState } from 'react';
import { Text, StyleSheet } from 'react-native';
import { Button, ConfirmDialog } from '../core';
import { shareDataExport } from '../../services/sync/exportShare';
import { useAppStore } from '../../store';
import { SYNC_TEXT } from '../../services/sync/syncMessages';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import { CloudStatusBlock } from './CloudStatusBlock';

/**
 * Cloud Save P9 — inside Settings → Account (signed in): the link /
 * restore prompts and the D4/D10/C1 explanations. Renders nothing when
 * sync is off (every build today).
 */
export function SyncAccountPanel() {
  const sync = useAppStore((state) => state.sync);
  const confirmLink = useAppStore((state) => state.confirmLink);
  const confirmRestore = useAppStore((state) => state.confirmRestore);
  const confirmMerge = useAppStore((state) => state.confirmMerge);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const deleteCloudAccount = useAppStore((state) => state.deleteCloudAccount);
  const [deleteVisible, setDeleteVisible] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  useEffect(() => setDismissed(null), [sync.decision]);
  // Account milestone: the saving/backup status is always shown (also when this build can't back up).
  if (sync.decision === 'off') return <CloudStatusBlock />;

  const message =
    sync.decision === 'refused'
      ? SYNC_TEXT.refused
      : sync.decision === 'other_account'
        ? SYNC_TEXT.otherAccount
        : sync.decision === 'blocked'
          ? SYNC_TEXT.blocked
          : null;

  const prompt =
    sync.decision === 'offer_link'
      ? SYNC_TEXT.offerLink
      : sync.decision === 'offer_restore'
        ? SYNC_TEXT.offerRestore
        : sync.decision === 'offer_merge'
          ? SYNC_TEXT.offerMerge
          : null;
  const promptAction =
    sync.decision === 'offer_restore' ? confirmRestore : sync.decision === 'offer_merge' ? confirmMerge : confirmLink;
  const promptLabel = sync.decision === 'offer_restore' ? 'Restore' : sync.decision === 'offer_merge' ? 'Combine' : 'Back up';
  const actionLabel =
    sync.decision === 'offer_restore' ? 'Restore My Progress' : sync.decision === 'offer_merge' ? 'Combine Progress' : 'Back Up Now';

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
      setDismissed(sync.decision);
    }
  };
  const runAction = () =>
    run(async () => {
      setAccountError(null);
      try {
        await promptAction();
      } catch {
        setAccountError("That didn't work. Your progress on this device is unchanged — please try again.");
      }
    });

  return (
    <>
      <CloudStatusBlock />
      {message ? <Text style={styles.note}>{message}</Text> : null}
      {prompt !== null ? (
        // Stays available after "Not now" in the dialog.
        <Button label={busy ? 'Working…' : actionLabel} onPress={runAction} disabled={busy} style={styles.button} />
      ) : null}
      <Button
        label="Export my data"
        variant="secondary"
        onPress={() => {
          setAccountError(null);
          shareDataExport().catch(() => setAccountError('Your data could not be exported. Please try again.'));
        }}
        style={styles.button}
      />
      <Button label="Delete cloud account" variant="destructive" onPress={() => setDeleteVisible(true)} style={styles.button} />
      {accountError ? <Text style={styles.error}>{accountError}</Text> : null}
      <ConfirmDialog
        visible={deleteVisible}
        title="Delete cloud account?"
        message="This permanently deletes your cloud account and everything backed up to it. Your progress on this device is kept, and the game keeps working offline."
        cancelLabel="Cancel"
        confirmLabel="Delete"
        confirmDisabled={busy}
        onCancel={() => setDeleteVisible(false)}
        onConfirm={async () => {
          setBusy(true);
          const result = await deleteCloudAccount();
          setBusy(false);
          setDeleteVisible(false);
          if (!result.ok) setAccountError(result.error);
        }}
      />
      <ConfirmDialog
        visible={prompt !== null && dismissed !== sync.decision}
        title="Cloud Save"
        message={prompt ?? ''}
        cancelLabel="Not now"
        confirmLabel={promptLabel}
        confirmVariant="primary"
        confirmDisabled={busy}
        onCancel={() => setDismissed(sync.decision)}
        onConfirm={runAction}
      />
    </>
  );
}

const styles = StyleSheet.create({
  note: { marginTop: spacing.sm, fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.text.muted },
  error: { marginTop: spacing.sm, fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.ember.base },
  button: { marginTop: spacing.sm },
});
