import React from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, avatarColor, initials } from './theme';
import type { MsgStatus } from '../core/types';

export function Avatar({ id, name, size = 50, group }: { id: string; name: string; size?: number; group?: boolean }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColor(id) }]}>
      {group ? (
        <Ionicons name="people" size={size * 0.5} color="#fff" />
      ) : (
        <Text style={{ color: '#fff', fontWeight: '600', fontSize: size * 0.38 }}>{initials(name)}</Text>
      )}
    </View>
  );
}

export function Ticks({ status, size = 16, light }: { status?: MsgStatus; size?: number; light?: boolean }) {
  if (!status) return null;
  const grey = light ? '#8696A0' : C.sub;
  switch (status) {
    case 'sending':
      return <Ionicons name="time-outline" size={size - 3} color={grey} />;
    case 'sent':
      return <Ionicons name="checkmark" size={size} color={grey} />;
    case 'delivered':
      return <Ionicons name="checkmark-done" size={size} color={grey} />;
    case 'read':
      return <Ionicons name="checkmark-done" size={size} color={C.tickRead} />;
    case 'failed':
      return <Ionicons name="alert-circle" size={size - 2} color={C.danger} />;
  }
}

export function Row({
  icon,
  title,
  subtitle,
  onPress,
  right,
  color,
  style,
}: {
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle?: string;
  onPress?: () => void;
  right?: React.ReactNode;
  color?: string;
  style?: ViewStyle;
}) {
  return (
    <Pressable onPress={onPress} android_ripple={{ color: '#0000000f' }} style={({ pressed }) => [styles.row, style, pressed && { backgroundColor: '#0000000a' }]}>
      {icon && (
        <View style={[styles.rowIcon, color ? { backgroundColor: color } : null]}>
          <Ionicons name={icon} size={22} color="#fff" />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        {!!subtitle && (
          <Text style={styles.rowSub} numberOfLines={2}>
            {subtitle}
          </Text>
        )}
      </View>
      {right}
    </Pressable>
  );
}

export function Fab({ icon, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.fab, pressed && { opacity: 0.85 }]}>
      <Ionicons name={icon} size={26} color="#fff" />
    </Pressable>
  );
}

export function Button({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.btn, (pressed || disabled) && { opacity: 0.7 }]}>
      <Text style={styles.btnText}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 16, backgroundColor: '#fff' },
  rowIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 16.5, color: C.text },
  rowSub: { fontSize: 13.5, color: C.sub, marginTop: 2 },
  fab: {
    position: 'absolute',
    right: 18,
    bottom: 26,
    width: 58,
    height: 58,
    borderRadius: 16,
    backgroundColor: C.accent,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  btn: { backgroundColor: C.accent, borderRadius: 24, paddingVertical: 13, paddingHorizontal: 32, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
