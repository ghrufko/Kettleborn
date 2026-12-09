import React from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Image } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { HuntStackParamList } from '../../navigation/types';
import { Header, GlassCard } from '../../components/core';
import { ProgressBar } from '../../components/progress';
import { contentEngine } from '../../../engines/content';
import { getCampaignState, isCampaignComplete } from '../../utils/campaignState';
import { getTerritoryArt, TERRITORY_ACCENT } from '../../constants/territoryArt';
import { useAppStore } from '../../store';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import { useResponsiveLayout } from '../../utils/useResponsiveLayout';

type Props = NativeStackScreenProps<HuntStackParamList, 'Hunt'>;

const STATE_LABEL: Record<string, string> = {
  completed: 'Completed',
  available: 'Available',
  locked: 'Locked',
};

/**
 * Territory Selection (redesign, was a small-badge campaign list): the
 * Hunt tab's root screen. The three territories are explicitly
 * non-linear (see campaignState.ts and every content campaign's
 * unlockRequiresCampaignId: null) — this screen never implies one must
 * be finished before another; 'locked' is only reachable if a future
 * campaign is deliberately given a real unlock requirement, and even
 * then the UI below still renders it as a full panel (dimmed), never
 * hidden. Still enters the exact same 'WorldMap' route with the same
 * campaignId param as before — the Territory Hub on the other end is
 * the only thing that changed shape.
 */
