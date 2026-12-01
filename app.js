const $ = id => document.getElementById(id);
const video = $("video");
const image = $("imageInput");
const canvas = $("overlay");
const ctx = canvas.getContext("2d");

let model = null;
let stream = null;
let running = false;
let source = "none";
let raf = 0;
let lastTime = 0;
let frameCount = 0;
let fps = 0;
let tracks = [];
let nextId = 1;
let lastDetect = 0;
let busy = false;
let lockedIds = new Set();   // شناسه‌هایی که کاربر قفل کرده

// نام‌های فارسی
const names = {
  person: "انسان", bicycle: "دوچرخه", car: "خودرو", motorcycle: "موتورسیکلت",
  airplane: "هواپیما", bus: "اتوبوس", train: "قطار", truck: "کامیون", boat: "قایق",
  bird: "پرنده", cat: "گربه", dog: "سگ", horse: "اسب", sheep: "گوسفند", cow: "گاو",
  elephant: "فیل", bear: "خرس", zebra: "گورخر", giraffe: "زرافه",
  backpack: "کوله‌پشتی", umbrella: "چتر", handbag: "کیف", suitcase: "چمدان",
  bottle: "بطری", cup: "فنجان", chair: "صندلی", couch: "مبل", pottedplant: "گلدان",
  bed: "تخت", diningtable: "میز", tv: "تلویزیون", laptop: "لپ‌تاپ",
  mouse: "ماوس", remote: "کنترل", keyboard: "صفحه‌کلید", cellphone: "موبایل"
};

const classes = [
  "person", "airplane", "bird", "car", "truck", "bus", "motorcycle",
  "bicycle", "boat", "train", "dog", "cat"
];

// ساخت فیلترها
const filters = $("classFilters");
classes.forEach(c => {
  const l = document.createElement("label");
  const i = document.createElement("input");
  i.type = "checkbox";
  i.value = c;
  i.checked = true;
  l.append(i, document.createTextNode(names[c] || c));
  filters.append(l);
});

function setStatus(text, ok = false) {
  $("statusText").textContent = text;
  $("statusDot").style.background = ok ? "#31e77d" : "#7c8b82";
}

function isSecureContext() {
  return window.isSecureContext || location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
}

// نمایش هشدار اگر فایل مستقیم باز شده باشد
function checkSecure() {
  if (!isSecureContext()) {
    $("secureWarning").style.display = "block";
    setStatus("دوربین فقط روی localhost یا HTTPS کار می‌کند");
  }
}

async function loadModel() {
  if (model) return model;
  $("modelStatus").textContent = "در حال بارگذاری مدل…";
  setStatus("بارگذاری مدل");
  try {
    await tf.ready();
    // مدل دقیق‌تر
    model = await cocoSsd.load({ base: "mobilenet_v2" });
    $("modelStatus").textContent = "مدل آماده است";
    setStatus("مدل آماده", true);
    return model;
  } catch (e) {
    $("modelStatus").textContent = "خطا در بارگذاری مدل";
    setStatus("خطای مدل");
    console.error(e);
    throw e;
  }
}

function getDisplayMetrics(el) {
  const nativeW = el.videoWidth || el.naturalWidth || 640;
  const nativeH = el.videoHeight || el.naturalHeight || 480;
  const stage = $("stage");
  const stageW = stage.clientWidth;
  const stageH = stage.clientHeight;

  const scale = Math.min(stageW / nativeW, stageH / nativeH);
  const dispW = nativeW * scale;
  const dispH = nativeH * scale;
  const offsetX = (stageW - dispW) / 2;
  const offsetY = (stageH - dispH) / 2;

  return { nativeW, nativeH, stageW, stageH, scale, dispW, dispH, offsetX, offsetY };
}

function dimensions() {
  const el = source === "image" ? image : video;
  if (!el) return;
  const m = getDisplayMetrics(el);
  canvas.width = m.stageW;
  canvas.height = m.stageH;
}

