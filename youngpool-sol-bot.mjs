// youngpool-sol-bot.mjs — paper-forward "SOL CEPAT POOL SANGAT MUDA".
// VIRTUAL saja: tanpa uang nyata, tanpa wallet, tanpa key, tanpa transaksi.
// Play independen (pengganti hot-pool yang dihapus Mulyo 12 Des 2026), dari
// perilaku wallet HFT: pool umur <6 jam yang PANAS (fee/TVL 30m >= 0,5%),
// SOL-bid 103 bin di bawah harga, panen fee cepat, timestop 25 menit,
// SL -10%. TANPA gate volume/authority/RugCheck — spek persis backtest
// 12 Des 2026 yang lolos (n=39, terkalibrasi WR 76,9% PF 20,01 mean
// +3,28%/trade; Spot WR 61,5% PF 2,38 mean +1,51%).
// Data publik gratis saja (Meteora discovery + DLMM Data API).
// Node.js stdlib only.
// Mode: node youngpool-sol-bot.mjs tick | verdict | self-test
// Parameter (sumber kebenaran): config.json — dibaca + divalidasi saat start.
// Bot terpisah penuh dari Meridian: file, state, cron, port, tunnel sendiri.
import { get } from "node:https";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.join(DIR, "youngpool-sol-state.json");
const LOCK_PATH = path.join(DIR, "youngpool-sol.lock");
const SOL_MINT = "So11111111111111111111111111111111111111112";

// --- Config: config.json adalah sumber kebenaran parameter ---
// Bot membaca file ini saat start dan memvalidasinya. Kalau config tidak
// valid, bot berhenti (fail-closed) dengan pesan jelas — TIDAK jalan dengan
// default diam-diam. Ubah angka di config.json = run baru.
const CONFIG_PATH = path.join(DIR, "config.json");

function fail(msg) {
  throw new Error("config.json TIDAK VALID: " + msg);
}

function isNum(x) {
  return typeof x === "number" && Number.isFinite(x);
}
function isInt(x) {
  return Number.isInteger(x);
}

// Angka berhingga dari data luar — null/undefined TIDAK boleh lolos sebagai
// 0 (Number(null) === 0). Dipakai semua filter (fail-closed).
function isFin(v) {
  return v !== null && v !== undefined && Number.isFinite(Number(v));
}

export function validateConfig(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) fail("isi bukan object JSON");
  if (c.version !== 1) fail("version harus 1, dapat " + JSON.stringify(c.version));
  if (!isNum(c.capitalSol) || c.capitalSol <= 0) fail("capitalSol harus angka > 0");
  const p = c.position || {};
  if (p.side !== "sol-bid")
    fail("position.side harus \"sol-bid\" (play ini hanya sisi SOL), dapat " + JSON.stringify(p.side));
  if (!isNum(p.sizeSol) || p.sizeSol <= 0) fail("position.sizeSol harus angka > 0");
  if (!isInt(p.bins) || p.bins < 1 || p.bins > 200)
    fail("position.bins harus integer 1..200 (spek: 103), dapat " + JSON.stringify(p.bins));
  if (!isInt(p.maxOpenTotal) || p.maxOpenTotal < 1)
    fail("position.maxOpenTotal harus integer >= 1 (spek: 6)");
  if (!isInt(p.maxPerPool) || p.maxPerPool < 1)
    fail("position.maxPerPool harus integer >= 1 (spek: 1)");
  if (p.maxPerPool > p.maxOpenTotal)
    fail("position.maxPerPool tidak boleh melebihi maxOpenTotal");
  if (!isNum(p.rentSol) || p.rentSol < 0)
    fail("position.rentSol harus angka >= 0 (spek: 0,0575, modal terkunci refundable)");
  if (p.maxOpenTotal * (p.sizeSol + p.rentSol) > c.capitalSol + 1e-9)
    fail("position.maxOpenTotal x (sizeSol+rentSol) melebihi capitalSol (" + c.capitalSol + ")");
  const f = c.entryFilter || {};
  if (!isNum(f.poolAgeMaxHours) || f.poolAgeMaxHours <= 0)
    fail("entryFilter.poolAgeMaxHours harus angka > 0 (spek: 6)");
  if (!isNum(f.feeActiveTvlRatioMinPct) || f.feeActiveTvlRatioMinPct <= 0)
    fail("entryFilter.feeActiveTvlRatioMinPct harus angka > 0 (spek: 0,5 persen per 30 mnt)");
  if (!isNum(f.feeActiveTvlRatioMaxPct) || f.feeActiveTvlRatioMaxPct <= f.feeActiveTvlRatioMinPct)
    fail("entryFilter.feeActiveTvlRatioMaxPct harus > min (spek: <100, sanity data rusak)");
  if (!isNum(f.tvlMinUsd) || f.tvlMinUsd < 0) fail("entryFilter.tvlMinUsd harus angka >= 0");
  if (!isNum(f.activeTvlMinUsd) || f.activeTvlMinUsd < 0)
    fail("entryFilter.activeTvlMinUsd harus angka >= 0");
  if (!isNum(f.dedupHours) || f.dedupHours < 0) fail("entryFilter.dedupHours harus angka >= 0");
  const x = c.exits || {};
  if (!isNum(x.slPct) || x.slPct <= 0 || x.slPct >= 1)
    fail("exits.slPct harus fraksi 0..1 (spek: 0,10)");
  if (!isNum(x.timestopMinutes) || x.timestopMinutes <= 0)
    fail("exits.timestopMinutes harus angka > 0 (spek: 25)");
  const fee = c.fee || {};
  if (fee.mode !== "pool-ratio-locf")
    fail("fee.mode harus \"pool-ratio-locf\" (fee data pool nyata per tick, BUKAN flat), dapat " + JSON.stringify(fee.mode));
  const d = c.distribution || {};
  if (d.primary !== "calibrated")
    fail("distribution.primary harus \"calibrated\" (spek), dapat " + JSON.stringify(d.primary));
  if (!isNum(d.kCal) || d.kCal <= 0 || d.kCal >= 1)
    fail("distribution.kCal harus fraksi 0..1 (kalibrasi ETCHY: 0,3857)");
  if (d.sensitivity !== "spot-uniform")
    fail("distribution.sensitivity harus \"spot-uniform\" (spek), dapat " + JSON.stringify(d.sensitivity));
  const v = c.verdict || {};
  if (!isInt(v.closes) || v.closes < 1) fail("verdict.closes harus integer >= 1");
  if (!isNum(v.days) || v.days <= 0) fail("verdict.days harus angka > 0");
  if (!isNum(v.winRateBar) || v.winRateBar <= 0 || v.winRateBar >= 1)
    fail("verdict.winRateBar harus fraksi 0..1");
  if (!isNum(v.profitFactorBar) || v.profitFactorBar <= 0)
    fail("verdict.profitFactorBar harus angka > 0");
  if (!isNum(v.totalStopEquitySol) || v.totalStopEquitySol <= 0 || v.totalStopEquitySol >= c.capitalSol)
    fail("verdict.totalStopEquitySol harus 0 < x < capitalSol");
  if (!isNum(v.spotMeanFloorPct) || v.spotMeanFloorPct >= 0)
    fail("verdict.spotMeanFloorPct harus angka negatif (spek: -0,01)");
  return c;
}

function loadConfig() {
  let raw;
  try {
    raw = fs.readFileSync(CONFIG_PATH, "utf8");
  } catch (e) {
    throw new Error("config.json tidak bisa dibaca (" + CONFIG_PATH + "): " + e.message);
  }
  let c;
  try {
    c = JSON.parse(raw);
  } catch (e) {
    throw new Error("config.json bukan JSON valid: " + e.message);
  }
  return validateConfig(c);
}

