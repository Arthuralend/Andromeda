import React, { useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { getEngine } from '../runtime/engine';
import { Avatar, Fab } from '../ui/components';
import { C } from '../ui/theme';

export default function NewGroup() {
  const m = getEngine()!;
  const [name, setName] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const contacts = [...m.contacts.values()].filter((c) => !c.hidden && !c.blocked).sort((a, b) => a.name.localeCompare(b.name));

  const toggle = (id: string) => {
    const n = new Set(sel);
    n.has(id) ? n.delete(id) : n.add(id);
    setSel(n);
  };

  const create = () => {
    if (!name.trim()) return Alert.alert('Укажите название группы');
    if (!sel.size) return Alert.alert('Выберите хотя бы одного участника');
    const id = m.createGroup(name, [...sel]);
    router.replace({ pathname: '/chat/[id]', params: { id } });
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#fff' }}>
      <View style={styles.top}>
        <View style={styles.groupIcon}>
          <Ionicons name="people" size={28} color="#fff" />
        </View>
        <TextInput style={styles.input} placeholder="Название группы" value={name} onChangeText={setName} maxLength={60} />
      </View>
      <Text style={styles.section}>Участники: {sel.size}</Text>
      <FlatList
        data={contacts}
        keyExtractor={(c) => c.id}
        renderItem={({ item }) => (
          <Pressable style={styles.row} onPress={() => toggle(item.id)}>
            <View>
              <Avatar id={item.id} name={item.name} size={44} />
              {sel.has(item.id) && (
                <View style={styles.check}>
                  <Ionicons name="checkmark" size={14} color="#fff" />
                </View>
              )}
            </View>
            <Text style={styles.name}>{item.name}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={{ color: C.sub, padding: 20, textAlign: 'center' }}>Сначала добавьте контакты</Text>}
      />
      <Fab icon="checkmark" onPress={create} />
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
  groupIcon: { width: 54, height: 54, borderRadius: 27, backgroundColor: '#B0BEC5', alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, borderBottomWidth: 2, borderBottomColor: C.accent, fontSize: 17, paddingVertical: 6 },
  section: { color: C.sub, paddingHorizontal: 16, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 9 },
  name: { fontSize: 16.5, color: C.text },
  check: { position: 'absolute', right: -2, bottom: -2, width: 20, height: 20, borderRadius: 10, backgroundColor: C.accent, borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
});
