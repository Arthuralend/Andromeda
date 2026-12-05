import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { getEngine, hasAccount, startEngine } from '../runtime/engine';
import { registerBackgroundSync } from '../runtime/background';
import { C } from '../ui/theme';

export default function RootLayout() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      if (await hasAccount()) {
        await startEngine().catch(() => {});
        registerBackgroundSync();
      }
      setReady(true);
    })();
    const sub = AppState.addEventListener('change', (s) => {
      const m = getEngine();
      if (!m) return;
      // Mobile OSes kill sockets of backgrounded apps: close cleanly, reopen on return.
      if (s === 'active') m.start();
      else if (s === 'background') m.stop();
      else m.flushSave();
    });
    const tap = Notifications.addNotificationResponseReceivedListener((r) => {
      const chatId = r.notification.request.content.data?.chatId;
      if (typeof chatId === 'string') router.push({ pathname: '/chat/[id]', params: { id: chatId } });
    });
    return () => {
      sub.remove();
      tap.remove();
    };
  }, []);

  if (!ready) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.header }}>
        <ActivityIndicator color="#fff" size="large" />
      </View>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: C.header },
          headerTintColor: C.headerText,
          headerTitleStyle: { fontWeight: '600' },
          contentStyle: { backgroundColor: '#fff' },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Andromeda' }} />
        <Stack.Screen name="welcome" options={{ headerShown: false }} />
        <Stack.Screen name="chat/[id]" options={{ title: '' }} />
        <Stack.Screen name="new-chat" options={{ title: 'Выбрать контакт' }} />
        <Stack.Screen name="add-contact" options={{ title: 'Новый контакт' }} />
        <Stack.Screen name="scan" options={{ title: 'Сканировать QR-код' }} />
        <Stack.Screen name="new-group" options={{ title: 'Новая группа' }} />
        <Stack.Screen name="settings" options={{ title: 'Настройки' }} />
        <Stack.Screen name="my-qr" options={{ title: 'QR-код' }} />
        <Stack.Screen name="info/[id]" options={{ title: 'Данные' }} />
        <Stack.Screen name="add/[id]" options={{ title: 'Добавление' }} />
      </Stack>
    </>
  );
}