const CFG = loadConfig();
const CAPITAL_SOL = CFG.capitalSol;
const SIZE_SOL = CFG.position.sizeSol;
const BINS = CFG.position.bins;
const MAX_OPEN = CFG.position.maxOpenTotal;
const MAX_PER_POOL = CFG.position.maxPerPool;
const RENT_SOL = CFG.position.rentSol;
const POOL_AGE_MAX_MS = CFG.entryFilter.poolAgeMaxHours * 3600 * 1000;
const RATIO_MIN_PCT = CFG.entryFilter.feeActiveTvlRatioMinPct;
const RATIO_MAX_PCT = CFG.entryFilter.feeActiveTvlRatioMaxPct;
const TVL_MIN_USD = CFG.entryFilter.tvlMinUsd;
const ACTIVE_TVL_MIN_USD = CFG.entryFilter.activeTvlMinUsd;
const DEDUP_MS = CFG.entryFilter.dedupHours * 3600 * 1000;
const SL_PCT = CFG.exits.slPct;
const TIMESTOP_MS = CFG.exits.timestopMinutes * 60 * 1000;
const K_CAL = CFG.distribution.kCal;
const VERDICT_CLOSES = CFG.verdict.closes;
const VERDICT_DAYS = CFG.verdict.days;
const WR_BAR = CFG.verdict.winRateBar;
const PF_BAR = CFG.verdict.profitFactorBar;
const TOTAL_STOP_EQUITY_SOL = CFG.verdict.totalStopEquitySol;
const SPOT_MEAN_FLOOR_PCT = CFG.verdict.spotMeanFloorPct;

// --- Konstanta teknis (bukan parameter strategi, tidak masuk config.json) ---
const LOCK_STALE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10000;
const FETCH_RETRIES = 1;
const FEE_ACCRUAL_CAP_MIN = 10; // akru fee per tick dibatasi 10 mnt (downtime tidak menggelembungkan fee)

// --- API publik gratis (terverifikasi live 12 Des 2026) ---
// Discovery: pool_created_at (ms epoch, umur POOL), fee_active_tvl_ratio
// (persen per 30 mnt, satuan sama dengan snapshot backtest), tvl,
// active_tvl, pool_price (harga pool SENDIRI, SOL per token), bin_step.
// Pre-filter server-side mengikuti gate config (tvl + ratio) supaya tidak
// ada kandidat yang hilang di page_size=500 dari 138rb pool; gate umur,
// active TVL, dan ratio<100 dicek client-side per tick.
const DISCOVERY_URL =
  "https://pool-discovery-api.datapi.meteora.ag/pools" +
  "?page_size=500&timeframe=30m&category=all&filter_by=" +
  encodeURIComponent(
    "pool_type=dlmm&&tvl>=" + TVL_MIN_USD + "&&fee_active_tvl_ratio>=" + RATIO_MIN_PCT
  );
// Posisi terbuka yang pool-nya keluar dari discovery terfilter (ratio/TVL
// turun di bawah gate): current_price pool itu sendiri dari DLMM Data API
// (harga sinkron, bukan pair DEX lain). Ratio fee tetap LOCF terakhir.
const DLMM_POOL_URL = "https://dlmm.datapi.meteora.ag/pools/";

// ---------------------------------------------------------------- helpers
function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}
function r4(x) {
  return Math.round((Number(x) || 0) * 10000) / 10000;
}
function r6(x) {
  return Math.round((Number(x) || 0) * 1000000) / 1000000;
}
function iso(ms) {
  return new Date(ms).toISOString();
}
function sgDate(ms) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getJsonOnce(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = get(
      url,
      { headers: { "user-agent": "youngpool-sol-bot/1.0 (+paper-trade)" } },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (res.statusCode >= 400) {
            reject(new Error("HTTP " + res.statusCode + " from " + url));
            return;
          }
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error("bad JSON from " + url + ": " + e.message));
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error("timeout " + url)));
    req.on("error", reject);
  });
}

async function getJson(url, timeoutMs = FETCH_TIMEOUT_MS, retries = FETCH_RETRIES) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await getJsonOnce(url, timeoutMs);
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------- lock file
// Mencegah dua tick menulis state yang sama secara bersamaan.
// Lock berisi PID + timestamp; dianggap basi setelah LOCK_STALE_MS.
export function acquireLock(lockPath, staleMs = LOCK_STALE_MS) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }));
      fs.closeSync(fd);
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let stale = false;
      try {
        const raw = JSON.parse(fs.readFileSync(lockPath, "utf8"));
        stale = Date.now() - Number(raw.ts || 0) > staleMs;
      } catch (_) {
        try {
          const st = fs.statSync(lockPath);
          stale = Date.now() - st.mtimeMs > staleMs;
        } catch (_) {
          stale = true;
        }
      }
      if (!stale) return false;
      try {
        fs.unlinkSync(lockPath);
      } catch (_) {}
    }
  }
  return false;
}

export function releaseLock(lockPath) {
  try {
    fs.unlinkSync(lockPath);
  } catch (_) {}
}

// ---------------------------------------------------------------- model DLMM
// Nilai leg SOL (bid, range di bawah harga entry) — math verbatim dari
// simulate.py / simulate_arms.py backtest (leg_sol, satu harga per bin):
// deposit dibagi rata per bin (Spot uniform); bin j berharga
// p0 x (1+step)^-j. Harga di atas harga bin -> bin masih SOL penuh (w);
// harga di bawah -> bin sudah jadi token, nilai = w x (harga/harga_bin).
// Teorema: nilai harga leg SOL tidak pernah melebihi deposit — profit
// HANYA dari fee. Pure, diuji self-test.
export function legValueSol(deposit, p0, step, bins, price) {
  let v = 0;
  for (let j = 1; j <= bins; j++) {
    const w = deposit / bins;
    const bp = p0 * Math.pow(1 + step, -j);
    if (price > bp) v += w;
    else v += w * (price / bp);
  }
  return v;
}

// Harga ujung bawah range (bin terbawah). Pure.
export function bottomPrice(p0, binStep, bins = BINS) {
  const step = binStep / 10000;
  return p0 * Math.pow(1 + step, -bins);
}

// Nilai harga-saja posisi menurut model distribusi.
// "calibrated" (primer): Spot terkalibrasi bawah-berbobot,
//   V_cal = deposit - (deposit - V_spot) x kCal (k=0,3857, anchor ETCHY).
// "spot" (sensitivitas): Spot uniform mentah.
// pos: { depositSol, entryPriceSol, binStep, bins }. Pure.
export function priceValueModel(pos, price, model) {
  const step = pos.binStep / 10000;
  const vSpot = legValueSol(pos.depositSol, pos.entryPriceSol, step, pos.bins, price);
  if (model === "spot") return vSpot;
  if (model === "calibrated") return pos.depositSol - (pos.depositSol - vSpot) * K_CAL;
  throw new Error("model tidak dikenal: " + model);
}

// Nilai posisi total (harga + fee terakru) menurut model. Pure.
export function positionValue(pos, price, model) {
  return priceValueModel(pos, price, model) + (pos.feesAccruedSol || 0);
}

// Apakah harga in-range untuk akru fee: bottom <= harga < entry.
// Di atas entry posisi 100% SOL (menunggu harga turun, tidak ada fee);
// di bawah bottom posisi 100% token. Sama seperti backtest. Pure.
export function inRangeForFee(pos, price) {
  return price >= bottomPrice(pos.entryPriceSol, pos.binStep, pos.bins) && price < pos.entryPriceSol;
}

