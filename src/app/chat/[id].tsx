import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
    KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as Haptics from 'expo-haptics';
import { Buffer } from 'buffer';
import { getEngine, useEngineVersion, useTicker } from '../../runtime/engine';
import { Avatar, Ticks } from '../../ui/components';
import { C, avatarColor, dayLabel, hhmm, lastSeenText } from '../../ui/theme';
import type { Message } from '../../core/types';

type Item = { type: 'msg'; m: Message } | { type: 'day'; key: string; label: string };

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ver = useEngineVersion();
  useTicker(15_000);
  const m = getEngine();
  const chat = m?.chats.get(id);
  const [msgs, setMsgs] = useState<Message[] | null>(m?.cachedMessages(id) ?? null);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<Message | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [sendingImg, setSendingImg] = useState(false);
  const lastTyping = useRef(0);

  useEffect(() => {
    if (!m) return;
    m.messages(id).then((l) => setMsgs(l));
    m.setActiveChat(id);
    return () => m.setActiveChat(null);
  }, [id, m]);

  const raw = m?.cachedMessages(id) ?? msgs ?? [];
  const items = useMemo(() => {
    const out: Item[] = [];
    let day = '';
    for (const msg of raw) {
      const d = new Date(msg.ts).toDateString();
      if (d !== day) {
        day = d;
        out.push({ type: 'day', key: 'day' + d, label: dayLabel(msg.ts) });
      }
      out.push({ type: 'msg', m: msg });
    }
    return out.reverse();
  }, [raw, ver]);

  if (!m || !chat) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: C.sub }}>Чат не найден</Text>
      </View>
    );
  }

  const isGroup = chat.kind === 'group';
  const p = isGroup ? null : m.presence(id);
  const subtitle = isGroup
    ? (chat.members ?? []).map((x) => m.displayName(x)).join(', ')
    : lastSeenText(p!);

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    const rp = reply?.id;
    setReply(null);
    try {
      await m.sendText(id, t, rp);
    } catch (e) {
      Alert.alert('Не отправлено', String((e as Error).message));
    }
  };

  const onChangeText = (t: string) => {
    setText(t);
    if (Date.now() - lastTyping.current > 3000) {
      lastTyping.current = Date.now();
      m.typing(id);
    }
  };

  const pickImage = async (camera: boolean) => {
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
    const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled || !res.assets?.[0]) return;
    setSendingImg(true);
    try {
      const ref = await ImageManipulator.manipulate(res.assets[0].uri, { maxWidth: 960, maxHeight: 960 }).renderAsync();
      const out = await ref.saveAsync({ compress: 0.5, format: SaveFormat.JPEG, base64: true });
      const bytes = Buffer.from(out.base64 ?? '', 'base64');
      m.sendImage(id, bytes, out.width, out.height).catch((e) => Alert.alert('Ошибка', String(e?.message ?? e)));
    } finally {
      setSendingImg(false);
    }
  };

  const attach = () =>
    Alert.alert('Отправить фото', undefined, [
      { text: 'Камера', onPress: () => pickImage(true) },
      { text: 'Галерея', onPress: () => pickImage(false) },
      { text: 'Отмена', style: 'cancel' },
    ]);

  const byId = new Map(raw.map((x) => [x.id, x]));

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <Pressable style={styles.head} onPress={() => router.push({ pathname: '/info/[id]', params: { id } })}>
              <Avatar id={id} name={chat.title} size={38} group={isGroup} />
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.headTitle} numberOfLines={1}>
                  {chat.title}
                </Text>
                <Text style={styles.headSub} numberOfLines={1}>
                  {subtitle}
                </Text>
              </View>
            </Pressable>
          ),
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 0}>
        <View style={{ flex: 1, backgroundColor: C.chatBg }}>
          {chat.request && (
            <View style={styles.request}>
              <Text style={styles.requestText}>
                {chat.title} нет в ваших контактах. Это сообщение пришло через «дверной звонок» в DHT.
              </Text>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <Pressable
                  style={[styles.reqBtn, { borderColor: C.danger }]}
                  onPress={() => {
                    m.block(id);
                    router.back();
                  }}
                >
                  <Text style={{ color: C.danger, fontWeight: '600' }}>Заблокировать</Text>
                </Pressable>
                <Pressable style={[styles.reqBtn, { borderColor: C.accent }]} onPress={() => m.acceptRequest(id)}>
                  <Text style={{ color: C.accentDark, fontWeight: '600' }}>Добавить</Text>
                </Pressable>
              </View>
            </View>
          )}
          {msgs === null ? (
            <ActivityIndicator style={{ marginTop: 40 }} color={C.accent} />
          ) : (
            <FlatList
              inverted
              data={items}
              keyExtractor={(it) => (it.type === 'day' ? it.key : it.m.from + it.m.id)}
              contentContainerStyle={{ paddingVertical: 8 }}
              ListFooterComponent={
                <View style={styles.e2e}>
                  <Ionicons name="lock-closed" size={12} color="#54656F" />
                  <Text style={styles.e2eText}>
                    Сообщения защищены сквозным шифрованием и передаются без серверов через BitTorrent DHT.
                  </Text>
                </View>
              }
              renderItem={({ item, index }) => {
                if (item.type === 'day')
                  return (
                    <View style={styles.dayWrap}>
                      <Text style={styles.day}>{item.label}</Text>
                    </View>
                  );
                const prev = items[index + 1];
                const first = !prev || prev.type === 'day' || prev.m.from !== item.m.from;
                return (
                  <Bubble
                    msg={item.m}
                    first={first}
                    group={isGroup}
                    quoted={item.m.replyTo ? byId.get(item.m.replyTo) : undefined}
                    onReply={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setReply(item.m);
                    }}
                    onOpenImage={setViewer}
                  />
                );
              }}
            />
          )}
          {chat.left ? (
            <View style={styles.leftBar}>
              <Text style={{ color: C.sub }}>Вы больше не участник этой группы</Text>
            </View>
          ) : (
            <View>
              {reply && (
                <View style={styles.replyBar}>
                  <View style={styles.replyLine} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: C.accentDark, fontWeight: '600' }}>{reply.from === 'me' ? 'Вы' : m.displayName(reply.from)}</Text>
                    <Text numberOfLines={1} style={{ color: C.sub }}>
                      {reply.kind === 'image' ? '📷 Фото' : reply.text}
                    </Text>
                  </View>
                  <Ionicons name="close" size={22} color={C.sub} onPress={() => setReply(null)} />
                </View>
              )}
              <View style={styles.inputRow}>
                <View style={styles.inputBox}>
                  <TextInput
                    style={styles.input}
                    placeholder="Сообщение"
                    value={text}
                    onChangeText={onChangeText}
                    multiline
                    maxLength={4000}
                  />
                  {sendingImg ? (
                    <ActivityIndicator color={C.sub} />
                  ) : (
                    <Ionicons name="attach" size={24} color={C.sub} onPress={attach} style={{ transform: [{ rotate: '-45deg' }] }} />
                  )}
                  {!text && <Ionicons name="camera" size={23} color={C.sub} onPress={() => pickImage(true)} />}
                </View>
                <Pressable style={styles.sendBtn} onPress={text ? send : attach}>
                  <Ionicons name={text ? 'send' : 'image'} size={21} color="#fff" />
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
      <Modal visible={!!viewer} transparent animationType="fade" onRequestClose={() => setViewer(null)}>
        <Pressable style={styles.viewer} onPress={() => setViewer(null)}>
          {viewer && <Image source={{ uri: viewer }} style={{ width: '100%', height: '80%' }} resizeMode="contain" />}
        </Pressable>
      </Modal>
    </View>
  );
}

