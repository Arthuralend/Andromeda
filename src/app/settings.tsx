import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { getEngine, useEngineVersion, useTicker } from '../runtime/engine';
import { Avatar, Row } from '../ui/components';
import { C } from '../ui/theme';

export default function Settings() {
  useEngineVersion();
  useTicker(3000);
  const m = getEngine()!;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(m.profile.name);
  const [about, setAbout] = useState(m.profile.about);
  const st = m.stats();
  const contacts = [...m.contacts.values()];

  return (
    <ScrollView style={{ backgroundColor: '#F0F2F5' }}>
      <View style={styles.card}>
        <Pressable style={styles.profile} onPress={() => setEditing(!editing)}>
          <Avatar id={m.myId} name={m.profile.name} size={64} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{m.profile.name}</Text>
            <Text style={styles.sub} numberOfLines={2}>
              {m.profile.about}
            </Text>
          </View>
          <Ionicons name="qr-code" size={24} color={C.accentDark} onPress={() => router.push('/my-qr')} />
        </Pressable>
        {editing && (
          <View style={{ padding: 16, gap: 10 }}>
            <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Имя" maxLength={40} />
            <TextInput style={styles.input} value={about} onChangeText={setAbout} placeholder="Сведения" maxLength={140} />
            <Text
              style={styles.save}
              onPress={() => {
                m.setProfile(name, about);
                setEditing(false);
              }}
            >
              Сохранить
            </Text>
          </View>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Сеть BitTorrent DHT</Text>
        <Row icon="git-network" color={st.nodes >= 8 ? C.accent : '#F5A623'} title={`${st.nodes} узлов DHT известно`} subtitle={st.nodes >= 8 ? 'Подключено к Mainline DHT' : 'Подключение…'} />
        <Row icon="globe-outline" color="#5C6BC0" title={st.external ?? 'Внешний адрес ещё не определён'} subtitle={`Локальный UDP-порт ${st.port}. Используется для прямой связи с собеседниками.`} />
        <Row icon="people-outline" color="#26A69A" title={`${contacts.filter((c) => !c.hidden).length} контактов`} subtitle={`${contacts.filter((c) => m.presence(c.id).online).length} сейчас в сети`} />
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Аккаунт</Text>
        <Row
          icon="key-outline"
          color="#8D6E63"
          title="Ключ восстановления"
          subtitle="Нет серверов — нет и восстановления пароля. Сохраните ключ, чтобы перенести аккаунт на другой телефон."
          onPress={() =>
            Alert.alert('Ключ восстановления', 'Любой, у кого есть этот ключ, сможет читать ваши новые сообщения и писать от вашего имени. Никому его не показывайте.', [
              { text: 'Отмена', style: 'cancel' },
              { text: 'Скопировать', onPress: () => Clipboard.setStringAsync(m.exportKey()) },
            ])
          }
        />
        <Row icon="finger-print" color="#78909C" title="Ваш ID" subtitle={m.myId} onPress={() => Clipboard.setStringAsync(m.myId)} />
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>Как это работает</Text>
        <Text style={styles.about}>
          Andromeda не использует серверы. Ваш телефон — узел глобальной сети BitTorrent DHT (той же, что используют торрент-клиенты).
          {'\n\n'}• Сообщение шифруется ключом, известным только вам и собеседнику, и кладётся в DHT как подписанная запись (BEP 44) по
          адресу, который могут вычислить только вы двое.{'\n'}• Если собеседник в сети, сообщения идут напрямую по UDP.{'\n'}• Фото
          шифруются и раздаются по кусочкам, как торрент.{'\n'}• Записи в DHT живут около 2 часов; пока сообщение не доставлено, ваш
          телефон их обновляет. Если вы оба долго офлайн, сообщение дойдёт, когда отправитель снова откроет приложение.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', marginBottom: 10 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 16 },
  name: { fontSize: 20, color: C.text },
  sub: { color: C.sub, fontSize: 14 },
  input: { borderBottomWidth: 1.5, borderBottomColor: C.accent, fontSize: 16, paddingVertical: 6 },
  save: { color: C.accentDark, fontWeight: '700', alignSelf: 'flex-end', fontSize: 15, padding: 6 },
  section: { color: C.accentDark, fontWeight: '600', fontSize: 14, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  about: { color: C.sub, fontSize: 14, lineHeight: 20, padding: 16, paddingTop: 6 },
});