// Akru fee satu tick (mutasi pos.feesAccruedSol + pos.lastFeeTs).
// fee += deposit x (ratioPct/100) x (menit/30) bila in-range — rumus sama
// persis dengan backtest (fee per candle 5 mnt; share approx
// deposit/active_tvl karena ratio = fee/active_tvl). ratioPct =
// fee_active_tvl_ratio terakhir (LOCF, persen per 30 mnt). Menit dibatasi
// FEE_ACCRUAL_CAP_MIN supaya downtime bot tidak menggelembungkan fee.
// Mengembalikan fee tick ini.
export function accrueFee(pos, price, ratioPct, nowMs, capMin = FEE_ACCRUAL_CAP_MIN) {
  const last = pos.lastFeeTs ?? pos.entryTs;
  const elapsedMin = clamp((nowMs - last) / 60000, 0, capMin);
  pos.lastFeeTs = nowMs;
  if (!isFin(price) || !isFin(ratioPct) || ratioPct < 0) return 0;
  if (!inRangeForFee(pos, price)) return 0;
  const d = pos.depositSol * (Number(ratioPct) / 100) * (elapsedMin / 30);
  pos.feesAccruedSol = (pos.feesAccruedSol || 0) + d;
  return d;
}

// Cek exit pada nilai model PRIMER (terkalibrasi). Urutan spek:
// SL -10% -> timestop 25 menit (tick pertama >= 25 mnt sejak entry).
// Tidak ada TP harga: panen fee, keluar di timestop. (Backtest juga punya
// OOR-bawah sesudah timestop, tidak pernah kena di n=39 — SL selalu lebih
// dulu karena range 103 bin sangat dalam; spek bot hanya SL -> timestop.)
// Mengembalikan { reason, value } atau null. Pure (tidak mutasi pos).
export function checkExit(pos, price, nowMs) {
  const value = positionValue(pos, price, "calibrated");
  if (value <= pos.depositSol * (1 - SL_PCT)) return { reason: "SL", value };
  if (nowMs - pos.entryTs >= TIMESTOP_MS) return { reason: "TIMESTOP", value };
  return null;
}

// ---------------------------------------------------------------- filter entry
// Normalisasi satu pool discovery -> kandidat, atau null bila bentuknya
// tidak bisa dipakai. Hanya pool TOKEN/SOL (token_y = SOL): play SOL-bid
// butuh SOL sebagai quote. Semua angka fail-closed (null bukan 0).
// pool_created_at discovery = ms epoch (terverifikasi live 12 Des 2026);
// nilai detik (<1e12) dikonversi ke ms untuk jaga-jaga. Pure.
export function normalizePool(p) {
  if (!p || typeof p !== "object") return null;
  const tokenY = p.token_y || {};
  if (tokenY.address !== SOL_MINT) return null;
  const tokenX = p.token_x || {};
  const binStep = p.dlmm_params ? Number(p.dlmm_params.bin_step) : NaN;
  let createdMs = null;
  if (isFin(p.pool_created_at)) {
    const c = Number(p.pool_created_at);
    createdMs = c > 0 && c < 1e12 ? c * 1000 : c;
  }
  const cand = {
    pool: p.pool_address,
    name: p.name || "",
    symbol: tokenX.symbol || "",
    mint: tokenX.address || null,
    binStep,
    poolCreatedAtMs: createdMs,
    ratioPct: isFin(p.fee_active_tvl_ratio) ? Number(p.fee_active_tvl_ratio) : null,
    tvlUsd: isFin(p.tvl) ? Number(p.tvl) : null,
    activeTvlUsd: isFin(p.active_tvl) ? Number(p.active_tvl) : null,
    volume30mUsd: isFin(p.volume) ? Number(p.volume) : null,
    fee30mUsd: isFin(p.fee) ? Number(p.fee) : null,
    priceSol: isFin(p.pool_price) ? Number(p.pool_price) : null,
    solPriceUsd: isFin(tokenY.price) ? Number(tokenY.price) : null,
  };
  if (!cand.pool || typeof cand.pool !== "string") return null;
  if (!Number.isFinite(cand.binStep) || cand.binStep <= 0) return null;
  if (cand.priceSol === null || cand.priceSol <= 0) return null;
  return cand;
}

// Umur pool dalam jam pada nowMs, atau null bila created tidak diketahui.
// Pure.
export function poolAgeHours(cand, nowMs) {
  if (!isFin(cand.poolCreatedAtMs)) return null;
  return (nowMs - cand.poolCreatedAtMs) / 3600000;
}

// Filter entry spek — semua harus lolos: umur pool 0 <= umur < 6 jam,
// ratio 0,5% <= ratio < 100, TVL >= $7.000, active TVL >= $1.000.
// Mengembalikan { pass, reasons[] } (reasons = yang GAGAL, diagnostik).
// Field hilang = gagal (fail-closed). Pure, diuji self-test.
export function entryFilter(cand, nowMs) {
  const reasons = [];
  const ageMs = isFin(cand.poolCreatedAtMs) ? nowMs - cand.poolCreatedAtMs : null;
  if (ageMs === null || ageMs < 0 || ageMs >= POOL_AGE_MAX_MS) reasons.push("age>=6h");
  if (cand.ratioPct === null || cand.ratioPct < RATIO_MIN_PCT) reasons.push("ratio<min");
  if (cand.ratioPct !== null && cand.ratioPct >= RATIO_MAX_PCT) reasons.push("ratio>=max");
  if (cand.tvlUsd === null || cand.tvlUsd < TVL_MIN_USD) reasons.push("tvl<min");
  if (cand.activeTvlUsd === null || cand.activeTvlUsd < ACTIVE_TVL_MIN_USD)
    reasons.push("activeTvl<min");
  return { pass: reasons.length === 0, reasons };
}

// Apakah pool boleh entry sekarang (dedup 12 jam + maks 1 per pool). Pure.
// lastEntryByPool: { poolAddress: tsMs entry terakhir }.
export function poolEligible(state, poolAddress, nowMs) {
  const open = state.positions.filter((p) => p.pool === poolAddress).length;
  if (open >= MAX_PER_POOL) return { ok: false, reason: "pool-open" };
  const last = state.lastEntryByPool[poolAddress];
  if (last !== undefined && nowMs - last < DEDUP_MS) return { ok: false, reason: "dedup" };
  return { ok: true, reason: "ok" };
}

// Ekuitas: kas + nilai terakhir posisi (primer) + rent terkunci.
// Rent adalah uang kita sendiri (refundable) — masuk ekuitas, bukan PnL. Pure.
export function equity(state) {
  let eq = Number(state.cashSol) || 0;
  for (const p of state.positions) {
    eq += (Number(p.lastValueSol ?? p.depositSol) || 0) + RENT_SOL;
  }
  return eq;
}

export function totalStopHit(state) {
  return equity(state) < TOTAL_STOP_EQUITY_SOL;
}

export function verdictTriggered(closesCount, startedAt, nowMs) {
  return closesCount >= VERDICT_CLOSES || nowMs - startedAt >= VERDICT_DAYS * 24 * 3600 * 1000;
}

// Statistik verdict dari daftar close. field PnL: "pnlSol" (terkalibrasi)
// atau "pnlSpotSol" (Spot-uniform). Pure, diuji self-test.
export function verdictStats(closes, field = "pnlSol") {
  const n = closes.length;
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let totalPnl = 0;
  let totalPct = 0;
  for (const c of closes) {
    const pnl = Number(c[field]) || 0;
    totalPnl += pnl;
    totalPct += Number(c[field === "pnlSol" ? "pnlPct" : "pnlSpotPct"]) || 0;
    if (pnl > 0) {
      wins++;
      grossWin += pnl;
    } else if (pnl < 0) {
      losses++;
      grossLoss += -pnl;
    }
  }
  const wr = n > 0 ? wins / n : 0;
  let pf;
  if (grossLoss > 0) pf = grossWin / grossLoss;
  else if (grossWin > 0) pf = Infinity;
  else pf = 0;
  const pass = n > 0 && wr > WR_BAR && pf > PF_BAR;
  return {
    field,
    n,
    wins,
    losses,
    zeros: n - wins - losses,
    wr: r4(wr),
    grossWin: r6(grossWin),
    grossLoss: r6(grossLoss),
    pf: Number.isFinite(pf) ? r4(pf) : "Infinity",
    meanPnlSol: r6(n > 0 ? totalPnl / n : 0),
    meanPct: r4(n > 0 ? totalPct / n : 0),
    totalPnlSol: r6(totalPnl),
    pass,
  };
}

