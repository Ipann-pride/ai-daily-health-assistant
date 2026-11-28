const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const FAIL_SIMPANAN = path.join(__dirname, 'data_simpanan.json');

// Token Blynk disimpan secara sulit di pelayan sahaja (tidak didedahkan kepada pelayar awam)
const BLYNK_TOKEN = "3In91qdfFOfqnszuSIPjs66bpS1u6Df6";
const BLYNK_SERVER = "https://blynk.cloud/external/api";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let dataPrototaip = {
  bmr: 0,
  keperluan: 0,
  diambil: 0,
  baki: 0,
  air: 0,
  bahasa: 'bm',
  amaran: '',
  versiWeb: 0,
  perluSyncKeEsp: false,
  masaKemaskini: 0
};

let blynkOnline = false;
let kunciTindihBlynkHingga = 0;

if (fs.existsSync(FAIL_SIMPANAN)) {
  try {
    const kandungan = fs.readFileSync(FAIL_SIMPANAN, 'utf8');
    dataPrototaip = { ...dataPrototaip, ...JSON.parse(kandungan) };
  } catch (err) {
    console.error('Gagal membaca data_simpanan.json:', err.message);
  }
}

function simpanDataKeFail() {
  try {
    fs.writeFileSync(FAIL_SIMPANAN, JSON.stringify(dataPrototaip, null, 2), 'utf8');
  } catch (err) {
    console.error('Gagal menyimpan data_simpanan.json:', err.message);
  }
}

// Semak sama ada peranti bersambung pada Wi-Fi / Hotspot tempatan yang sama
function adalahRangkaianTempatan(req) {
  // Jika permintaan datang melalui Cloudflare Tunnel atau proksi luar, tolak kawalan perkakasan
  if (req.headers['cf-connecting-ip'] || req.headers['cf-ray'] || req.headers['x-forwarded-for']) {
    return false;
  }

  const rawIp = req.socket?.remoteAddress || req.ip || '';
  const ip = rawIp.replace(/^::ffff:/, '');

  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(ip)) return true;

  return false;
}

async function hantarKeBlynk() {
  kunciTindihBlynkHingga = Date.now() + 6000;
  try {
    const url = `${BLYNK_SERVER}/batch/update?token=${BLYNK_TOKEN}` +
      `&V0=${Math.round(dataPrototaip.bmr)}` +
      `&V1=${Math.round(dataPrototaip.keperluan)}` +
      `&V2=${Math.round(dataPrototaip.diambil)}` +
      `&V3=${Math.round(dataPrototaip.baki)}` +
      `&V4=${Math.round(dataPrototaip.air)}`;
    const res = await fetch(url);
    blynkOnline = res.ok;
  } catch (e) {
    blynkOnline = false;
  }
}

async function bacaDariBlynk() {
  if (Date.now() < kunciTindihBlynkHingga) return;
  try {
    const url = `${BLYNK_SERVER}/get?token=${BLYNK_TOKEN}&V0&V1&V2&V3&V4`;
    const res = await fetch(url);
    if (!res.ok) {
      blynkOnline = false;
      return;
    }
    blynkOnline = true;
    if (Date.now() < kunciTindihBlynkHingga) return;

    const d = await res.json();
    const bmrBlynk = Number(d.V0) || 0;
    const perluBlynk = Number(d.V1) || 0;
    const diambilBlynk = Number(d.V2) || 0;
    const bakiBlynk = Number(d.V3) || 0;
    const airBlynk = Math.max(0, Math.min(2500, Number(d.V4) || 0));

    let adaPerubahan = false;
    if (bmrBlynk > 0 && diambilBlynk > Math.round(dataPrototaip.diambil)) {
      dataPrototaip.bmr = bmrBlynk;
      dataPrototaip.keperluan = perluBlynk;
      dataPrototaip.diambil = diambilBlynk;
      dataPrototaip.baki = bakiBlynk;
      adaPerubahan = true;
    }
    if (airBlynk > Math.round(dataPrototaip.air)) {
      dataPrototaip.air = airBlynk;
      adaPerubahan = true;
    }

    if (adaPerubahan) {
      dataPrototaip.versiWeb += 1;
      dataPrototaip.perluSyncKeEsp = true;
      simpanDataKeFail();
    }
  } catch (e) {
    blynkOnline = false;
  }
}

// Segerak dengan Blynk secara berkala dari pelayan tempatan
setInterval(bacaDariBlynk, 3000);

