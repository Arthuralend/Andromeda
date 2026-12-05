import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Redirect, Stack, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { getEngine, useEngineVersion, useTicker } from '../runtime/engine';
import { Avatar, Fab, Ticks } from '../ui/components';
import { C, listTime } from '../ui/theme';
import type { Chat } from '../core/types';

export default function Chats() {
  useEngineVersion();
  useTicker(30_000);
  const m = getEngine();
  const [search, setSearch] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread' | 'groups'>('all');

  const chats = m ? m.chatList() : [];
  const list = useMemo(() => {
    let l = chats;
    if (filter === 'unread') l = l.filter((c) => c.unread > 0);
    if (filter === 'groups') l = l.filter((c) => c.kind === 'group');
    if (search) l = l.filter((c) => c.title.toLowerCase().includes(search.toLowerCase()));
    return l;
  }, [chats, filter, search]);

  if (!m) return <Redirect href="/welcome" />;
  const stats = m.stats();

  return (
    <View style={{ flex: 1, backgroundColor: '#fff' }}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: 22, paddingRight: 6 }}>
              <Ionicons name="qr-code-outline" size={22} color="#fff" onPress={() => router.push('/scan')} />
              <Ionicons name="search" size={22} color="#fff" onPress={() => setSearch(search === null ? '' : null)} />
              <Ionicons name="settings-outline" size={22} color="#fff" onPress={() => router.push('/settings')} />
            </View>
          ),
        }}
      />
      {search !== null && (
        <View style={styles.searchWrap}>
          <Ionicons name="search" size={18} color={C.sub} />
          <TextInput style={styles.search} placeholder="Поиск…" value={search} onChangeText={setSearch} autoFocus />
        </View>
      )}
      <View style={styles.chips}>
        {(
          [
            ['all', 'Все'],
            ['unread', 'Непрочитанное'],
            ['groups', 'Группы'],
          ] as const
        ).map(([k, t]) => (
          <Pressable key={k} onPress={() => setFilter(k)} style={[styles.chip, filter === k && styles.chipOn]}>
            <Text style={[styles.chipText, filter === k && { color: C.accentDark }]}>{t}</Text>
          </Pressable>
        ))}
      </View>
      {stats.nodes < 8 && (
        <View style={styles.banner}>
          <Ionicons name="cloud-offline-outline" size={16} color={C.sub} />
          <Text style={styles.bannerText}>Подключение к сети DHT… ({stats.nodes} узлов)</Text>
        </View>
      )}
      <FlatList
        data={list}
        keyExtractor={(c) => c.id}
        renderItem={({ item }) => <ChatRow chat={item} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="planet-outline" size={64} color={C.divider} />
            <Text style={styles.emptyText}>
              Пока нет чатов. Нажмите на кнопку ниже, чтобы добавить контакт по QR-коду или ID.
            </Text>
          </View>
        }
        contentContainerStyle={{ paddingBottom: 100 }}
      />
      <Fab icon="chatbubble-ellipses" onPress={() => router.push('/new-chat')} />
    </View>
  );
}

function ChatRow({ chat }: { chat: Chat }) {
  const m = getEngine()!;
  const p = chat.kind === 'direct' ? m.presence(chat.id) : null;
  const last = chat.last;
  let preview = last?.text ?? '';
  if (p?.typing) preview = 'печатает…';
  else if (chat.kind === 'group' && last && last.from !== 'system') preview = `${m.displayName(last.from)}: ${preview}`;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/chat/[id]', params: { id: chat.id } })}
      android_ripple={{ color: '#0000000d' }}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: '#0000000a' }]}
    >
      <View>
        <Avatar id={chat.id} name={chat.title} group={chat.kind === 'group'} />
        {p?.online && <View style={styles.onlineDot} />}
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.title} numberOfLines={1}>
            {chat.title}
          </Text>
          <Text style={[styles.time, chat.unread > 0 && { color: C.unread }]}>{last ? listTime(last.ts) : ''}</Text>
        </View>
        <View style={styles.rowTop}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, gap: 3 }}>
            {last?.from === 'me' && !p?.typing && <Ticks status={last.status} />}
            <Text style={[styles.preview, p?.typing && { color: C.accent }]} numberOfLines={1}>
              {chat.request ? '✉️ Новый контакт хочет написать вам' : preview}
            </Text>
          </View>
          {chat.unread > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{chat.unread}</Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 10, gap: 14, alignItems: 'center' },
  rowBody: { flex: 1, gap: 3, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.divider, paddingBottom: 10 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 17, fontWeight: '600', color: C.text, flex: 1 },
  time: { fontSize: 12, color: C.sub },
  preview: { fontSize: 14.5, color: C.sub, flex: 1 },
  badge: { minWidth: 21, height: 21, borderRadius: 11, backgroundColor: C.unread, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  onlineDot: { position: 'absolute', right: 1, bottom: 1, width: 13, height: 13, borderRadius: 7, backgroundColor: C.accent, borderWidth: 2, borderColor: '#fff' },
  chips: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 10 },
  chip: { backgroundColor: '#F0F2F5', borderRadius: 16, paddingHorizontal: 13, paddingVertical: 6 },
  chipOn: { backgroundColor: '#D8FDD2' },
  chipText: { color: C.sub, fontSize: 14 },
  searchWrap: { flexDirection: 'row', alignItems: 'center', margin: 10, marginBottom: 0, backgroundColor: '#F0F2F5', borderRadius: 22, paddingHorizontal: 14, gap: 8 },
  search: { flex: 1, paddingVertical: 9, fontSize: 16 },
  banner: { flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 16, paddingBottom: 6 },
  bannerText: { color: C.sub, fontSize: 13 },
  empty: { alignItems: 'center', padding: 40, gap: 14 },
  emptyText: { color: C.sub, textAlign: 'center', fontSize: 15, lineHeight: 21 },
});
