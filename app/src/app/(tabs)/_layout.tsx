import { Tabs } from 'expo-router/js-tabs'
import { TabBar } from '../../components/TabBar'

export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Launches' }} />
      <Tabs.Screen name="sniper" options={{ title: 'Sniper Board' }} />
      <Tabs.Screen name="create" options={{ title: 'Create' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  )
}
