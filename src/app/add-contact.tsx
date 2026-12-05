import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { getEngine } from '../runtime/engine';
import { Button } from '../ui/components';
import { C } from '../ui/theme';

export default function AddContact() {
  const params = useLocalSearchParams<{ id?: string; n?: string }>();
  const [id, setId] = useState(params.id ?? '');
  const [name, setName] = useState(params.n ?? '');
  const m = getEngine()!;

  const add = () => {
    try {
      const chatId = m.addContact(id.trim(), name);
      router.replace({ pathname: '/chat/[id]', params: { id: chatId } });
    } catch (e) {
      Alert.alert('Не получилось', (e as Error).message);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: '#fff' }} contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
      <Text style={styles.label}>Имя</Text>
      <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Как подписать контакт" maxLength={40} />
      <Text style={styles.label}>ID Andromeda или ссылка-приглашение</Text>
      <View style={styles.idRow}>
        <TextInput
          style={[styles.input, { flex: 1 }]}
          value={id}
          onChangeText={setId}
          placeholder="andromeda://add/…"
          autoCapitalize="none"
          autoCorrect={false}
          multiline
        />
        <Ionicons name="clipboard-outline" size={24} color={C.accentDark} onPress={async () => setId(await Clipboard.getStringAsync())} />
        <Ionicons name="qr-code-outline" size={24} color={C.accentDark} onPress={() => router.replace('/scan')} />
      </View>
      <Text style={styles.hint}>
        В Andromeda нет номеров телефонов и серверов. Каждый пользователь — это публичный ключ. Попросите друга показать QR-код
        (Настройки → QR-код) или прислать ссылку.
      </Text>
      <Button title="Добавить и написать" onPress={add} disabled={!id.trim()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 10 },
  label: { color: C.accentDark, fontSize: 13.5, fontWeight: '600', marginTop: 8 },
  input: { borderBottomWidth: 1.5, borderBottomColor: C.accent, fontSize: 16, paddingVertical: 6 },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  hint: { color: C.sub, fontSize: 13.5, lineHeight: 19, marginVertical: 14 },
});
