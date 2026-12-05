import React, { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { keyFromId } from '../core/crypto';
import { Button } from '../ui/components';
import { C } from '../ui/theme';

export default function Scan() {
  const [perm, request] = useCameraPermissions();
  const done = useRef(false);

  if (!perm) return <View style={{ flex: 1, backgroundColor: '#000' }} />;
  if (!perm.granted)
    return (
      <View style={styles.center}>
        <Text style={styles.text}>Нужен доступ к камере, чтобы отсканировать QR-код контакта.</Text>
        <Button title="Разрешить" onPress={request} />
      </View>
    );

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (done.current || !keyFromId(data)) return;
          done.current = true;
          const n = /[?&]n=([^&#]+)/.exec(data);
          router.replace({ pathname: '/add-contact', params: { id: data, n: n ? decodeURIComponent(n[1]) : '' } });
        }}
      />
      <View style={styles.frame} pointerEvents="none" />
      <Text style={styles.caption}>Наведите камеру на QR-код Andromeda</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30, gap: 20, backgroundColor: '#fff' },
  text: { color: C.text, fontSize: 16, textAlign: 'center' },
  frame: { position: 'absolute', alignSelf: 'center', top: '25%', width: 250, height: 250, borderWidth: 3, borderColor: C.accent, borderRadius: 24 },
  caption: { position: 'absolute', bottom: 70, alignSelf: 'center', color: '#fff', fontSize: 15 },
});
