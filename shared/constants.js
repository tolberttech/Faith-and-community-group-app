// Shared by server and client so validation and pickers can never drift apart.

export const APP_NAME = 'Palava Hut';

export const COUNTIES = [
  'Bomi', 'Bong', 'Gbarpolu', 'Grand Bassa', 'Grand Cape Mount', 'Grand Gedeh',
  'Grand Kru', 'Lofa', 'Margibi', 'Maryland', 'Montserrado', 'Nimba',
  'River Cess', 'River Gee', 'Sinoe',
];

export const GROUP_TYPES = {
  church: 'Church',
  mosque: 'Mosque',
  prayer: 'Prayer group',
  community: 'Community group',
};

// Each community uses its own words. The feature is the same.
export const PRAYER_WORDS = {
  church: { title: 'Prayer requests', one: 'Prayer request', did: 'I prayed', count: 'prayed', placeholder: 'What should we pray about?' },
  mosque: { title: 'Dua requests', one: 'Dua request', did: 'I made dua', count: 'made dua', placeholder: 'What should we make dua for?' },
  prayer: { title: 'Prayer requests', one: 'Prayer request', did: 'I prayed', count: 'prayed', placeholder: 'What should we pray about?' },
  community: { title: 'Support requests', one: 'Support request', did: 'I am with you', count: 'standing with you', placeholder: 'What do you need support with?' },
};

export const ACTIVITIES = {
  worship: 'Worship and prayers',
  scripture: 'Bible or Quran study',
  music: 'Choir and music',
  youth: 'Youth',
  women: 'Women',
  men: 'Men',
  children: 'Children',
  outreach: 'Outreach and charity',
  health: 'Health',
  education: 'Education and literacy',
  savings: 'Susu and savings',
  farming: 'Farming',
  sports: 'Sports',
  cleanup: 'Community clean-up',
  peace: 'Peace and mediation',
};

export const REPORT_REASONS = {
  harassment: 'Insults or harassment',
  hate: 'Hate against a faith or tribe',
  false: 'False information',
  money: 'Money scam',
  private: 'Shares private information',
  sexual: 'Sexual content',
  danger: 'Someone may be in danger',
  other: 'Something else',
};

export const REPEATS = { none: 'Does not repeat', weekly: 'Every week', monthly: 'Every month, same date' };

export const NOTIFY_KINDS = {
  announcements: 'Announcements',
  events: 'Events and reminders',
  meetings: 'Meeting updates',
  prayers: 'Prayer and support requests',
  chat: 'Every chat message',
};

export const FILE_TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  mp3: 'audio/mpeg',
};

export const LIMITS = {
  fileBytes: 8 * 1024 * 1024,
  groupBytes: 300 * 1024 * 1024,
  message: 1000,
  body: 4000,
  title: 120,
  password: 8,
};