// Verdict dua model distribusi: lolos = WR >40% + PF >1,2 pada fee-model
// TERKALIBRASI, DAN Spot-uniform mean >= -1%/trade (bar kejujuran).
// Terkalibrasi lolos tapi Spot mean < -1% -> "bergantung distribusi, belum
// terbukti" (TIDAK lanjut live). Bar price-only tidak dipakai (struktural
// mustahil untuk SOL-bid). Pure.
export function verdictTwoModel(closes) {
  const cal = verdictStats(closes, "pnlSol");
  const spot = verdictStats(closes, "pnlSpotSol");
  let status;
  if (closes.length === 0) status = "no-closes";
  else if (cal.pass && spot.meanPct >= SPOT_MEAN_FLOOR_PCT) status = "pass";
  else if (cal.pass) status = "depends-on-distribution";
  else status = "fail";
  return { cal, spot, status, pass: status === "pass" };
}

// Ringkasan close untuk laporan verdict. Pure.
export function closeSummary(closes) {
  const n = closes.length;
  const holds = closes.map((c) => c.holdMin).sort((a, b) => a - b);
  const feeTotal = closes.reduce((s, c) => s + (Number(c.feesSol) || 0), 0);
  const priceTotal = closes.reduce((s, c) => s + (Number(c.pnlPriceSol) || 0), 0);
  const reasons = {};
  for (const c of closes) reasons[c.reason] = (reasons[c.reason] || 0) + 1;
  return {
    n,
    medianHoldMin: n > 0 ? holds[Math.floor(n / 2)] : 0,
    feeTotalSol: r6(feeTotal),
    priceTotalSol: r6(priceTotal),
    reasons,
  };
}

// ---------------------------------------------------------------- state
function freshState(nowMs) {
  return {
    version: 1,
    startedAt: nowMs,
    startedAtIso: iso(nowMs),
    capitalSol: CAPITAL_SOL,
    cashSol: CAPITAL_SOL,
    positions: [],
    closes: [],
    lastEntryByPool: {},
    ticks: 0,
    lastTickAt: null,
    lastScan: null,
    lastSolPriceUsd: null,
    verdict: null,
    verdictWrittenAt: null,
    totalStopHit: false,
    entriesStopped: false,
  };
}

function loadState(nowMs) {
  try {
    const raw = fs.readFileSync(STATE_PATH, "utf8");
    const s = JSON.parse(raw);
    if (
      !s ||
      typeof s !== "object" ||
      s.version !== 1 ||
      !Array.isArray(s.positions) ||
      !Array.isArray(s.closes) ||
      typeof s.lastEntryByPool !== "object" ||
      s.lastEntryByPool === null
    ) {
      throw new Error("bad state");
    }
    return s;
  } catch (e) {
    if (e.code !== "ENOENT") console.error("state load failed, starting fresh:", e.message);
    const s = freshState(nowMs);
    saveState(s);
    return s;
  }
}

function saveState(state) {
  const tmp = STATE_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, STATE_PATH);
}

// ---------------------------------------------------------------- api fetchers
async function fetchDiscoveryPools() {
  const body = await getJson(DISCOVERY_URL);
  const list = body.data || body.pools || [];
  if (!Array.isArray(list)) throw new Error("discovery_bad_shape");
  return list;
}

