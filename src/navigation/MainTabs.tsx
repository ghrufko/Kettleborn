import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { MainTabsParamList } from './types';
import { HuntStack } from './HuntStack';
import { TimerStack } from './TimerStack';
import { ChronicleStack } from './ChronicleStack';
import { HunterStack } from './HunterStack';
import { ForgeStack } from './ForgeStack';
import { BottomNavigation } from '../components/navigation/BottomNavigation';
import { useResponsiveLayout } from '../utils/useResponsiveLayout';

const Tab = createBottomTabNavigator<MainTabsParamList>();

export function MainTabs() {
  // Desktop Support: on a landscape laptop window the same five tabs move
  // to a rail on the left — vertical space is the scarce dimension there,
  // horizontal space is not. Phones and tablets keep the bottom bar.
  const { isDesktop } = useResponsiveLayout();
  return (
    <Tab.Navigator
      screenOptions={{ headerShown: false, tabBarPosition: isDesktop ? 'left' : 'bottom' }}
      tabBar={(props) => <BottomNavigation {...props} />}
    >
      <Tab.Screen name="HuntTab" component={HuntStack} />
      <Tab.Screen name="TimerTab" component={TimerStack} />
      <Tab.Screen name="ChronicleTab" component={ChronicleStack} />
      <Tab.Screen name="HunterTab" component={HunterStack} />
      <Tab.Screen name="ForgeTab" component={ForgeStack} />
    </Tab.Navigator>
  );
}
