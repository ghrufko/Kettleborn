import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { Button, GlassCard } from '../core';
import { contentEngine } from '../../../engines/content';
import type { CustomWorkoutResult, StopwatchResult, TimerResult, WorkoutResult } from '../../models';
import {
  ANALYSIS_PERIODS,
  AnalysisPeriodKey,
  EMPTY_TRAINING_PROFILE,
  TrainingProfile,
  buildTrainingReport,
} from '../../utils/trainingAnalysis';
import { buildTrainingAnalysisPrompt } from '../../utils/trainingAnalysisPrompt';
import { buildExportFiles, buildTrainingExport } from '../../utils/trainingExport';
import { saveExportFiles } from '../../utils/exportFiles';
import { loadTrainingProfile, sanitizeTrainingProfile, saveTrainingProfile } from '../../utils/trainingProfileStorage';
import { colors, fontFamily, fontSize, radii, spacing } from '../../theme';

interface Props {
  visible: boolean;
  onClose: () => void;
  huntResults: WorkoutResult[];
  customResults: CustomWorkoutResult[];
  timerResults: TimerResult[];
  stopwatchResults: StopwatchResult[];
  ownedKettlebellsKg: number[];
}

/** "82,5" or "82.5" → 82.5; empty or invalid → null. */
function parseNumber(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() && Number.isFinite(value) ? value : null;
}

function formatMinutes(minutes: number): string {
  const total = Math.round(minutes);
  return total < 60 ? `${total} min` : `${Math.floor(total / 60)} h ${total % 60} min`;
}

/**
 * ANALYZE MY TRAINING (Correction Sprint 4): edit the personal details,
 * pick a period, see what will be included, copy the prompt. The prompt is
 * built on the device from records the Journal already loaded; nothing is
 * sent anywhere — Copy only puts text on this device's clipboard.
 */
