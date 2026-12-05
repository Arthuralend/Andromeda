import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { getEngine, useEngineVersion } from '../runtime/engine';
import { Avatar, Row } from '../ui/components';
import { C } from '../ui/theme';

export default function NewChat() {
  useEngineVersion();
  const m = getEngine()!;
  const contacts = [...m.contacts.values()].filter((c) => !c.hidden && !c.blocked).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <FlatList
      style={{ backgroundColor: '#fff' }}
      data={contacts}
      keyExtractor={(c) => c.id}
      ListHeaderComponent={
        <View>
          <Row icon="people" title="Новая группа" onPress={() => router.replace('/new-group')} />
          <Row icon="person-add" title="Новый контакт" subtitle="По ID или ссылке-приглашению" onPress={() => router.replace('/add-contact')} />
          <Row icon="qr-code" title="Сканировать QR-код" onPress={() => router.replace('/scan')} />
          <Row icon="share-social" title="Мой QR-код и ID" subtitle="Покажите его другу, чтобы он вас добавил" onPress={() => router.replace('/my-qr')} />
          <Text style={styles.section}>Контакты в Andromeda</Text>
        </View>
      }
      renderItem={({ item }) => (
        <Pressable
          style={styles.row}
          onPress={() => {
            m.addContact(item.id);
            router.replace({ pathname: '/chat/[id]', params: { id: item.id } });
          }}
        >
          <Avatar id={item.id} name={item.name} size={44} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.sub} numberOfLines={1}>
              {item.theirName && item.theirName !== item.name ? '~' + item.theirName : item.id}
            </Text>
          </View>
        </Pressable>
      )}
      ListEmptyComponent={<Text style={styles.empty}>Контактов пока нет</Text>}
    />
  );
}

const styles = StyleSheet.create({
  section: { color: C.sub, fontSize: 14, paddingHorizontal: 16, paddingTop: 18, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 10 },
  name: { fontSize: 16.5, color: C.text, fontWeight: '500' },
  sub: { fontSize: 13, color: C.sub },
  empty: { color: C.sub, textAlign: 'center', padding: 24 },
});
