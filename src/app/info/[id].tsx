import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, View, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { getEngine, useEngineVersion } from '../../runtime/engine';
import { Avatar, Row } from '../../ui/components';
import { C, lastSeenText } from '../../ui/theme';

export default function Info() {
  const { id } = useLocalSearchParams<{ id: string }>();
  useEngineVersion();
  const m = getEngine()!;
  const chat = m.chats.get(id);
  const contact = m.contact(id);
  const [rename, setRename] = useState<string | null>(null);
  if (!chat) return null;
  const isGroup = chat.kind === 'group';

  return (
    <ScrollView style={{ backgroundColor: '#F0F2F5' }}>
      <View style={styles.top}>
        <Avatar id={id} name={chat.title} size={110} group={isGroup} />
        {rename === null ? (
          <Text style={styles.title} onPress={() => !isGroup && setRename(chat.title)}>
            {chat.title}
          </Text>
        ) : (
          <TextInput
            style={styles.rename}
            value={rename}
            onChangeText={setRename}
            autoFocus
            onSubmitEditing={() => {
              m.renameContact(id, rename);
              setRename(null);
            }}
          />
        )}
        <Text style={styles.sub}>
          {isGroup ? `Группа · ${chat.members?.length ?? 0} участников` : lastSeenText(m.presence(id))}
        </Text>
        {contact?.theirName && contact.theirName !== chat.title && <Text style={styles.sub}>~{contact.theirName}</Text>}
      </View>

      {isGroup ? (
        <View style={styles.card}>
          <Text style={styles.section}>{chat.members?.length} участников</Text>
          {(chat.members ?? []).map((mid) => (
            <Pressable
              key={mid}
              style={styles.member}
              onPress={() => {
                if (mid === m.myId) return;
                m.addContact(mid, m.displayName(mid));
                router.push({ pathname: '/chat/[id]', params: { id: mid } });
              }}
            >
              <Avatar id={mid} name={m.displayName(mid)} size={40} />
              <Text style={{ fontSize: 16, flex: 1 }}>{m.displayName(mid)}</Text>
              {chat.admin === mid && <Text style={styles.admin}>Админ</Text>}
            </Pressable>
          ))}
          {!chat.left && (
            <Row icon="person-add" title="Добавить участников" onPress={() => addMembers(id)} />
          )}
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.section}>ID Andromeda</Text>
          <Text style={styles.id} selectable onPress={() => Clipboard.setStringAsync(id)}>
            {id}
          </Text>
          <Text style={styles.hint}>
            Сверьте этот ID с собеседником при встрече: если совпадает — вы переписываетесь именно с ним, сквозное шифрование
            гарантирует, что больше никто не прочтёт сообщения.
          </Text>
        </View>
      )}

      <View style={styles.card}>
        {!isGroup && (
          <Row
            icon="ban"
            color={C.danger}
            title={contact?.blocked ? 'Разблокировать' : 'Заблокировать'}
            onPress={() => m.block(id, !contact?.blocked)}
          />
        )}
        {isGroup && !chat.left && <Row icon="exit-outline" color={C.danger} title="Выйти из группы" onPress={() => m.leaveGroup(id)} />}
        <Row
          icon="trash-outline"
          color={C.danger}
          title="Удалить чат"
          onPress={() =>
            Alert.alert('Удалить чат?', 'Сообщения удалятся только на этом устройстве.', [
              { text: 'Отмена', style: 'cancel' },
              {
                text: 'Удалить',
                style: 'destructive',
                onPress: async () => {
                  await m.deleteChat(id);
                  router.dismissAll();
                },
              },
            ])
          }
        />
      </View>
    </ScrollView>
  );
}

function addMembers(chatId: string) {
  const m = getEngine()!;
  const chat = m.chats.get(chatId)!;
  const candidates = [...m.contacts.values()].filter((c) => !c.hidden && !c.blocked && !chat.members?.includes(c.id));
  if (!candidates.length) return Alert.alert('Нет контактов для добавления');
  Alert.alert(
    'Добавить участника',
    undefined,
    [
      ...candidates.slice(0, 6).map((c) => ({ text: c.name, onPress: () => m.addGroupMembers(chatId, [c.id]) })),
      { text: 'Отмена', style: 'cancel' as const },
    ],
  );
}

const styles = StyleSheet.create({
  top: { backgroundColor: '#fff', alignItems: 'center', padding: 24, gap: 6, marginBottom: 10 },
  title: { fontSize: 24, color: C.text, marginTop: 10 },
  rename: { fontSize: 22, borderBottomWidth: 2, borderBottomColor: C.accent, minWidth: 200, textAlign: 'center' },
  sub: { color: C.sub, fontSize: 15 },
  card: { backgroundColor: '#fff', marginBottom: 10 },
  section: { color: C.sub, fontSize: 14, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  id: { fontFamily: 'monospace', fontSize: 13, color: C.text, paddingHorizontal: 16 },
  hint: { color: C.sub, fontSize: 13, padding: 16, lineHeight: 18 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 8 },
  admin: { color: C.accentDark, fontSize: 12, borderWidth: 1, borderColor: C.accent, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
});
