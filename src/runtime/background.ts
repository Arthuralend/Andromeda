// Periodic background sync: the OS wakes the app (≥15 min, at its discretion),
// we open the UDP socket, check every mailbox in the DHT once and notify.
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';
import { getEngine, startEngine } from './engine';

const TASK = 'andromeda-dht-sync';

TaskManager.defineTask(TASK, async () => {
  try {
    const m = getEngine() ?? (await startEngine());
    const wasRunning = m.isRunning;
    if (!wasRunning) await m.start();
    await Promise.race([m.syncOnce(), new Promise((r) => setTimeout(r, 25_000))]);
    if (AppState.currentState !== 'active') await m.stop();
    else await m.flushSave();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundSync() {
  try {
    if (!(await TaskManager.isTaskRegisteredAsync(TASK))) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
  } catch {}
}
