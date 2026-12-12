# youngpool-sol-bot — paper-forward SOL CEPAT POOL SANGAT MUDA

Bot paper-trade (VIRTUAL saja: tanpa uang nyata, tanpa wallet, tanpa key,
tanpa transaksi) untuk play independen pengganti hot-pool, dari perilaku
wallet HFT yang dicek 12 Des 2026: berburu pool **sangat muda (<6 jam)**
yang **panas**, pasang SOL-bid lebar, panen fee cepat, keluar 25 menit.

## Bukti yang diuji

Backtest 12 Des 2026 (`wallet-ideas-backtest`, data Desember fade, n=39):

| Model | WR | PF | Mean/trade |
|---|---:|---:|---:|
| Terkalibrasi (primer) | 76,9% | 20,01 | +3,28% |
| Spot-uniform (sensitivitas) | 61,5% | 2,38 | +1,51% |

Lolos bar fee-model di kedua distribusi. Rapuh: CI Spot menyentuh nol,
ekor ratio ekstrem menopang hasil — makanya paper-forward dulu, bukan live.

## Spek beku (persis backtest)

- **Tick** tiap 5 menit (cron).
- **Entry:** umur pool <6 jam (`pool_created_at` discovery Meteora),
  `fee_active_tvl_ratio` ≥0,5%/30 mnt dan <100, TVL ≥$7.000,
  active TVL ≥$1.000. Dedup 1 entry/pool/12 jam, maks 1 posisi/pool,
  maks 6 posisi terbuka. Ranking ratio tertinggi dulu.
  **Tanpa** gate volume/authority/RugCheck — tidak ada di backtest,
  verdict harus menguji play yang dites.
- **Posisi:** SOL-bid 103 bin di bawah harga entry, bin step pool,
  0,2 SOL/posisi, modal paper 2 SOL, rent 0,0575 SOL terkunci per
  posisi (refundable, masuk ekuitas, bukan PnL).
- **Exit:** SL −10% nilai posisi → timestop 25 menit (tick pertama
  ≥25 mnt sejak entry), mana duluan. Tidak ada TP harga: profit hanya
  dari fee (teorema leg SOL: nilai harga tidak pernah melebihi deposit).
- **Fee:** ratio pool nyata per tick (LOCF dari discovery), akru
  `deposit × (ratio/100) × (menit/30)` selama harga in-range
  (bottom ≤ harga < entry), cap 10 mnt/tick. Share fee ≈
  deposit/active_tvl. Harga dari pool sendiri (`pool_price` discovery;
  fallback DLMM Data API `/pools/<address>` bila pool keluar discovery).
- **Akuntansi dua distribusi:** terkalibrasi (k=0,3857) primer dan
  menentukan exit; Spot-uniform dicatat di setiap close.
- **Verdict:** 30 close atau 14 hari; total stop ekuitas <1,4 SOL.
  Lolos = WR >40% + PF >1,2 di terkalibrasi **dan** Spot mean
  ≥ −1%/trade (bar kejujuran). Terkalibrasi lolos tapi Spot mean
  < −1% = "bergantung distribusi, belum terbukti", tidak lanjut live.
  Pace backtest ~5,6 close/hari, jadi verdict kira-kira 5–6 hari
  bila pace mirip (bukan janji).

Parameter ada di `config.json` (sumber kebenaran, divalidasi saat
start, fail-closed). **Ubah angka = run baru** (hapus state), bukan
ubah di tengah tes.

## Menjalankan

```bash
node youngpool-sol-bot.mjs self-test   # 54 tes, harus 0 gagal
node youngpool-sol-bot.mjs tick        # satu tick (cron tiap 5 mnt)
node youngpool-sol-bot.mjs verdict     # status run
node telegram/server.mjs               # mini app dashboard, port 8788
```

State persisten di `youngpool-sol-state.json` (tulis atomik, lock file
anti tick ganda, tahan restart). Reset run = hapus state + lock, tick
berikutnya mulai 2 SOL / 0 close.

Deploy ke VPS: lihat `DEPLOY.md`. Mulyo memantau sendiri via mini app.