function startLoop() {
  running = true;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(loop);
}

async function startCamera() {
  try {
    checkSecure();
    if (!isSecureContext()) {
      alert("دوربین فقط روی آدرس‌های امن کار می‌کند.\n\nراه حل:\n1. در پوشه پروژه این دستور را اجرا کنید:\n   python -m http.server 8000\n2. سپس به آدرس http://localhost:8000 بروید.\n\nیا پروژه را روی GitHub Pages بگذارید.");
      return;
    }

    await loadModel();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("مرورگر از دوربین پشتیبانی نمی‌کند");
    }

    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });

    video.srcObject = stream;
    await video.play();
    source = "camera";
    video.style.display = "block";
    image.style.display = "none";
    $("placeholder").style.display = "none";
    $("scanline").style.display = "block";
    dimensions();
    startLoop();
    $("startBtn").disabled = true;
    $("stopBtn").disabled = false;
    $("unlockBtn").disabled = false;
    setStatus("دوربین فعال", true);
  } catch (e) {
    console.error(e);
    alert("امکان فعال‌سازی دوربین وجود ندارد:\n" + e.message);
    setStatus("دوربین در دسترس نیست");
  }
}

function stop() {
  running = false;
  cancelAnimationFrame(raf);
  if (stream) {
    stream.getTracks().forEach(t => t.stop());
    stream = null;
  }
  video.pause();
  video.srcObject = null;
  video.removeAttribute("src");
  image.removeAttribute("src");
  source = "none";
  video.style.display = image.style.display = "none";
  $("placeholder").style.display = "flex";
  $("scanline").style.display = "none";
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;
  tracks = [];
  nextId = 1;
  lockedIds.clear();
  setStatus("متوقف شده");
}

function iou(boxA, boxB) {
  const [x1, y1, w1, h1] = boxA;
  const [x2, y2, w2, h2] = boxB;
  const xa = Math.max(x1, x2);
  const ya = Math.max(y1, y2);
  const xb = Math.min(x1 + w1, x2 + w2);
  const yb = Math.min(y1 + h1, y2 + h2);
  const inter = Math.max(0, xb - xa) * Math.max(0, yb - ya);
  const union = w1 * h1 + w2 * h2 - inter;
  return union <= 0 ? 0 : inter / union;
}

function center(b) {
  return [b[0] + b[2] / 2, b[1] + b[3] / 2];
}

function assignTracks(preds) {
  const now = performance.now();
  const used = new Set();

  for (const p of preds) {
    let best = null;
    let bestScore = 0;

    for (const t of tracks) {
      if (used.has(t.id) || t.class !== p.class) continue;

      const i = iou(p.bbox, t.bbox);
      const c = center(p.bbox);
      const dist = Math.hypot(c[0] - t.x, c[1] - t.y);
      const maxDist = Math.max(90, p.bbox[2] * 1.0);

      const score = i * 0.65 + (1 - Math.min(dist / maxDist, 1)) * 0.35;

      if (score > bestScore && (i > 0.2 || dist < maxDist)) {
        bestScore = score;
        best = t;
      }
    }

    if (best) {
      best.x = center(p.bbox)[0];
      best.y = center(p.bbox)[1];
      best.bbox = [...p.bbox];
      best.last = now;
      best.hits = (best.hits || 0) + 1;
      used.add(best.id);
      p.id = best.id;
    } else {
      const t = {
        id: nextId++,
        class: p.class,
        x: center(p.bbox)[0],
        y: center(p.bbox)[1],
        bbox: [...p.bbox],
        last: now,
        hits: 1
      };
      tracks.push(t);
      used.add(t.id);
      p.id = t.id;
    }
  }

  // ترک‌های قدیمی را حذف کن (به جز قفل‌شده‌ها کمی بیشتر نگه دار)
  tracks = tracks.filter(t => {
    if (lockedIds.has(t.id)) return now - t.last < 3000;
    return now - t.last < 1500;
  });
}