export function TrainingAnalysisModal({
  visible,
  onClose,
  huntResults,
  customResults,
  timerResults,
  stopwatchResults,
  ownedKettlebellsKg,
}: Props) {
  const [period, setPeriod] = useState<AnalysisPeriodKey>('all');
  const [weightText, setWeightText] = useState('');
  const [ageText, setAgeText] = useState('');
  const [experience, setExperience] = useState('');
  const [goal, setGoal] = useState('');
  const [showPrompt, setShowPrompt] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  // Complex Corrections milestone: local JSON + CSV export of the same data.
  const [exportState, setExportState] = useState<{ kind: 'idle' | 'busy' | 'done' | 'cancelled' | 'failed'; count?: number }>({ kind: 'idle' });

  useEffect(() => {
    if (!visible) return;
    setCopyState('idle');
    setExportState({ kind: 'idle' });
    setShowPrompt(false);
    loadTrainingProfile().then((profile) => {
      setWeightText(profile.bodyWeightKg !== null ? String(profile.bodyWeightKg) : '');
      setAgeText(profile.age !== null ? String(profile.age) : '');
      setExperience(profile.experience);
      setGoal(profile.goal);
    });
  }, [visible]);

  const profile: TrainingProfile = sanitizeTrainingProfile({
    ...EMPTY_TRAINING_PROFILE,
    bodyWeightKg: parseNumber(weightText),
    age: parseNumber(ageText),
    experience,
    goal,
  });
  const weightInvalid = weightText.trim() !== '' && profile.bodyWeightKg === null;
  const ageInvalid = ageText.trim() !== '' && profile.age === null;

  const report = useMemo(
    () =>
      visible
        ? buildTrainingReport({
            huntResults,
            customResults,
            timerResults,
            stopwatchResults,
            ownedKettlebellsKg,
            period,
            now: new Date(),
            getWorkout: (id) => contentEngine.getWorkout(id),
            getLibraryById: (id) => contentEngine.getExerciseLibraryEntry(id),
            getLibraryByName: (name) => contentEngine.getExerciseLibraryEntryByName(name),
          })
        : null,
    [visible, huntResults, customResults, timerResults, stopwatchResults, ownedKettlebellsKg, period]
  );
  const prompt = report ? buildTrainingAnalysisPrompt(report, profile) : '';

  const trained = report ? report.patterns.filter((row) => row.sessions > 0).sort((a, b) => b.reps - a.reps) : [];
  const mostTrained = trained.slice(0, 2).map((row) => row.label.split(' (')[0]);
  const neglected = report ? report.patterns.filter((row) => row.sessions === 0).map((row) => row.label.split(' (')[0]) : [];

  const copy = async () => {
    if (!report || report.sufficiency === 'none') return;
    await saveTrainingProfile(profile);
    try {
      await Clipboard.setStringAsync(prompt);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  const exportData = async () => {
    if (!report || report.sufficiency === 'none' || exportState.kind === 'busy') return;
    setExportState({ kind: 'busy' });
    await saveTrainingProfile(profile);
    try {
      const data = buildTrainingExport({
        huntResults,
        customResults,
        timerResults,
        stopwatchResults,
        ownedKettlebellsKg,
        period,
        now: new Date(),
        getWorkout: (id) => contentEngine.getWorkout(id),
        getLibraryById: (id) => contentEngine.getExerciseLibraryEntry(id),
        getLibraryByName: (name) => contentEngine.getExerciseLibraryEntryByName(name),
        getMonsterName: (id) => contentEngine.getMonster(id)?.name,
        profile,
      });
      const written = await saveExportFiles(buildExportFiles(data));
      setExportState(written === 'cancelled' ? { kind: 'cancelled' } : { kind: 'done', count: written });
    } catch {
      setExportState({ kind: 'failed' });
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <GlassCard style={styles.dialog}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>Analyze My Training</Text>
            <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.text.muted} />
            </Pressable>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.intro}>
              Builds a coaching prompt from your own records for ChatGPT, Claude, Gemini or any AI assistant, or exports them
              as JSON and CSV files. Nothing leaves this device unless you paste or share it yourself.
            </Text>

            <Text style={styles.sectionLabel}>About You</Text>
            <View style={styles.fieldRow}>
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Body weight (kg)</Text>
                <TextInput
                  value={weightText}
                  onChangeText={setWeightText}
                  keyboardType="decimal-pad"
                  placeholder="e.g. 82"
                  placeholderTextColor={colors.text.muted}
                  style={[styles.input, weightInvalid && styles.inputInvalid]}
                  accessibilityLabel="Body weight in kilograms"
                />
              </View>
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Age</Text>
                <TextInput
                  value={ageText}
                  onChangeText={setAgeText}
                  keyboardType="number-pad"
                  placeholder="e.g. 38"
                  placeholderTextColor={colors.text.muted}
                  style={[styles.input, ageInvalid && styles.inputInvalid]}
                  accessibilityLabel="Age"
                />
              </View>
            </View>
            {weightInvalid || ageInvalid ? (
              <Text style={styles.warning}>
                {weightInvalid ? 'Body weight must be between 20 and 400 kg. ' : ''}
                {ageInvalid ? 'Age must be between 10 and 120.' : ''} Invalid values are left as placeholders.
              </Text>
            ) : null}
            <Text style={styles.fieldLabel}>Training experience (optional)</Text>
            <TextInput
              value={experience}
              onChangeText={setExperience}
              placeholder="e.g. 4 years of kettlebell training"
              placeholderTextColor={colors.text.muted}
              style={styles.input}
              maxLength={300}
            />
            <Text style={styles.fieldLabel}>Personal goal (optional)</Text>
            <TextInput
              value={goal}
              onChangeText={setGoal}
              placeholder="e.g. stronger presses, better conditioning"
              placeholderTextColor={colors.text.muted}
              style={styles.input}
              maxLength={300}
            />
            <Text style={styles.hint}>Saved on this device only. Anything left empty appears as a placeholder in the prompt.</Text>

            <Text style={styles.sectionLabel}>Reporting Period</Text>
            <View style={styles.periodRow}>
              {ANALYSIS_PERIODS.map((option) => {
                const active = option.key === period;
                return (
                  <Pressable
                    key={option.key}
                    onPress={() => {
                      setPeriod(option.key);
                      setCopyState('idle');
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[styles.periodChip, active && styles.periodChipActive]}
                  >
                    <Text style={[styles.periodChipText, active && styles.periodChipTextActive]}>{option.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {report ? (
              <View style={styles.preview}>
                <Text style={styles.sectionLabel}>Included</Text>
                {report.sufficiency === 'none' ? (
                  <Text style={styles.warning}>
                    No completed Hunts, Custom Workouts or Interval Timers in this period — there is nothing to analyze yet.
                  </Text>
                ) : (
                  <>
                    <PreviewRow label="Workouts" value={`${report.totals.workouts} (${report.hunts.sessions} Hunts · ${report.custom.sessions} Custom)`} />
                    <PreviewRow label="Interval Timers" value={`${report.interval.sessions}`} />
                    <PreviewRow label="Training time" value={formatMinutes(report.totals.minutes)} />
                    <PreviewRow label="Per week" value={`${(Math.round(report.frequency.workoutsPerWeek * 10) / 10).toString()} workouts`} />
                    <PreviewRow label="Exercises" value={`${report.exercises.length}`} />
                    <PreviewRow label="Most trained" value={mostTrained.join(', ') || '—'} />
                    <PreviewRow label="No recorded work" value={neglected.length > 0 ? neglected.join(', ') : 'None'} />
                    {report.stopwatch.sessions > 0 ? (
                      <Text style={styles.hint}>
                        {report.stopwatch.sessions} Stopwatch session(s) are mentioned but not counted — they record no exercises.
                      </Text>
                    ) : null}
                    {report.sufficiency === 'limited' ? (
                      <Text style={styles.warning}>
                        Fewer than 4 workouts in this period. The prompt says so and asks the AI not to over-interpret it.
                      </Text>
                    ) : null}
                  </>
                )}
              </View>
            ) : null}

            {report && report.sufficiency !== 'none' ? (
              <>
                <Pressable
                  onPress={() => setShowPrompt((current) => !current)}
                  accessibilityRole="button"
                  style={styles.toggleRow}
                >
                  <Text style={styles.toggleText}>{showPrompt ? 'Hide full prompt' : 'Show full prompt'}</Text>
                  <Ionicons name={showPrompt ? 'chevron-up' : 'chevron-down'} size={14} color={colors.bronze.active} />
                </Pressable>
                {showPrompt ? (
                  <ScrollView style={styles.promptBox} nestedScrollEnabled>
                    <Text style={styles.promptText} selectable>
                      {prompt}
                    </Text>
                  </ScrollView>
                ) : null}
              </>
            ) : null}
          </ScrollView>

          {copyState === 'copied' ? (
            <View style={styles.success} accessibilityLiveRegion="polite">
              <Ionicons name="checkmark-circle" size={18} color={colors.gold} />
              <Text style={styles.successText}>Prompt copied. Paste it into your AI assistant.</Text>
            </View>
          ) : copyState === 'failed' ? (
            <Text style={styles.warning}>Couldn't reach the clipboard. Open "Show full prompt" to select and copy it manually.</Text>
          ) : null}
          <Button
            label={copyState === 'copied' ? 'Copy Again' : 'Copy AI Prompt'}
            onPress={copy}
            disabled={!report || report.sufficiency === 'none'}
          />
          {exportState.kind === 'done' ? (
            <Text style={styles.successText} accessibilityLiveRegion="polite">
              {exportState.count} files saved: training.json, 4 CSV files and a README.
            </Text>
          ) : exportState.kind === 'cancelled' ? (
            <Text style={styles.hint}>Export cancelled — nothing was saved.</Text>
          ) : exportState.kind === 'failed' ? (
            <Text style={styles.warning}>The files couldn't be saved. Try another folder.</Text>
          ) : null}
          <Button
            label={exportState.kind === 'busy' ? 'Exporting…' : 'Export Data Files (JSON + CSV)'}
            variant="secondary"
            onPress={exportData}
            disabled={!report || report.sufficiency === 'none' || exportState.kind === 'busy'}
          />
        </GlassCard>
      </View>
    </Modal>
  );
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.previewRow}>
      <Text style={styles.previewLabel}>{label}</Text>
      <Text style={styles.previewValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.md,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  dialog: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '92%',
    alignSelf: 'center',
    padding: spacing.md,
    gap: spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    flex: 1,
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.lg,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingBottom: spacing.xs,
  },
  intro: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.secondary,
    lineHeight: 20,
  },
  sectionLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: colors.text.muted,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  field: {
    flex: 1,
  },
  fieldLabel: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    marginTop: spacing.xs,
    marginBottom: 2,
  },
  input: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.primary,
    backgroundColor: colors.void.surface,
    borderWidth: 1,
    borderColor: colors.border.hairlineStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  inputInvalid: {
    borderColor: colors.ember.base,
  },
  hint: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    marginTop: spacing.xs,
  },
  warning: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    color: colors.ember.base,
    marginTop: spacing.xs,
    lineHeight: 18,
  },
  periodRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  periodChip: {
    backgroundColor: colors.void.surface,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border.hairlineStrong,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
  },
  periodChipActive: {
    backgroundColor: colors.bronze.base,
    borderColor: colors.bronze.base,
  },
  periodChipText: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  periodChipTextActive: {
    color: colors.void.base,
    fontFamily: fontFamily.monoBold,
  },
  preview: {
    marginTop: spacing.xs,
  },
  previewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: 3,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.hairline,
  },
  previewLabel: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
  },
  previewValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.sm,
    color: colors.text.primary,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: spacing.md,
  },
  toggleText: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.bronze.active,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  promptBox: {
    marginTop: spacing.xs,
    maxHeight: 260,
    backgroundColor: colors.void.base,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border.hairline,
    padding: spacing.sm,
  },
  promptText: {
    fontFamily: fontFamily.monoRegular,
    fontSize: 11,
    lineHeight: 16,
    color: colors.text.secondary,
  },
  success: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  successText: {
    flex: 1,
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.primary,
  },
});
