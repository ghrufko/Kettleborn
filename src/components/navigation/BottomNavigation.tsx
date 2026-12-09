import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import { getLayoutClass } from '../../utils/responsiveLayout';

type IoniconName = keyof typeof Ionicons.glyphMap;

const TAB_ICONS: Record<string, IoniconName> = {
  HuntTab: 'flame',
  TimerTab: 'timer',
  ChronicleTab: 'stats-chart',
  HunterTab: 'person',
  ForgeTab: 'hammer',
};

const TAB_LABELS: Record<string, string> = {
  HuntTab: 'Hunt',
  TimerTab: 'Timer',
  ChronicleTab: 'Chronicle',
  HunterTab: 'Hunter',
  ForgeTab: 'Forge',
};

export function BottomNavigation({ state, descriptors, navigation }: BottomTabBarProps) {
  // Root cause of "tab bar still visible during Active Hunt": this is a
  // *custom* tabBar render prop (passed via MainTabs.tsx's `tabBar={...}`),
  // and React Navigation's bottom-tabs only auto-hides the bar for
  // `tabBarStyle: { display: 'none' }` when using its own default tab bar
  // renderer. A custom tabBar must check the focused route's options
  // itself. ActiveHuntScreen already calls
  // `navigation.getParent()?.setOptions({ tabBarStyle: { display: 'none' } })`
  // on focus (and clears it on blur) — that half of the wiring was already
  // correct, this component just never read it. StyleSheet.flatten handles
  // both object and array style values safely.
  const { width, height } = useWindowDimensions();
  const isNarrow = width < 360;
  // Desktop Support: MainTabs puts the bar on the left on a desktop
  // window (tabBarPosition 'left'); the same tabs then render as a
  // vertical rail. Same icons, labels, order and active marker.
  const isRail = getLayoutClass(width, height) === 'desktop';
  const focusedOptions = descriptors[state.routes[state.index].key].options;
  // tabBarStyle's declared type includes Animated-interpolated variants
  // that don't apply here in practice (this app only ever sets a plain
  // { display: 'none' } object, in ActiveHuntScreen) — cast is just to
  // satisfy that broader type, not a behavior change.
  const flatTabBarStyle = StyleSheet.flatten(focusedOptions.tabBarStyle as ViewStyle | undefined);
  if (flatTabBarStyle?.display === 'none') {
    return null;
  }

  return (
    <SafeAreaView edges={isRail ? ['left', 'top', 'bottom'] : ['bottom']} style={isRail ? styles.railSafeArea : styles.safeArea}>
      <View style={isRail ? styles.rail : styles.row}>
        {state.routes.map((route, index) => {
          const isActive = state.index === index;
          const iconName = TAB_ICONS[route.name] ?? 'ellipse';
          const label = TAB_LABELS[route.name] ?? route.name;

          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!isActive && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          };

          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              accessibilityLabel={label}
              style={(state) => [
                isRail ? styles.railTab : styles.tab,
                // Pointer hover is a hint only; the active marker and
                // label colour are what say which tab is selected.
                isRail && (state as { hovered?: boolean }).hovered && !isActive && styles.railTabHovered,
              ]}
            >
              <Ionicons
                name={iconName}
                size={22}
                color={isActive ? colors.ember.base : colors.text.muted}
              />
              <Text style={[styles.label, isNarrow && styles.labelNarrow, isActive && styles.labelActive]} numberOfLines={1}>
                {label}
              </Text>
              {isActive ? <View style={isRail ? styles.railActiveIndicator : styles.activeIndicator} /> : null}
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: colors.void.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border.hairline,
  },
  row: {
    flexDirection: 'row',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xs,
    gap: 4,
  },
  // Inactive tabs read in the muted text tone, not steel: steel on the
  // bar's surface was under 2:1 contrast, so "Timer"/"Chronicle" were
  // barely legible. Below 360pt a fifth of the screen is too narrow for
  // "Chronicle" at 11px, so the labels drop to 10px with no tracking.
  label: {
    fontFamily: fontFamily.displayRegular,
    fontSize: 11,
    letterSpacing: 0.4,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  labelNarrow: {
    fontSize: 10,
    letterSpacing: 0,
  },
  labelActive: {
    color: colors.text.primary,
  },
  activeIndicator: {
    position: 'absolute',
    top: -1,
    width: 24,
    height: 2,
    borderRadius: 1,
    backgroundColor: colors.ember.base,
  },
  // Desktop rail: the bottom bar's surface and hairline, turned on its side.
  railSafeArea: {
    width: 104,
    backgroundColor: colors.void.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border.hairline,
  },
  rail: {
    flex: 1,
    paddingTop: spacing.lg,
    gap: spacing.xs,
  },
  railTab: {
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginHorizontal: spacing.xs,
    borderRadius: 10,
  },
  railTabHovered: {
    backgroundColor: colors.charcoal.base,
  },
  railActiveIndicator: {
    position: 'absolute',
    left: -spacing.xs,
    top: 18,
    bottom: 18,
    width: 2,
    borderRadius: 1,
    backgroundColor: colors.ember.base,
  },
});