export function HuntScreen({ navigation }: Props) {
  const monsterProgress = useAppStore((state) => state.monsterProgress);
  const campaigns = contentEngine.getAllCampaigns();
  // Desktop Support: the three territories sit side by side as taller
  // tiles on a desktop window; phones keep the stacked list.
  const { isDesktop, frame, height } = useResponsiveLayout();
  // Tile art grows with the window so the row fills a tall screen too.
  const desktopHeroHeight = Math.max(HERO_HEIGHT_DESKTOP, Math.min(520, height - 380));

  return (
    <View style={styles.container}>
      <Header
        title="Territories"
        rightIcon="book-outline"
        rightAccessibilityLabel="Exercise Library"
        onRightPress={() => navigation.navigate('ExerciseLibrary')}
      />
      <ScrollView contentContainerStyle={[styles.list, frame('wide'), isDesktop && styles.listGrid]}>
        {campaigns.map((campaign) => {
          const state = getCampaignState(campaigns, campaign.id, monsterProgress);
          const isLocked = state === 'locked';
          const defeatedCount = campaign.monsterIds.filter(
            (monsterId) => monsterProgress[monsterId]?.defeated
          ).length;
          const totalCount = campaign.monsterIds.length;
          const accentColor = TERRITORY_ACCENT[campaign.id] ?? colors.steel;
          const heroSource = getTerritoryArt(campaign.heroImageAsset);

          return (
            <Pressable
              key={campaign.id}
              disabled={isLocked}
              onPress={() => navigation.navigate('WorldMap', { campaignId: campaign.id })}
              style={({ pressed }) => [isDesktop && styles.gridItem, pressed && !isLocked && styles.pressed]}
            >
              <GlassCard
                padded={false}
                style={[styles.card, { borderColor: `${accentColor}66` }]}
              >
                {/* Hero panel: real artwork if one is ever added under this
                    campaign's heroImageAsset key (see territoryArt.ts),
                    otherwise a flat accent-tinted panel — plain Views only,
                    no gradient library, matching how AppBackground's own
                    atmosphere layer is built. Either way a solid dark scrim
                    sits at the bottom so the name/tagline stay readable
                    regardless of what's behind them. */}
                <View style={[styles.hero, isDesktop && { height: desktopHeroHeight }, { backgroundColor: `${accentColor}22` }]}>
                  {heroSource ? (
                    <Image source={heroSource} style={styles.heroImage} resizeMode="cover" />
                  ) : null}
                  <View style={[styles.heroBorder, { borderColor: `${accentColor}55` }]} />
                  <View style={[styles.heroScrim, isDesktop && { height: Math.round(desktopHeroHeight * 0.36) }]} />
                  <View style={styles.heroTextWrap}>
                    <Text style={[styles.territoryName, isLocked && styles.dimmed]}>{campaign.name}</Text>
                    {!isLocked && campaign.id !== 'main-campaign' ? (
                      <Text style={styles.tagline} numberOfLines={2}>{campaign.tagline}</Text>
                    ) : null}
                  </View>
                  {isLocked ? (
                    <View style={styles.lockBadge}>
                      <Ionicons name="lock-closed" size={16} color={colors.text.muted} />
                    </View>
                  ) : null}
                </View>

                <View style={styles.body}>
                  {!isLocked ? (
                    <>
                      <View style={styles.enterTerritoryRow}>
                        <Text style={[styles.enterTerritoryLabel, { color: accentColor }]}>Enter Territory</Text>
                        <Ionicons name="arrow-forward" size={15} color={accentColor} />
                      </View>
                      <View style={styles.progressBlock}>
                        {state === 'completed' ? (
                          <Text style={[styles.stateLabel, { color: accentColor }]}>
                            {STATE_LABEL[state]}
                          </Text>
                        ) : null}
                        <ProgressBar
                          progress={totalCount > 0 ? defeatedCount / totalCount : 0}
                          fillColor={colors.gold}
                          style={styles.progressBar}
                        />
                        <Text style={styles.progressLabel}>
                          {defeatedCount} / {totalCount} Monsters Defeated
                        </Text>
                      </View>
                      {isCampaignComplete(campaign, monsterProgress) && campaign.id !== 'main-campaign' ? (
                        <Text style={styles.completionMessage}>{campaign.completionText}</Text>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <Text style={[styles.stateLabel, { color: colors.steel }]}>
                        {STATE_LABEL[state]}
                      </Text>
                      <Text style={styles.lockedHint}>This territory isn't open yet.</Text>
                    </>
                  )}
                </View>
              </GlassCard>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const HERO_HEIGHT = 150;
const HERO_HEIGHT_DESKTOP = 280;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.void.base,
  },
  list: {
    padding: spacing.md,
    // Bottom-nav clearance fix — see WorldMapScreen.tsx's identical
    // comment; same under-padded outlier, same fix, matching the
    // spacing.xxl convention Chronicle/Hunter/Hunt Overview already use.
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  pressed: {
    opacity: 0.85,
  },
  listGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingTop: spacing.lg,
  },
  gridItem: {
    flex: 1,
    minWidth: 0,
  },
  card: {
    width: '100%',
    overflow: 'hidden',
    borderWidth: 1,
    shadowColor: colors.bronze.base,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  hero: {
    width: '100%',
    height: HERO_HEIGHT,
    justifyContent: 'flex-end',
  },
  heroImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  heroBorder: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: 1,
  },
  heroScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: HERO_HEIGHT * 0.44,
    backgroundColor: 'rgba(10, 9, 8, 0.78)',
  },
  heroTextWrap: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: spacing.sm,
    height: 64,
    justifyContent: 'flex-end',
  },
  lockBadge: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(10, 9, 8, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    backgroundColor: colors.void.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border.hairline,
  },
  enterTerritoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
    marginBottom: spacing.xxs,
  },
  enterTerritoryLabel: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
  },
  progressBlock: {
    gap: 0,
  },
  territoryName: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 28,
    lineHeight: 28,
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 2,
  },
  dimmed: {
    color: colors.steel,
  },
  tagline: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 32,
    lineHeight: 16,
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    fontStyle: 'italic',
    color: colors.text.secondary,
    marginTop: 2,
  },
  completionMessage: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.gold,
    marginTop: spacing.xs,
    fontStyle: 'italic',
  },
  stateLabel: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 2,
  },
  progressBar: {
    marginTop: 4,
  },
  progressLabel: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    marginTop: 3,
    textAlign: 'right',
  },
  lockedHint: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    marginTop: spacing.sm,
  },
});
