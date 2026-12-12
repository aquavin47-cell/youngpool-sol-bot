# DEPLOY — youngpool-sol-bot (SOL cepat pool sangat muda)

Bot paper-forward baru di VPS Mulyo, pengganti hot-pool yang sudah
dihapus. Terpisah penuh dari Meridian — jangan sentuh cron, PM2, repo,
atau state Meridian.

Semua perintah di bawah ini copy-paste persis, tanpa placeholder.
Jalankan di VPS (Ubuntu, user `ubuntu`), urut dari langkah 0.

## 0. Pastikan hot-pool lama sudah berhenti

Bot baru tidak bergantung pada hot-pool (folder, cron, PM2, dan port
8788 semuanya baru), tapi cron hot-pool lama yang masih hidup akan
terus men-tick bot lama. Jalankan ini dulu; kalau sudah pernah
dijalankan, perintah yang error ("not found") abaikan saja:

```bash
crontab -l | grep -v "hotpool-solbid-bot" | crontab -
pm2 delete hotpool-miniapp hotpool-tunnel
pm2 save
rm -rf /home/ubuntu/hotpool-solbid-bot
```

## 1. Clone repo + self-test

```bash
cd /home/ubuntu
git clone https://github.com/aquavin47-cell/youngpool-sol-bot.git
cd /home/ubuntu/youngpool-sol-bot
node youngpool-sol-bot.mjs self-test
```

Self-test harus mencetak `self-test youngpool-sol: 54 lulus, 0 gagal`.
Kalau ada yang gagal, JANGAN lanjut — laporkan outputnya.

## 2. Tick pertama (memulai run)

```bash
cd /home/ubuntu/youngpool-sol-bot
node youngpool-sol-bot.mjs tick
node youngpool-sol-bot.mjs verdict
```

Tick pertama mencetak satu baris JSON (`scan` berisi jumlah pool
discovery, yang lolos filter, yang dibuka, dan alasan skip) dan
memulai run: state dibuat 2 SOL / 0 close, jam verdict 14 hari mulai
berjalan. `verdict` mencetak status awal (ekuitas 2 SOL, close 0/30).
Kalau tick mencetak error, JANGAN lanjut — laporkan outputnya.

Jangan hapus `youngpool-sol-state.json` sesudah ini kecuali mau run
baru dari nol.

## 3. Pasang cron tick tiap 5 menit

```bash
(crontab -l 2>/dev/null; echo "*/5 * * * * cd /home/ubuntu/youngpool-sol-bot && node youngpool-sol-bot.mjs tick >> tick.log 2>&1") | crontab -
crontab -l
```

Di `crontab -l` harus terlihat baris `youngpool-sol-bot` yang baru, di
samping baris Meridian yang sudah ada (jangan hapus/ubah baris
Meridian).

## 4. Mini app + tunnel

```bash
cd /home/ubuntu/youngpool-sol-bot
PORT=8788 pm2 start telegram/server.mjs --name youngpool-miniapp
pm2 start cloudflared --name youngpool-tunnel -- tunnel --url http://127.0.0.1:8788
pm2 save
pm2 status
curl http://127.0.0.1:8788/state.json | head -c 300
```

Di `pm2 status` harus terlihat `youngpool-miniapp` dan
`youngpool-tunnel` online, di samping `meridian` yang tidak berubah.
`curl` harus mengembalikan JSON state (`"version": 1`). Kalau 404,
tick pertama belum jalan — jalankan langkah 2 dulu.

Ambil URL tunnel untuk dashboard di HP:

```bash
grep -h -o "https://[^ ]*trycloudflare.com" /home/ubuntu/.pm2/logs/youngpool-tunnel-*.log | tail -1
```

## 5. Verifikasi 2-3 tick

Tunggu 10-15 menit, lalu:

```bash
cd /home/ubuntu/youngpool-sol-bot
node youngpool-sol-bot.mjs verdict
tail -20 tick.log
```

`tick` di output verdict harus bertambah dan `tail` menunjukkan baris
JSON per tick tanpa error berulang.

Jangan ubah `config.json` di tengah run — ubah angka = run baru.
Verdict otomatis pada 30 close atau 14 hari; total stop ekuitas
<1,4 SOL. File verdict tertulis otomatis di folder bot saat terpicu.
