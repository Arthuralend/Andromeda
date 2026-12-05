import React from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import * as Clipboard from 'expo-clipboard';
import { getEngine } from '../runtime/engine';
import { Avatar, Button } from '../ui/components';
import { C } from '../ui/theme';

export default function MyQr() {
  const m = getEngine()!;
  const link = m.inviteLink();
  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <Avatar id={m.myId} name={m.profile.name} size={64} />
        <Text style={styles.name}>{m.profile.name}</Text>
        <Text style={styles.sub}>Контакт Andromeda</Text>
        <View style={{ marginVertical: 16 }}>
          <QRCode value={link} size={230} color={C.header} />
        </View>
        <Text style={styles.id} selectable>
          {m.myId.match(/.{1,4}/g)!.join(' ')}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Button title="Копировать" onPress={() => Clipboard.setStringAsync(link)} />
        <Button title="Поделиться" onPress={() => Share.share({ message: `Напиши мне в Andromeda: ${link}` })} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: C.header, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 24 },
  card: { backgroundColor: '#fff', borderRadius: 20, padding: 24, alignItems: 'center', width: '100%' },
  name: { fontSize: 20, fontWeight: '600', color: C.text, marginTop: 8 },
  sub: { color: C.sub },
  id: { color: C.sub, fontSize: 12.5, textAlign: 'center', fontFamily: 'monospace', lineHeight: 18 },
});
