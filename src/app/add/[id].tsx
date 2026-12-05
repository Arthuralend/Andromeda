// Deep link target: andromeda://add/<id>?n=<name>
import { Redirect, useLocalSearchParams } from 'expo-router';
import { getEngine } from '../../runtime/engine';

export default function AddLink() {
  const { id, n } = useLocalSearchParams<{ id: string; n?: string }>();
  if (!getEngine()) return <Redirect href="/welcome" />;
  return <Redirect href={{ pathname: '/add-contact', params: { id, n: n ?? '' } }} />;
}
