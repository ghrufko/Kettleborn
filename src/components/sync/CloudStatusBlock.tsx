import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Button } from '../core';
import { useAppStore } from '../../store';
import { isAuthAvailable } from '../../services/supabase/auth';
import { isSyncFeatureEnabled } from '../../services/sync/runtime';
import { deriveCloudStatus, lastBackedUpLine, type CloudTone } from '../../services/sync/cloudStatus';
import { colors, fontFamily, fontSize, spacing } from '../../theme';

const TONE_COLOR: Record<CloudTone, string> = {
  neutral: colors.text.muted,
  good: colors.difficulty[1],
  working: colors.bronze.active,
  warning: colors.gold,
  error: colors.ember.base,
};

/**
 * Account milestone — the Account card's saving/backup status: one dot,
 * a short title, a plain sentence, the last confirmed backup, and "Sync
 * now" where it helps. Wording and state rules: services/sync/cloudStatus.ts.
 */
export function CloudStatusBlock() {
  const authStatus = useAppStore((state) => state.authStatus);
  const sync = useAppStore((state) => state.sync);
  const requestSync = useAppStore((state) => state.requestSync);

  const status = deriveCloudStatus({
    authAvailable: authStatus !== 'unavailable' && isAuthAvailable(),
    signedIn: authStatus === 'signed_in',
    syncFeatureEnabled: isSyncFeatureEnabled(),
    sync,
  });
  const showLastBackup = sync.linked && ['synced', 'pending', 'offline', 'error', 'attention', 'session_expired', 'signed_out_linked'].includes(status.state);
  const lastBackup = showLastBackup ? lastBackedUpLine(sync.lastSyncedAt) : null;
  // 'checking' with an error: the account lookup failed; "Try Again" looks it up again (syncSlice requestSync).
  const retryable = status.canRetry && (sync.decision === 'resume' || sync.decision === 'checking') && !sync.syncing;

  return (
    <View style={styles.wrap} accessibilityRole="summary" accessibilityLabel={`${status.title}. ${status.detail}`}>
      <View style={styles.titleRow}>
        <View style={[styles.dot, { backgroundColor: TONE_COLOR[status.tone] }]} />
        <Text style={[styles.title, { color: status.tone === 'neutral' ? colors.text.primary : TONE_COLOR[status.tone] }]}>
          {status.title}
        </Text>
      </View>
      <Text style={styles.detail}>{status.detail}</Text>
      {lastBackup ? <Text style={styles.muted}>{lastBackup}</Text> : null}
      {retryable ? (
        <Button
          label={status.state === 'synced' ? 'Sync Now' : 'Try Again'}
          variant="secondary"
          onPress={requestSync}
          style={styles.button}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.sm, gap: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { fontFamily: fontFamily.displayRegular, fontSize: fontSize.sm, letterSpacing: 1 },
  detail: { fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.text.secondary, lineHeight: 20, textAlign: 'center' },
  muted: { fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.text.muted, textAlign: 'center' },
  button: { marginTop: spacing.sm },
});
