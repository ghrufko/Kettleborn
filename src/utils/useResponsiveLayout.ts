import { useMemo } from 'react';
import { Platform, useWindowDimensions, ViewStyle } from 'react-native';
import { ContentWidthKind, LayoutClass, getContentMaxWidth, getLayoutClass } from './responsiveLayout';

export interface ResponsiveLayout {
  width: number;
  height: number;
  layout: LayoutClass;
  isDesktop: boolean;
  /** Wider than a phone (tablet or desktop). */
  isWide: boolean;
  isWeb: boolean;
  /**
   * Style for a content column: full width on phones (an empty object, so
   * phone layouts are untouched), centred and capped on wider windows.
   */
  frame: (kind: ContentWidthKind) => ViewStyle;
}

const EMPTY: ViewStyle = {};

/** React wrapper around responsiveLayout.ts — re-renders on window resize. */
export function useResponsiveLayout(): ResponsiveLayout {
  const { width, height } = useWindowDimensions();
  return useMemo(() => {
    const layout = getLayoutClass(width, height);
    return {
      width,
      height,
      layout,
      isDesktop: layout === 'desktop',
      isWide: layout !== 'phone',
      isWeb: Platform.OS === 'web',
      frame: (kind: ContentWidthKind) => {
        const maxWidth = getContentMaxWidth(layout, kind);
        return maxWidth === null ? EMPTY : { width: '100%', maxWidth, alignSelf: 'center' };
      },
    };
  }, [width, height]);
}