function draw(preds) {
  const el = source === "image" ? image : video;
  const m = getDisplayMetrics(el);

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const allowed = [...filters.querySelectorAll("input:checked")].map(x => x.value);
  const only = $("filterToggle").checked;
  const showBoxes = $("boxesToggle").checked;
  const showIds = $("idsToggle").checked;

  const visible = preds.filter(p => !only || allowed.includes(p.class));

  // اول اشیای غیرقفل، بعد قفل‌شده‌ها را بکش تا روی بقیه بیایند
  const normal = visible.filter(p => !lockedIds.has(p.id));
  const locked = visible.filter(p => lockedIds.has(p.id));

  function drawOne(p, isLocked) {
    const [nx, ny, nw, nh] = p.bbox;
    const x = m.offsetX + nx * m.scale;
    const y = m.offsetY + ny * m.scale;
    const w = nw * m.scale;
    const h = nh * m.scale;

    // رنگ: سبز عادی، زرد قفل‌شده
    const color = isLocked ? "#f5d000" : "#25ef78";
    const shadow = isLocked ? "#f5d000" : "#20ff79";
    const bg = isLocked ? "#c9a000cc" : "#0a9c4dcc";

    ctx.lineWidth = Math.max(2.5, canvas.width / 400);
    ctx.strokeStyle = color;
    ctx.shadowColor = shadow;
    ctx.shadowBlur = isLocked ? 14 : 8;
    ctx.strokeRect(x, y, w, h);
    ctx.shadowBlur = 0;

    // گوشه‌های قفل برای تأکید
    if (isLocked) {
      const corner = Math.min(18, w / 4, h / 4);
      ctx.lineWidth = 3;
      ctx.beginPath();
      // بالا چپ
      ctx.moveTo(x, y + corner); ctx.lineTo(x, y); ctx.lineTo(x + corner, y);
      // بالا راست
      ctx.moveTo(x + w - corner, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + corner);
      // پایین راست
      ctx.moveTo(x + w, y + h - corner); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - corner, y + h);
      // پایین چپ
      ctx.moveTo(x + corner, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - corner);
      ctx.stroke();
    }

    const label = (isLocked ? "🔒 " : "") +
                  (names[p.class] || p.class) + " " +
                  (p.score * 100).toFixed(0) + "%" +
                  (showIds ? " · #" + p.id : "");

    const fontSize = Math.max(13, canvas.width / 65);
    ctx.font = `bold ${fontSize}px Tahoma`;
    const tw = ctx.measureText(label).width + 14;
    const th = Math.max(24, fontSize + 10);

    ctx.fillStyle = bg;
    ctx.fillRect(x, Math.max(0, y - th), tw, th);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, x + 7, Math.max(th - 7, y - 7));
  }

  if (showBoxes) {
    normal.forEach(p => drawOne(p, false));
    locked.forEach(p => drawOne(p, true));
  }

  renderList(visible);
}

function renderList(list) {
  $("objectCount").textContent = toFa(list.length);
  $("detections").innerHTML = "";
  if (!list.length) {
    $("detections").textContent = "هنوز موردی شناسایی نشده است.";
    $("detections").className = "empty";
    return;
  }
  $("detections").className = "";
  list.forEach(p => {
    const d = document.createElement("div");
    d.className = "detection" + (lockedIds.has(p.id) ? " locked" : "");
    const a = document.createElement("b");
    const b = document.createElement("small");
    a.textContent = (lockedIds.has(p.id) ? "🔒 " : "") + (names[p.class] || p.class) + " · #" + p.id;
    b.textContent = (p.score * 100).toFixed(0) + "٪";
    d.append(a, b);
    // کلیک روی لیست هم قفل/آزاد کند
    d.onclick = () => toggleLock(p.id);
    $("detections").append(d);
  });
}

