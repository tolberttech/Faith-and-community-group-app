# Palava Hut

A faith and community group app for Liberia. Churches, mosques, prayer groups and community groups use it to share announcements, events, meeting updates, prayer and dua requests, chat and files. It is built for low-cost phones and slow, costly internet.

The name comes from the palava hut, the round, open meeting place where Liberian communities talk things through. To change it, search for `Palava Hut` in `client/`, `public/` and `shared/`.

## Try it

Needs Node.js 22 or newer.

```sh
npm install
npm run build
npm run seed     # optional: made-up groups and people
npm start        # http://localhost:3000
```

The seed command prints the sample phone numbers and password. `npm test` runs the tests, and `npm run dev` rebuilds as you edit.

## Who can do what

| Role | Can do |
| --- | --- |
| **Member** | Read group news, answer events, chat, share prayer requests, open files, report problems |
| **Leader** | All of that, plus: post announcements, events and meeting updates, let people in, mute, remove or block members, handle reports, change group settings |
| **Admin** (safety team) | Approve new groups, handle reports about leaders and groups, pause groups, suspend accounts, make password reset codes |

Leader is a role in one group. Admin covers the whole app, but **does not open private groups**: admins see only what people report. To make the first admin, sign up in the app and then run:

```sh
npm run make-admin -- 0770123456
```

## How it works for slow internet and small phones

- The whole app is about 35 KB compressed. It has no web fonts or stock images; each group's country cloth pattern is drawn by the phone.
- After the first visit it opens without a connection and shows the last saved news.
- Chat messages, prayer requests and event answers written without signal are sent later. Each has its own key, so a retry never posts twice.
- Live chat connects only while a chat is open. **Save data** checks every 30 seconds instead.
- Photos are made smaller before upload, file sizes show before download, and broken downloads can resume where the browser supports it.

## Privacy and safety

- People log in with a phone number and password. Passwords and codes are stored only as scrypt hashes.
- Each person chooses who sees their phone number. The default is leaders only.
- Private groups never show in search. An outsider gets the same answer for a private group and one that does not exist.
- The name on an anonymous request is hidden from everyone in the group, leaders included. Admins see it only if the request is reported.
- Leaders never see who sent a report, and reports about a leader go to admins.
- Logging out clears everything the app saved on that phone.

Things to know before launch:

- **Phone numbers are not checked by SMS**, because that needs a paid SMS service. Someone could sign up with a number that is not theirs. Admins should call a leader before approving a group.
- **Chat is not end-to-end encrypted.** Whoever runs the server can read the database, so choose that person with care.
- On iPhone, push alerts work only after the app is added to the home screen.

## Put it online

One small server is enough to start. Copy `.env.example` to `.env`, serve the app over **https** (Caddy does this for you), and keep `DATA_DIR` on a disk that survives restarts.

```sh
docker build -t palava-hut .
docker run -d --restart unless-stopped -p 127.0.0.1:3000:3000 -v palava-data:/data \
  -e TRUST_PROXY=1 -e CONTACT=mailto:you@example.org palava-hut
```

```
# Caddyfile
your-domain.example {
  reverse_proxy localhost:3000
}
```

Run only **one** copy of the app: live chat, login limits and reminders are kept in that one process.

**Back up every day.** Everything is in `DATA_DIR`: `app.db` and the `files` folder. Copy the database with `sqlite3 app.db ".backup backup.db"`, not a plain copy, while the app is running.

## Where things are

```
server/access.js      who may see what: every group route goes through here
server/routes/        one file per feature
server/calendar.js    repeating events and reminders
server/notify.js      in-app alerts and push
server/db.js          tables and migrations
client/api.js         saved copies, offline sending, requests
client/screens/       one file per area of the app
shared/constants.js   counties, activities, wording and limits
```
