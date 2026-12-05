import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { startEngine } from '../runtime/engine';
import { registerBackgroundSync } from '../runtime/background';
import { ensureNotificationPermission } from '../runtime/notifications';
import { Button } from '../ui/components';
import { C } from '../ui/theme';

export default function Welcome() {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState<string | null>(null);

  const go = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await startEngine(name.trim(), restore?.trim() || undefined);
    } catch (e) {
      setBusy(false);
      return Alert.alert('Ошибка', (e as Error).message);
    }
    registerBackgroundSync();
    ensureNotificationPermission();
    router.replace('/');
  };

  return (
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.logo}>
        <Ionicons name="planet" size={88} color="#fff" />
      </View>
      <Text style={styles.title}>Добро пожаловать в Andromeda</Text>
      <Text style={styles.sub}>
        Мессенджер без серверов. Сообщения шифруются на вашем устройстве и передаются через сеть BitTorrent DHT напрямую
        собеседнику. Никаких номеров телефонов — ваш аккаунт это ключ, который хранится только на этом телефоне.
      </Text>
      <TextInput
        style={styles.input}
        placeholder="Ваше имя"
        value={name}
        onChangeText={setName}
        maxLength={40}
        autoFocus
        onSubmitEditing={go}
      />
      {restore !== null && (
        <TextInput
          style={[styles.input, { fontSize: 13 }]}
          placeholder="Ключ восстановления (из Настроек старого устройства)"
          value={restore}
          onChangeText={setRestore}
          autoCapitalize="none"
          autoCorrect={false}
        />
      )}
      {busy ? <ActivityIndicator color={C.accent} size="large" /> : <Button title="Начать" onPress={go} disabled={!name.trim()} />}
      {restore === null && (
        <Text style={styles.link} onPress={() => setRestore('')}>
          Восстановить аккаунт из ключа
        </Text>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', padding: 28, gap: 18 },
  logo: { width: 150, height: 150, borderRadius: 75, backgroundColor: C.header, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 23, fontWeight: '600', color: C.text, textAlign: 'center' },
  sub: { fontSize: 14.5, color: C.sub, textAlign: 'center', lineHeight: 20 },
  link: { color: C.accentDark, fontSize: 14.5, marginTop: 6 },
  input: { alignSelf: 'stretch', borderBottomWidth: 2, borderBottomColor: C.accent, fontSize: 18, paddingVertical: 8, textAlign: 'center' },
});