function toFa(n) {
  return String(n).replace(/\d/g, d => "۰۱۲۳۴۵۶۷۸۹"[d]);
}

function toggleLock(id) {
  if (lockedIds.has(id)) {
    lockedIds.delete(id);
  } else {
    lockedIds.add(id);
  }
  $("unlockBtn").disabled = lockedIds.size === 0;
}

// کلیک روی canvas برای قفل کردن
canvas.addEventListener("click", (e) => {
  if (!running || source === "none") return;

  const rect = canvas.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const clickY = e.clientY - rect.top;

  const el = source === "image" ? image : video;
  const m = getDisplayMetrics(el);

  // پیدا کردن نزدیک‌ترین تشخیص
  let best = null;
  let bestDist = Infinity;

  for (const t of tracks) {
    const [nx, ny, nw, nh] = t.bbox;
    const x = m.offsetX + nx * m.scale;
    const y = m.offsetY + ny * m.scale;
    const w = nw * m.scale;
    const h = nh * m.scale;

    // آیا کلیک داخل کادر بوده؟
    if (clickX >= x && clickX <= x + w && clickY >= y && clickY <= y + h) {
      const cx = x + w / 2;
      const cy = y + h / 2;
      const dist = Math.hypot(clickX - cx, clickY - cy);
      if (dist < bestDist) {
        bestDist = dist;
        best = t;
      }
    }
  }

  if (best) {
    toggleLock(best.id);
  }
});

async function loop(ts) {
  if (!running) return;
  raf = requestAnimationFrame(loop);

  const el = source === "image" ? image : video;
  if (!el || !(el.videoWidth || el.naturalWidth)) return;

  if (ts - lastTime >= 1000) {
    fps = frameCount;
    frameCount = 0;
    lastTime = ts;
    $("fps").textContent = toFa(fps);
  }

  if (busy || ts - lastDetect < 100) return;
  busy = true;
  lastDetect = ts;

  try {
    dimensions();
    const threshold = +$("confidence").value / 100;
    const preds = await model.detect(el, 30, threshold);
    assignTracks(preds);
    draw(preds);
    frameCount++;
  } catch (e) {
    console.warn("Detection skipped", e);
  } finally {
    busy = false;
  }
}

// رویدادها
$("startBtn").onclick = startCamera;
$("stopBtn").onclick = stop;

$("confidence").oninput = e => {
  $("confLabel").textContent = toFa(e.target.value) + "٪";
  $("thresholdValue").textContent = toFa(e.target.value) + "٪";
};

$("clearBtn").onclick = () => {
  $("detections").textContent = "فهرست پاک شد.";
  $("detections").className = "empty";
  tracks = [];
  nextId = 1;
  lockedIds.clear();
  $("unlockBtn").disabled = true;
};

$("unlockBtn").onclick = () => {
  lockedIds.clear();
  $("unlockBtn").disabled = true;
};

$("fileInput").onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;

  stop();
  await loadModel();

  const url = URL.createObjectURL(f);
  $("placeholder").style.display = "none";

  if (f.type.startsWith("video/")) {
    source = "video";
    video.srcObject = null;
    video.src = url;
    video.loop = true;
    video.controls = true;
    video.muted = true;
    video.style.display = "block";
    image.style.display = "none";
    await new Promise(r => { video.onloadedmetadata = r; });
    await video.play().catch(() => {});
  } else {
    source = "image";
    image.src = url;
    image.style.display = "block";
    video.style.display = "none";
    await new Promise(r => { image.onload = r; });
  }

  dimensions();
  $("scanline").style.display = "block";
  $("startBtn").disabled = true;
  $("stopBtn").disabled = false;
  $("unlockBtn").disabled = false;
  setStatus("تحلیل فایل", true);
  startLoop();
};

window.addEventListener("resize", () => {
  if (source !== "none") dimensions();
});

// چک اولیه
checkSecure();
loadModel().catch(() => {});
