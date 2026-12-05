export const C = {
  header: '#0B6E5F',
  headerText: '#FFFFFF',
  accent: '#1FAF6B',
  accentDark: '#0B6E5F',
  bg: '#FFFFFF',
  chatBg: '#ECE5DD',
  bubbleOut: '#DCF7C5',
  bubbleIn: '#FFFFFF',
  text: '#111B21',
  sub: '#667781',
  divider: '#E9EDEF',
  tickRead: '#34B7F1',
  unread: '#1FAF6B',
  danger: '#D93F3F',
  system: '#FFF5C4',
};

const AVATAR = ['#5C6BC0', '#26A69A', '#EF6C00', '#AB47BC', '#29B6F6', '#EC407A', '#8D6E63', '#66BB6A', '#7E57C2', '#FFA726'];
export function avatarColor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return AVATAR[Math.abs(h) % AVATAR.length];
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const s = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? '?').slice(0, 2);
  return s.toUpperCase();
}

const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
export const hhmm = (ts: number) => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function listTime(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return hhmm(ts);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Вчера';
  if (now.getTime() - ts < 6 * 86400_000) return ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'][d.getDay()];
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}`;
}

export function dayLabel(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Сегодня';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Вчера';
  const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  return `${d.getDate()} ${months[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : ''}`;
}

export function lastSeenText(p: { online: boolean; typing: boolean; lastSeen?: number }) {
  if (p.typing) return 'печатает…';
  if (p.online) return 'в сети';
  if (!p.lastSeen) return 'не в сети';
  const d = new Date(p.lastSeen);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `был(а) сегодня в ${hhmm(p.lastSeen)}`;
  return `был(а) ${listTime(p.lastSeen).toLowerCase()} в ${hhmm(p.lastSeen)}`;
}