// 1. Endpoint untuk ESP32-S3 (Hanya Wi-Fi yang sama)
app.post('/api/data-esp32', async (req, res) => {
  if (!adalahRangkaianTempatan(req)) {
    return res.status(403).json({ status: 'DITOLAK', mesej: 'Akses Wi-Fi tempatan sahaja.' });
  }

  const { bmr, keperluan, diambil, baki, air, bahasa, amaran, versiDiterima } = req.body || {};

  if (dataPrototaip.perluSyncKeEsp && (Number(versiDiterima) || 0) < dataPrototaip.versiWeb) {
    dataPrototaip.masaKemaskini = Date.now();
    return res.json({
      status: 'SYNC_WEB',
      versiWeb: dataPrototaip.versiWeb,
      bmr: dataPrototaip.bmr,
      keperluan: dataPrototaip.keperluan,
      diambil: dataPrototaip.diambil,
      baki: dataPrototaip.baki,
      air: dataPrototaip.air,
      bahasa: dataPrototaip.bahasa
    });
  }

  dataPrototaip = {
    ...dataPrototaip,
    bmr: Number(bmr) || 0,
    keperluan: Number(keperluan) || 0,
    diambil: Number(diambil) || 0,
    baki: Number(baki) || 0,
    air: air !== undefined ? Math.max(0, Math.min(2500, Number(air) || 0)) : dataPrototaip.air,
    bahasa: (bahasa === 'bi' || bahasa === 'bm') ? bahasa : dataPrototaip.bahasa,
    amaran: amaran || '',
    perluSyncKeEsp: false,
    masaKemaskini: Date.now()
  };

  simpanDataKeFail();
  await hantarKeBlynk();
  res.json({ status: 'OK' });
});

// 2. Endpoint bacaan data untuk Web App
app.get('/api/data-esp32', (req, res) => {
  if (!adalahRangkaianTempatan(req)) {
    return res.json({
      aksesLokal: false,
      mesej: 'Mod Awam: Kawalan ESP32 & Blynk dikunci untuk Wi-Fi tempatan sahaja.'
    });
  }

  res.json({
    aksesLokal: true,
    blynkOnline,
    ...dataPrototaip
  });
});

// 3. Endpoint kemas kini dari Web App (Hanya Wi-Fi yang sama boleh kawal ESP32 & Blynk)
app.post('/api/kemaskini-web', async (req, res) => {
  if (!adalahRangkaianTempatan(req)) {
    return res.status(403).json({
      status: 'DITOLAK',
      mesej: 'Hanya peranti dalam Wi-Fi yang sama boleh mengawal ESP32 & Blynk.'
    });
  }

  const { bmr, keperluan, diambil, baki, air, bahasa } = req.body || {};

  dataPrototaip = {
    ...dataPrototaip,
    bmr: bmr !== undefined ? Number(bmr) || 0 : dataPrototaip.bmr,
    keperluan: keperluan !== undefined ? Number(keperluan) || 0 : dataPrototaip.keperluan,
    diambil: diambil !== undefined ? Number(diambil) || 0 : dataPrototaip.diambil,
    baki: baki !== undefined ? Number(baki) || 0 : dataPrototaip.baki,
    air: air !== undefined ? Math.max(0, Math.min(2500, Number(air) || 0)) : dataPrototaip.air,
    bahasa: (bahasa === 'bi' || bahasa === 'bm') ? bahasa : dataPrototaip.bahasa,
    versiWeb: dataPrototaip.versiWeb + 1,
    perluSyncKeEsp: true
  };

  simpanDataKeFail();
  await hantarKeBlynk();
  res.json({ status: 'OK', data: dataPrototaip });
});

// 4. Endpoint Reset Sistem (Hanya Wi-Fi yang sama)
app.post('/api/reset', async (req, res) => {
  if (!adalahRangkaianTempatan(req)) {
    return res.status(403).json({
      status: 'DITOLAK',
      mesej: 'Hanya peranti dalam Wi-Fi yang sama boleh reset ESP32 & Blynk.'
    });
  }

  dataPrototaip = {
    ...dataPrototaip,
    bmr: 0,
    keperluan: 0,
    diambil: 0,
    baki: 0,
    air: 0,
    amaran: '',
    versiWeb: dataPrototaip.versiWeb + 1,
    perluSyncKeEsp: true
  };

  simpanDataKeFail();
  await hantarKeBlynk();
  res.json({ status: 'RESET_OK' });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Pelayan aktif di port ${PORT} (Kawalan ESP32 & Blynk dikunci untuk Wi-Fi sama sahaja)`);
});