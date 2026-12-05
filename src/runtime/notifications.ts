import * as Notifications from 'expo-notifications';
import { AppState } from 'react-native';
import { Chat, Message } from '../core/types';
import type { Messenger } from '../core/messenger';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: AppState.currentState !== 'active',
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function ensureNotificationPermission() {
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  const r = await Notifications.requestPermissionsAsync();
  return r.granted;
}

export async function showMessageNotification(m: Messenger, chat: Chat, msg: Message) {
  if (AppState.currentState === 'active') return;
  const who = m.displayName(msg.from);
  const body = msg.kind === 'image' ? '📷 Фото' : msg.text ?? '';
  await Notifications.scheduleNotificationAsync({
    content: {
      title: chat.kind === 'group' ? chat.title : who,
      body: chat.kind === 'group' ? `${who}: ${body}` : body,
      data: { chatId: chat.id },
    },
    trigger: null,
  }).catch(() => {});
}