function Bubble({
  msg,
  first,
  group,
  quoted,
  onReply,
  onOpenImage,
}: {
  msg: Message;
  first: boolean;
  group: boolean;
  quoted?: Message;
  onReply: () => void;
  onOpenImage: (uri: string) => void;
}) {
  const m = getEngine()!;
  if (msg.kind === 'system')
    return (
      <View style={styles.dayWrap}>
        <Text style={[styles.day, { backgroundColor: C.system }]}>{msg.text}</Text>
      </View>
    );
  const mine = msg.from === 'me';
  const img = msg.image;
  const w = img ? Math.min(240, img.w || 240) : 0;
  const h = img ? Math.max(80, Math.min(320, (w * (img.h || 1)) / (img.w || 1))) : 0;
  return (
    <Pressable
      onLongPress={onReply}
      delayLongPress={250}
      style={[styles.bubbleRow, { justifyContent: mine ? 'flex-end' : 'flex-start', marginTop: first ? 6 : 1 }]}
    >
      <View
        style={[
          styles.bubble,
          mine ? styles.out : styles.in,
          first && (mine ? { borderTopRightRadius: 2 } : { borderTopLeftRadius: 2 }),
          img && { padding: 3 },
        ]}
      >
        {group && !mine && first && (
          <Text style={[styles.sender, { color: avatarColor(msg.from) }]}>{m.displayName(msg.from)}</Text>
        )}
        {quoted && (
          <View style={styles.quote}>
            <Text style={{ color: C.accentDark, fontWeight: '600', fontSize: 13 }}>{quoted.from === 'me' ? 'Вы' : m.displayName(quoted.from)}</Text>
            <Text numberOfLines={2} style={{ color: C.sub, fontSize: 13 }}>
              {quoted.kind === 'image' ? '📷 Фото' : quoted.text}
            </Text>
          </View>
        )}
        {img &&
          (img.uri ? (
            <Pressable onPress={() => onOpenImage(img.uri!)}>
              <Image source={{ uri: img.uri }} style={{ width: w, height: h, borderRadius: 6 }} />
              {img.progress !== undefined && img.progress >= 0 && (
                <View style={styles.imgOverlay}>
                  <ActivityIndicator color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 12 }}>Раздача в DHT {Math.round(img.progress * 100)}%</Text>
                </View>
              )}
            </Pressable>
          ) : (
            <Pressable style={[styles.imgPlaceholder, { width: w, height: h }]} onPress={() => m.retryImage(msg)}>
              {img.progress === -1 || (!m.isTransferring(msg.id) && (img.progress ?? 0) === 0) ? (
                <>
                  <Ionicons name="download-outline" size={30} color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 12 }}>Загрузить из DHT</Text>
                </>
              ) : (
                <>
                  <ActivityIndicator color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 12 }}>{Math.round((img.progress ?? 0) * 100)}%</Text>
                </>
              )}
            </Pressable>
          ))}
        <View style={img ? styles.imgMeta : styles.textWrap}>
          {!!msg.text && <Text style={styles.msgText}>{msg.text}</Text>}
          <View style={[styles.meta, img && !msg.text && styles.metaOnImage]}>
            <Text style={[styles.time, img && !msg.text && { color: '#fff' }]}>{hhmm(msg.ts)}</Text>
            {mine && <Ticks status={msg.status} size={15} />}
          </View>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: Platform.OS === 'ios' ? 0 : -16, maxWidth: 260 },
  headTitle: { color: '#fff', fontSize: 17, fontWeight: '600' },
  headSub: { color: '#E1F3EE', fontSize: 12.5 },
  bubbleRow: { flexDirection: 'row', paddingHorizontal: 10 },
  bubble: { maxWidth: '82%', borderRadius: 9, paddingHorizontal: 8, paddingTop: 5, paddingBottom: 4, elevation: 1, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 1, shadowOffset: { width: 0, height: 1 } },
  out: { backgroundColor: C.bubbleOut },
  in: { backgroundColor: C.bubbleIn },
  sender: { fontSize: 13, fontWeight: '600', marginBottom: 2 },
  textWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'flex-end', columnGap: 8 },
  msgText: { fontSize: 16, color: C.text, lineHeight: 21, flexShrink: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 3, marginLeft: 'auto' },
  metaOnImage: { position: 'absolute', right: 6, bottom: 4, backgroundColor: '#00000055', borderRadius: 8, paddingHorizontal: 5 },
  time: { fontSize: 11, color: C.sub },
  imgMeta: { paddingHorizontal: 5, paddingTop: 3 },
  imgOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#0006', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 6 },
  imgPlaceholder: { backgroundColor: '#8A9AA3', borderRadius: 6, alignItems: 'center', justifyContent: 'center', gap: 6 },
  quote: { backgroundColor: '#0000000c', borderLeftWidth: 4, borderLeftColor: C.accent, borderRadius: 6, padding: 6, marginBottom: 4 },
  dayWrap: { alignItems: 'center', marginVertical: 8, paddingHorizontal: 30 },
  day: { backgroundColor: '#FFFFFFE6', color: '#54656F', fontSize: 12.5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, overflow: 'hidden', textAlign: 'center' },
  e2e: { alignSelf: 'center', flexDirection: 'row', gap: 6, backgroundColor: C.system, margin: 12, padding: 8, borderRadius: 8, maxWidth: 320, alignItems: 'center' },
  e2eText: { color: '#54656F', fontSize: 12, textAlign: 'center', flexShrink: 1 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', padding: 6, gap: 6 },
  inputBox: { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 24, paddingHorizontal: 14, minHeight: 48, gap: 14 },
  input: { flex: 1, fontSize: 17, maxHeight: 130, paddingVertical: 10 },
  sendBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  replyBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', marginHorizontal: 6, marginTop: 4, borderRadius: 12, padding: 8, gap: 8 },
  replyLine: { width: 4, alignSelf: 'stretch', backgroundColor: C.accent, borderRadius: 2 },
  leftBar: { padding: 16, alignItems: 'center', backgroundColor: '#F0F2F5' },
  request: { backgroundColor: '#fff', padding: 14, gap: 10, alignItems: 'center', borderBottomWidth: 1, borderBottomColor: C.divider },
  requestText: { color: C.sub, textAlign: 'center' },
  reqBtn: { borderWidth: 1.5, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 8 },
  viewer: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
});