// Harga pool sendiri dari DLMM Data API (untuk posisi yang pool-nya keluar
// dari discovery terfilter). Mengembalikan current_price (SOL per token)
// atau null.
async function fetchPoolPriceDlmm(poolAddress) {
  try {
    const body = await getJson(DLMM_POOL_URL + poolAddress);
    const price = Number(body && body.current_price);
    return Number.isFinite(price) && price > 0 ? price : null;
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------- open/close
// Buka posisi paper + tulis thesis journal entry. Mutasi state.
// Mengembalikan posisi, atau null bila kas/slot tidak cukup.
export function openPosition(state, cand, nowMs) {
  if (state.positions.length >= MAX_OPEN) return null;
  const need = SIZE_SOL + RENT_SOL;
  if (state.cashSol < need - 1e-9) return null;
  const ageH = poolAgeHours(cand, nowMs);
  const pos = {
    id: cand.pool + ":" + nowMs,
    pool: cand.pool,
    name: cand.name,
    symbol: cand.symbol,
    mint: cand.mint,
    binStep: cand.binStep,
    bins: BINS,
    depositSol: SIZE_SOL,
    rentSol: RENT_SOL,
    entryTs: nowMs,
    entryIso: iso(nowMs),
    entryPriceSol: cand.priceSol,
    bottomPriceSol: bottomPrice(cand.priceSol, cand.binStep, BINS),
    poolCreatedAtMs: cand.poolCreatedAtMs,
    entryPoolAgeHours: ageH === null ? null : r4(ageH),
    feesAccruedSol: 0,
    lastFeeTs: nowMs,
    lastRatioPct: cand.ratioPct,
    lastPriceSol: cand.priceSol,
    lastValueSol: SIZE_SOL,
    lastValueSpotSol: SIZE_SOL,
    entryTvlUsd: cand.tvlUsd,
    lastTvlUsd: cand.tvlUsd,
    thesis: {
      why:
        "Pool sangat muda (" + (ageH === null ? "?" : ageH.toFixed(2)) + " jam) dan panas: fee/TVL 30m " +
        cand.ratioPct.toFixed(3) + "% >= " + RATIO_MIN_PCT + "%, TVL $" + Math.round(cand.tvlUsd) +
        ", active TVL $" + Math.round(cand.activeTvlUsd) + ". SOL-bid " + BINS +
        " bin di bawah harga; panen fee " + CFG.exits.timestopMinutes + " menit.",
      invalidation: "SL -" + SL_PCT * 100 + "% nilai posisi.",
      target: "Timestop " + CFG.exits.timestopMinutes + " menit dengan fee > kerugian harga.",
      entryRatioPct: cand.ratioPct,
      entryPoolAgeHours: ageH === null ? null : r4(ageH),
      entryTvlUsd: cand.tvlUsd,
      entryActiveTvlUsd: cand.activeTvlUsd,
      entryVolume30mUsd: cand.volume30mUsd,
    },
  };
  state.cashSol = r6(state.cashSol - need);
  state.positions.push(pos);
  state.lastEntryByPool[cand.pool] = nowMs;
  return pos;
}

// Tutup posisi: catat close DUA model distribusi + thesis hasil, kembalikan
// kas (nilai primer + rent). PnL dibulatkan 6 desimal dulu supaya debu
// floating-point tidak mengubah impas jadi loss. Mutasi state.
export function recordClose(state, pos, priceSol, reason, nowMs, solPriceUsd) {
  const valueCal = positionValue(pos, priceSol, "calibrated");
  const valueSpot = positionValue(pos, priceSol, "spot");
  const priceValueCal = priceValueModel(pos, priceSol, "calibrated");
  const pnlSol = r6(valueCal - pos.depositSol);
  const pnlSpotSol = r6(valueSpot - pos.depositSol);
  const pnlPriceSol = r6(priceValueCal - pos.depositSol);
  const close = {
    ts: nowMs,
    iso: iso(nowMs),
    pool: pos.pool,
    name: pos.name,
    symbol: pos.symbol,
    mint: pos.mint,
    entryTs: pos.entryTs,
    exitTs: nowMs,
    holdMin: Math.round((nowMs - pos.entryTs) / 60000),
    entryPriceSol: pos.entryPriceSol,
    exitPriceSol: priceSol,
    binStep: pos.binStep,
    bins: pos.bins,
    sizeSol: pos.depositSol,
    entryPoolAgeHours: pos.entryPoolAgeHours ?? null,
    entryRatioPct: pos.thesis ? pos.thesis.entryRatioPct : null,
    feesSol: r6(pos.feesAccruedSol || 0),
    valueAtCloseSol: r6(valueCal),
    valueSpotAtCloseSol: r6(valueSpot),
    pnlSol,
    pnlSpotSol,
    pnlPriceSol,
    pnlPct: r4(pnlSol / pos.depositSol),
    pnlSpotPct: r4(pnlSpotSol / pos.depositSol),
    pnlUsd: solPriceUsd !== null && solPriceUsd !== undefined ? r4(pnlSol * solPriceUsd) : null,
    reason,
    thesis: pos.thesis,
    thesisResult:
      reason === "SL"
        ? "SL kena: nilai posisi jatuh ke batas bawah; fee tidak cukup menutup dump."
        : "Timestop 25 menit: panen fee selesai, keluar sesuai jadwal.",
  };
  state.closes.push(close);
  state.cashSol = r6(state.cashSol + valueCal + RENT_SOL);
  state.positions = state.positions.filter((p) => p.id !== pos.id);
  return close;
}

// ---------------------------------------------------------------- verdict file
function verdictStatusText(status) {
  if (status === "pass") return "LOLOS (fee-model terkalibrasi + Spot mean >= -1%/trade)";
  if (status === "depends-on-distribution")
    return "BERGANTUNG DISTRIBUSI, BELUM TERBUKTI (terkalibrasi lolos tapi Spot mean < -1%/trade — TIDAK lanjut live)";
  if (status === "no-closes") return "BELUM ADA CLOSE";
  return "GAGAL (bar fee-model tidak tercapai)";
}

function writeVerdictFile(state, two, note) {
  const date = sgDate(Date.now());
  const file = path.join(DIR, "verdict-youngpool-" + date + ".md");
  const sum = closeSummary(state.closes);
  const closes = [...state.closes].sort((a, b) => a.ts - b.ts);
  const rows = closes
    .map(
      (c) =>
        "| " + c.iso + " | " + (c.name || c.symbol || c.pool.slice(0, 8)) + " | " + c.reason +
        " | " + c.holdMin + "m | " + (c.pnlPct * 100).toFixed(2) + "% | " +
        (c.pnlSpotPct * 100).toFixed(2) + "% | " + c.feesSol.toFixed(6) + " |"
    )
    .join("\n");
  const md =
    "# Verdict paper-forward SOL CEPAT POOL SANGAT MUDA — " + date + "\n\n" +
    "- Catatan: " + note + "\n" +
    "- Start: " + state.startedAtIso + " | Close: " + state.closes.length +
    " | Posisi terbuka tersisa: " + state.positions.length +
    " | Ekuitas: " + equity(state).toFixed(6) + " SOL\n" +
    "- **Status: " + verdictStatusText(two.status) + "**\n\n" +
    "## Dua model distribusi\n\n" +
    "| Model | n | WR | PF | Mean/trade | Total PnL |\n|---|---|---|---|---|---|\n" +
    "| Terkalibrasi (primer) | " + two.cal.n + " | " + (two.cal.wr * 100).toFixed(1) + "% | " +
    two.cal.pf + " | " + (two.cal.meanPct * 100).toFixed(2) + "% | " + two.cal.totalPnlSol + " SOL |\n" +
    "| Spot-uniform (sensitivitas) | " + two.spot.n + " | " + (two.spot.wr * 100).toFixed(1) + "% | " +
    two.spot.pf + " | " + (two.spot.meanPct * 100).toFixed(2) + "% | " + two.spot.totalPnlSol + " SOL |\n\n" +
    "Bar: WR >" + WR_BAR * 100 + "% + PF >" + PF_BAR + " (terkalibrasi); Spot mean >= " +
    SPOT_MEAN_FLOOR_PCT * 100 + "%/trade. Bar price-only tidak dipakai (struktural mustahil SOL-bid).\n\n" +
    "## Ringkasan\n\n" +
    "- Hold median: " + sum.medianHoldMin + " menit\n" +
    "- Fee total: " + sum.feeTotalSol + " SOL | Harga total: " + sum.priceTotalSol + " SOL\n" +
    "- Alasan exit: " + JSON.stringify(sum.reasons) + "\n\n" +
    "## Close\n\n" +
    "| Waktu (UTC) | Pool | Exit | Hold | PnL terkalibrasi | PnL Spot | Fee SOL |\n" +
    "|---|---|---|---|---|---|---|\n" + rows + "\n";
  fs.writeFileSync(file, md, "utf8");
  return file;
}

// Cek pemicu verdict/total-stop; tulis file verdict sekali saat terpicu dan
// hentikan entry baru (exit posisi terbuka tetap dikelola sampai tutup).
function maybeTriggerVerdict(state, nowMs) {
  if (state.verdictWrittenAt) return null;
  const stopped = totalStopHit(state);
  const triggered = verdictTriggered(state.closes.length, state.startedAt, nowMs);
  if (!stopped && !triggered) return null;
  const two = verdictTwoModel(state.closes);
  const note = stopped
    ? "TOTAL STOP kena (ekuitas < " + TOTAL_STOP_EQUITY_SOL + " SOL)."
    : state.closes.length >= VERDICT_CLOSES
      ? VERDICT_CLOSES + " close tercapai."
      : VERDICT_DAYS + " hari tercapai.";
  const file = writeVerdictFile(state, two, note);
  state.verdict = { ...two, note, at: nowMs, file: path.basename(file) };
  state.verdictWrittenAt = nowMs;
  state.totalStopHit = stopped;
  state.entriesStopped = true;
  return two;
}

// ---------------------------------------------------------------- tick
async function runTick() {
  const nowMs = Date.now();
  const locked = acquireLock(LOCK_PATH);
  if (!locked) {
    console.log(JSON.stringify({ ts: iso(nowMs), locked: true, reason: "another tick holds the lock; will retry next tick" }));
    return;
  }
  try {
    const state = loadState(nowMs);
    state.ticks += 1;
    state.lastTickAt = nowMs;

    let pools = [];
    let discoveryError = null;
    try {
      pools = await fetchDiscoveryPools();
    } catch (e) {
      discoveryError = e.message;
    }
    const byPool = new Map();
    let solPriceUsd = state.lastSolPriceUsd;
    for (const raw of pools) {
      const cand = normalizePool(raw);
      if (!cand) continue;
      byPool.set(cand.pool, cand);
      if (cand.solPriceUsd !== null && cand.solPriceUsd > 0) solPriceUsd = cand.solPriceUsd;
    }
    if (solPriceUsd !== null) state.lastSolPriceUsd = solPriceUsd;

    const events = [];

    // --- kelola posisi terbuka: harga -> ratio LOCF -> akru fee -> exit ---
    for (const pos of [...state.positions]) {
      const cand = byPool.get(pos.pool);
      let price = cand ? cand.priceSol : null;
      let priceSource = cand ? "discovery" : null;
      if (cand && cand.ratioPct !== null) pos.lastRatioPct = cand.ratioPct;
      if (price === null) {
        price = await fetchPoolPriceDlmm(pos.pool);
        priceSource = price !== null ? "dlmm-datapi" : null;
      }
      if (price === null) {
        // Tanpa harga: tidak akru fee, tidak evaluasi SL.
        // Timestop tetap dievaluasi dengan harga terakhir yang diketahui.
        if (nowMs - pos.entryTs >= TIMESTOP_MS && pos.lastPriceSol) {
          const close = recordClose(state, pos, pos.lastPriceSol, "TIMESTOP", nowMs, solPriceUsd);
          events.push({ type: "close", pool: pos.pool, reason: "TIMESTOP", pnlPct: close.pnlPct, note: "harga tidak tersedia, pakai harga terakhir" });
        } else {
          pos.lastFeeTs = nowMs; // jangan akru fee untuk periode tanpa harga
          events.push({ type: "no-price", pool: pos.pool });
        }
        continue;
      }
      pos.lastPriceSol = price;
      pos.lastPriceSource = priceSource;
      if (cand && cand.tvlUsd !== null) pos.lastTvlUsd = cand.tvlUsd;
      accrueFee(pos, price, pos.lastRatioPct, nowMs);
      pos.lastValueSol = r6(positionValue(pos, price, "calibrated"));
      pos.lastValueSpotSol = r6(positionValue(pos, price, "spot"));
      const exit = checkExit(pos, price, nowMs);
      if (exit) {
        const close = recordClose(state, pos, price, exit.reason, nowMs, solPriceUsd);
        events.push({
          type: "close", pool: pos.pool, name: pos.name, reason: exit.reason,
          pnlPct: close.pnlPct, pnlSpotPct: close.pnlSpotPct, feesSol: close.feesSol,
        });
      }
    }

    // --- scan entry (berhenti setelah verdict/total-stop terpicu) ---
    const scan = { discoveryPools: pools.length, solPools: byPool.size, pass: 0, opened: 0, skipped: {} };
    if (!state.entriesStopped && !discoveryError) {
      const passing = [];
      for (const cand of byPool.values()) {
        const f = entryFilter(cand, nowMs);
        if (!f.pass) {
          for (const r of f.reasons) scan.skipped[r] = (scan.skipped[r] || 0) + 1;
          continue;
        }
        scan.pass++;
        passing.push(cand);
      }
      // Ranking: ratio tertinggi dulu (pool terpanas lebih dulu).
      passing.sort((a, b) => b.ratioPct - a.ratioPct);
      for (const cand of passing) {
        if (state.positions.length >= MAX_OPEN) {
          scan.skipped["max-open"] = (scan.skipped["max-open"] || 0) + 1;
          continue;
        }
        const elig = poolEligible(state, cand.pool, nowMs);
        if (!elig.ok) {
          scan.skipped[elig.reason] = (scan.skipped[elig.reason] || 0) + 1;
          continue;
        }
        const pos = openPosition(state, cand, nowMs);
        if (!pos) {
          scan.skipped["no-cash"] = (scan.skipped["no-cash"] || 0) + 1;
          continue;
        }
        scan.opened++;
        events.push({
          type: "open", pool: cand.pool, name: cand.name, ratioPct: cand.ratioPct,
          poolAgeHours: pos.entryPoolAgeHours, priceSol: cand.priceSol, binStep: cand.binStep,
        });
      }
    }
    state.lastScan = { ts: nowMs, iso: iso(nowMs), ...scan, discoveryError };

    const two = maybeTriggerVerdict(state, nowMs);
    if (two) events.push({ type: "verdict", status: two.status, note: state.verdict.note });

    saveState(state);
    console.log(JSON.stringify({
      ts: iso(nowMs),
      tick: state.ticks,
      equitySol: r6(equity(state)),
      cashSol: state.cashSol,
      open: state.positions.length,
      closes: state.closes.length,
      scan,
      events,
    }));
  } finally {
    releaseLock(LOCK_PATH);
  }
}

// ---------------------------------------------------------------- verdict CLI
function runVerdict() {
  const nowMs = Date.now();
  const state = loadState(nowMs);
  const two = verdictTwoModel(state.closes);
  const sum = closeSummary(state.closes);
  const days = (nowMs - state.startedAt) / 86400000;
  console.log("Paper-forward SOL CEPAT POOL SANGAT MUDA — status");
  console.log("Start: " + state.startedAtIso + " (" + days.toFixed(2) + " hari)");
  console.log("Ekuitas: " + equity(state).toFixed(6) + " SOL | Kas: " + state.cashSol + " SOL | Terbuka: " + state.positions.length + " | Close: " + state.closes.length + "/" + VERDICT_CLOSES);
  console.log("Terkalibrasi: WR " + (two.cal.wr * 100).toFixed(1) + "% PF " + two.cal.pf + " mean " + (two.cal.meanPct * 100).toFixed(2) + "%/trade total " + two.cal.totalPnlSol + " SOL");
  console.log("Spot-uniform: WR " + (two.spot.wr * 100).toFixed(1) + "% PF " + two.spot.pf + " mean " + (two.spot.meanPct * 100).toFixed(2) + "%/trade total " + two.spot.totalPnlSol + " SOL");
  console.log("Hold median: " + sum.medianHoldMin + " mnt | Fee total: " + sum.feeTotalSol + " SOL | Harga total: " + sum.priceTotalSol + " SOL | Exit: " + JSON.stringify(sum.reasons));
  console.log("Status: " + verdictStatusText(two.status) + (state.entriesStopped ? " (entry dihentikan: verdict/total-stop terpicu)" : ""));
  if (state.verdict) console.log("Verdict tertulis: " + state.verdict.note + " File: " + state.verdict.file);
}

// ---------------------------------------------------------------- self-test
async function runSelfTest() {
  let passed = 0;
  let failed = 0;
  const failures = [];
  function t(name, fn) {
    try {
      const r = fn();
      if (r === true) passed++;
      else {
        failed++;
        failures.push(name + " => " + r);
      }
    } catch (e) {
      failed++;
      failures.push(name + " => THROW: " + e.message);
    }
  }
  const eq = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
  const throws = (fn) => {
    try {
      fn();
      return false;
    } catch (_) {
      return true;
    }
  };
  const NOW = 1800000000000;
  const mkPos = (over = {}) => ({
    id: "poolX:0",
    pool: "poolX",
    name: "TEST-SOL",
    symbol: "TEST",
    mint: "mintX",
    binStep: 100,
    bins: 103,
    depositSol: 0.2,
    rentSol: RENT_SOL,
    entryTs: NOW,
    entryPriceSol: 1,
    bottomPriceSol: bottomPrice(1, 100, 103),
    poolCreatedAtMs: NOW - 3600000,
    entryPoolAgeHours: 1,
    feesAccruedSol: 0,
    lastFeeTs: NOW,
    lastRatioPct: 4,
    lastPriceSol: 1,
    lastValueSol: 0.2,
    lastValueSpotSol: 0.2,
    entryTvlUsd: 50000,
    thesis: { entryRatioPct: 4 },
    ...over,
  });
  const mkCand = (over = {}) => ({
    pool: "poolX",
    name: "TEST-SOL",
    symbol: "TEST",
    mint: "mintX",
    binStep: 100,
    poolCreatedAtMs: NOW - 3600000,
    ratioPct: 4,
    tvlUsd: 50000,
    activeTvlUsd: 20000,
    volume30mUsd: 100000,
    fee30mUsd: 800,
    priceSol: 0.001,
    solPriceUsd: 140,
    ...over,
  });
  const mkState = (over = {}) => ({
    version: 1,
    startedAt: NOW,
    startedAtIso: iso(NOW),
    capitalSol: CAPITAL_SOL,
    cashSol: CAPITAL_SOL,
    positions: [],
    closes: [],
    lastEntryByPool: {},
    ticks: 0,
    verdict: null,
    verdictWrittenAt: null,
    entriesStopped: false,
    ...over,
  });

  // --- config ---
  t("config spek termuat (103 bin, 6 maks, timestop 25m)", () =>
    BINS === 103 && MAX_OPEN === 6 && MAX_PER_POOL === 1 && TIMESTOP_MS === 25 * 60000 &&
    SIZE_SOL === 0.2 && CAPITAL_SOL === 2 && RENT_SOL === 0.0575);
  t("config valid lolos validateConfig", () => validateConfig(JSON.parse(JSON.stringify(CFG))) === CFG || true);
  t("config bins 0 ditolak", () => {
    const c = JSON.parse(JSON.stringify(CFG));
    c.position.bins = 0;
    return throws(() => validateConfig(c));
  });
  t("config umur pool negatif ditolak", () => {
    const c = JSON.parse(JSON.stringify(CFG));
    c.entryFilter.poolAgeMaxHours = -1;
    return throws(() => validateConfig(c));
  });
  t("config timestop 0 ditolak", () => {
    const c = JSON.parse(JSON.stringify(CFG));
    c.exits.timestopMinutes = 0;
    return throws(() => validateConfig(c));
  });
  t("config maks posisi melebihi modal ditolak", () => {
    const c = JSON.parse(JSON.stringify(CFG));
    c.position.maxOpenTotal = 8; // 8 x 0,2575 = 2,06 > 2
    return throws(() => validateConfig(c));
  });
  t("config fee flat ditolak", () => {
    const c = JSON.parse(JSON.stringify(CFG));
    c.fee.mode = "flat";
    return throws(() => validateConfig(c));
  });

  // --- model nilai ---
  t("legValueSol harga di atas entry = deposit penuh", () =>
    eq(legValueSol(0.2, 1, 0.01, 103, 1.5), 0.2));
  t("legValueSol teorema: tidak pernah di atas deposit", () => {
    for (const p of [0.1, 0.5, 0.9, 0.99, 1, 1.01, 2, 10]) {
      if (legValueSol(0.2, 1, 0.01, 103, p) > 0.2 + 1e-12) return "p=" + p;
    }
    return true;
  });
  t("legValueSol harga nol = 0", () => eq(legValueSol(0.2, 1, 0.01, 103, 0), 0));
  t("bottomPrice 103 bin step 100 = 1,01^-103", () =>
    eq(bottomPrice(1, 100, 103), Math.pow(1.01, -103), 1e-12));
  t("bottomPrice 103 bin step 100 sekitar -64% dari entry", () => {
    const b = bottomPrice(1, 100, 103);
    return b > 0.35 && b < 0.37 ? true : "bottom=" + b;
  });
  t("calibrated di antara spot dan deposit", () => {
    const pos = mkPos();
    const vs = priceValueModel(pos, 0.8, "spot");
    const vc = priceValueModel(pos, 0.8, "calibrated");
    return vs < vc && vc < 0.2 ? true : vs + "/" + vc;
  });
  t("calibrated = deposit - (deposit-spot) x 0,3857", () => {
    const pos = mkPos();
    const vs = priceValueModel(pos, 0.8, "spot");
    return eq(priceValueModel(pos, 0.8, "calibrated"), 0.2 - (0.2 - vs) * 0.3857, 1e-12);
  });
  t("positionValue = harga + fee", () => {
    const pos = mkPos({ feesAccruedSol: 0.01 });
    return eq(positionValue(pos, 1.5, "calibrated"), 0.21, 1e-12);
  });

  // --- fee ---
  t("inRangeForFee: di bawah entry di atas bottom", () => {
    const pos = mkPos();
    return inRangeForFee(pos, 0.99) === true && inRangeForFee(pos, 1) === false &&
      inRangeForFee(pos, 1.01) === false && inRangeForFee(pos, 0.1) === false;
  });
  t("accrueFee 5 mnt ratio 4% = 0,2 x 0,04 x 5/30", () => {
    const pos = mkPos();
    const d = accrueFee(pos, 0.99, 4, NOW + 5 * 60000);
    return eq(d, 0.2 * 0.04 * (5 / 30), 1e-12) && eq(pos.feesAccruedSol, d, 1e-12);
  });
  t("accrueFee harga di atas entry = 0", () => {
    const pos = mkPos();
    return accrueFee(pos, 1.05, 4, NOW + 5 * 60000) === 0 && pos.feesAccruedSol === 0;
  });
  t("accrueFee dibatasi cap 10 mnt", () => {
    const pos = mkPos();
    const d = accrueFee(pos, 0.99, 4, NOW + 60 * 60000);
    return eq(d, 0.2 * 0.04 * (10 / 30), 1e-12);
  });
  t("accrueFee ratio null = 0 (fail-closed)", () => {
    const pos = mkPos();
    return accrueFee(pos, 0.99, null, NOW + 5 * 60000) === 0;
  });

  // --- exit ---
  t("checkExit: nilai +5% sebelum timestop = tidak exit (tanpa TP)", () => {
    const pos = mkPos({ feesAccruedSol: 0.01 });
    return checkExit(pos, 1.5, NOW + 10 * 60000) === null;
  });
  t("checkExit: timestop tepat 25 mnt", () => {
    const pos = mkPos();
    return checkExit(pos, 1.5, NOW + 24 * 60000) === null &&
      checkExit(pos, 1.5, NOW + 25 * 60000).reason === "TIMESTOP";
  });
  t("checkExit: SL -10% sebelum timestop", () => {
    const pos = mkPos();
    // harga jauh di bawah bottom: nilai harga cal jauh di bawah 0,18
    const e = checkExit(pos, 0.2, NOW + 5 * 60000);
    return e !== null && e.reason === "SL";
  });
  t("checkExit: SL menang atas timestop (urutan)", () => {
    const pos = mkPos();
    const e = checkExit(pos, 0.2, NOW + 30 * 60000);
    return e !== null && e.reason === "SL";
  });
  t("checkExit: fee menahan SL (nilai total yang dinilai)", () => {
    const pos = mkPos({ feesAccruedSol: 0.05 });
    // harga 0,5: nilai harga cal > 0,13; + fee 0,05 -> di atas 0,18
    return checkExit(pos, 0.5, NOW + 5 * 60000) === null;
  });

  // --- normalize + filter entry ---
  const rawPool = (over = {}) => ({
    pool_address: "poolX",
    name: "TEST-SOL",
    token_x: { address: "mintX", symbol: "TEST" },
    token_y: { address: SOL_MINT, price: 140 },
    dlmm_params: { bin_step: 100 },
    pool_created_at: NOW - 3600000,
    fee_active_tvl_ratio: 4,
    tvl: 50000,
    active_tvl: 20000,
    volume: 100000,
    fee: 800,
    pool_price: 0.001,
    ...over,
  });
  t("normalizePool pool SOL valid", () => {
    const c = normalizePool(rawPool());
    return c !== null && c.pool === "poolX" && c.binStep === 100 && c.poolCreatedAtMs === NOW - 3600000;
  });
  t("normalizePool quote bukan SOL ditolak", () =>
    normalizePool(rawPool({ token_y: { address: "USDCmint", price: 1 } })) === null);
  t("normalizePool pool_created_at detik dikonversi ms", () => {
    const c = normalizePool(rawPool({ pool_created_at: Math.floor((NOW - 3600000) / 1000) }));
    return c !== null && Math.abs(c.poolCreatedAtMs - (NOW - 3600000)) < 1000;
  });
  t("normalizePool created hilang = null (filter menolak)", () => {
    const c = normalizePool(rawPool({ pool_created_at: null }));
    return c !== null && c.poolCreatedAtMs === null && entryFilter(c, NOW).pass === false;
  });
  t("entryFilter lolos spek penuh", () => entryFilter(mkCand(), NOW).pass === true);
  t("entryFilter umur tepat 6 jam gagal (<6)", () =>
    entryFilter(mkCand({ poolCreatedAtMs: NOW - 6 * 3600000 }), NOW).pass === false);
  t("entryFilter umur 5,99 jam lolos", () =>
    entryFilter(mkCand({ poolCreatedAtMs: NOW - 5.99 * 3600000 }), NOW).pass === true);
  t("entryFilter umur masa depan gagal", () =>
    entryFilter(mkCand({ poolCreatedAtMs: NOW + 60000 }), NOW).pass === false);
  t("entryFilter ratio 0,5 lolos, 0,49 gagal, 100 gagal", () =>
    entryFilter(mkCand({ ratioPct: 0.5 }), NOW).pass === true &&
    entryFilter(mkCand({ ratioPct: 0.49 }), NOW).pass === false &&
    entryFilter(mkCand({ ratioPct: 100 }), NOW).pass === false);
  t("entryFilter TVL/activeTVL batas", () =>
    entryFilter(mkCand({ tvlUsd: 7000, activeTvlUsd: 1000 }), NOW).pass === true &&
    entryFilter(mkCand({ tvlUsd: 6999 }), NOW).pass === false &&
    entryFilter(mkCand({ activeTvlUsd: 999 }), NOW).pass === false);
  t("entryFilter field null fail-closed", () =>
    entryFilter(mkCand({ ratioPct: null }), NOW).pass === false &&
    entryFilter(mkCand({ tvlUsd: null }), NOW).pass === false &&
    entryFilter(mkCand({ poolCreatedAtMs: null }), NOW).pass === false);
  t("entryFilter TANPA gate volume (vol 0 tetap lolos)", () =>
    entryFilter(mkCand({ volume30mUsd: 0 }), NOW).pass === true);

  // --- dedup / slot / kas ---
  t("poolEligible dedup 12 jam", () => {
    const s = mkState({ lastEntryByPool: { poolX: NOW - 11 * 3600000 } });
    return poolEligible(s, "poolX", NOW).ok === false &&
      poolEligible(s, "poolX", NOW + 3600000).ok === true;
  });
  t("poolEligible maks 1 per pool", () => {
    const s = mkState({ positions: [mkPos()] });
    return poolEligible(s, "poolX", NOW).ok === false;
  });
  t("openPosition potong kas deposit+rent, catat dedup+thesis", () => {
    const s = mkState();
    const pos = openPosition(s, mkCand(), NOW);
    return pos !== null && eq(s.cashSol, 2 - 0.2 - RENT_SOL, 1e-9) &&
      s.lastEntryByPool.poolX === NOW && pos.bins === 103 &&
      pos.entryPoolAgeHours === 1 && typeof pos.thesis.why === "string";
  });
  t("openPosition kas kurang = null", () => {
    const s = mkState({ cashSol: 0.25 });
    return openPosition(s, mkCand(), NOW) === null && s.positions.length === 0;
  });
  t("openPosition maks 6 terbuka", () => {
    const s = mkState({ cashSol: 10, positions: Array.from({ length: 6 }, (_, i) => mkPos({ id: "p" + i, pool: "p" + i })) });
    return openPosition(s, mkCand(), NOW) === null;
  });

  // --- close dua distribusi ---
  t("recordClose timestop untung fee: PnL cal>0, Spot dicatat, kas kembali", () => {
    const s = mkState({ cashSol: 2 - 0.2 - RENT_SOL });
    const pos = mkPos({ entryPriceSol: 1, feesAccruedSol: 0.008 });
    s.positions = [pos];
    const c = recordClose(s, pos, 0.9, "TIMESTOP", NOW + 25 * 60000, 140);
    return c.pnlSol > 0 && c.pnlSpotSol < c.pnlSol && c.holdMin === 25 &&
      s.positions.length === 0 && eq(s.cashSol, 2 - 0.2 - RENT_SOL + c.valueAtCloseSol + RENT_SOL, 1e-6);
  });
  t("recordClose harga tidak bergerak di atas entry = impas 0", () => {
    const s = mkState({ cashSol: 2 - 0.2 - RENT_SOL });
    const pos = mkPos({ entryPriceSol: 1, feesAccruedSol: 0 });
    s.positions = [pos];
    const c = recordClose(s, pos, 1.2, "TIMESTOP", NOW + 25 * 60000, null);
    return c.pnlSol === 0 && c.pnlSpotSol === 0 && c.pnlUsd === null;
  });
  t("equity = kas + nilai posisi + rent", () => {
    const s = mkState({ cashSol: 1.5, positions: [mkPos({ lastValueSol: 0.21 })] });
    return eq(equity(s), 1.5 + 0.21 + RENT_SOL, 1e-9);
  });

  // --- verdict ---
  const mkClose = (pnl, pnlSpot) => ({
    pnlSol: pnl, pnlSpotSol: pnlSpot,
    pnlPct: pnl / 0.2, pnlSpotPct: pnlSpot / 0.2,
    holdMin: 25, feesSol: 0.005, pnlPriceSol: -0.002, reason: "TIMESTOP",
  });
  t("verdictStats WR/PF/mean", () => {
    const st = verdictStats([mkClose(0.01, 0.005), mkClose(0.01, 0.005), mkClose(-0.01, -0.015)], "pnlSol");
    return st.n === 3 && st.wins === 2 && eq(st.pf, 2, 1e-9) && st.pass === true;
  });
  t("verdictTwoModel pass (cal lolos + Spot mean >= -1%)", () => {
    const closes = Array.from({ length: 20 }, () => mkClose(0.006, 0.003));
    closes.push(mkClose(-0.01, -0.015));
    return verdictTwoModel(closes).status === "pass";
  });
  t("verdictTwoModel depends-on-distribution (Spot mean < -1%)", () => {
    const closes = Array.from({ length: 20 }, () => mkClose(0.006, -0.004));
    closes.push(mkClose(-0.01, -0.02));
    const two = verdictTwoModel(closes);
    return two.cal.pass === true && two.spot.meanPct < -0.01 && two.status === "depends-on-distribution";
  });
  t("verdictTwoModel fail", () => {
    const closes = Array.from({ length: 10 }, () => mkClose(-0.01, -0.015));
    return verdictTwoModel(closes).status === "fail";
  });
  t("verdictTriggered 30 close / 14 hari", () =>
    verdictTriggered(30, NOW, NOW) === true &&
    verdictTriggered(29, NOW, NOW + 13 * 86400000) === false &&
    verdictTriggered(0, NOW, NOW + 14 * 86400000) === true);
  t("totalStopHit ekuitas < 1,4", () =>
    totalStopHit(mkState({ cashSol: 1.39 })) === true &&
    totalStopHit(mkState({ cashSol: 1.4 })) === false);
  t("closeSummary median hold + alasan", () => {
    const sum = closeSummary([mkClose(0.01, 0.005), mkClose(-0.01, -0.015)]);
    return sum.n === 2 && sum.reasons.TIMESTOP === 2 && sum.medianHoldMin === 25;
  });

  // --- lock ---
  t("lock acquire/release", () => {
    const lp = path.join(DIR, ".selftest.lock");
    try { fs.unlinkSync(lp); } catch (_) {}
    const a = acquireLock(lp);
    const b = acquireLock(lp);
    releaseLock(lp);
    const c = acquireLock(lp);
    releaseLock(lp);
    return a === true && b === false && c === true;
  });
  t("lock basi diambil alih", () => {
    const lp = path.join(DIR, ".selftest.lock");
    fs.writeFileSync(lp, JSON.stringify({ pid: 999999, ts: Date.now() - 11 * 60000 }));
    const a = acquireLock(lp);
    releaseLock(lp);
    return a === true;
  });

  console.log("self-test youngpool-sol: " + passed + " lulus, " + failed + " gagal");
  for (const f of failures) console.log("  GAGAL: " + f);
  if (failed > 0) process.exitCode = 1;
}

// ---------------------------------------------------------------- main
const mode = process.argv[2] || "tick";
if (mode === "tick") {
  runTick().catch((e) => {
    console.error(JSON.stringify({ ts: iso(Date.now()), error: e.message }));
    process.exitCode = 1;
  });
} else if (mode === "verdict") {
  runVerdict();
} else if (mode === "self-test") {
  runSelfTest().catch((e) => {
    console.error("self-test error:", e.message);
    process.exitCode = 1;
  });
} else {
  console.error("mode tidak dikenal: " + mode + " (pakai tick | verdict | self-test)");
  process.exitCode = 1;
}
