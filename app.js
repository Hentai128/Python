const $ = id => document.getElementById(id);
const video = $("video"), image = $("imageInput"), canvas = $("overlay"), ctx = canvas.getContext("2d");
let model = null, stream = null, running = false, source = "none";
let raf = 0, lastTime = 0, frameCount = 0, fps = 0;
let tracks = [], nextId = 1, lastDetect = 0, busy = false;

// نام‌های فارسی کلاس‌های COCO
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

// کلاس‌های قابل فیلتر (موارد مهم و عمومی)
const classes = [
  "airplane", "bird", "car", "truck", "bus", "motorcycle", "bicycle",
  "boat", "train", "person", "dog", "cat"
];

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

function setStatus(t, ok = false) {
  $("statusText").textContent = t;
  $("statusDot").style.background = ok ? "#31e77d" : "#7c8b82";
}

async function loadModel() {
  if (model) return model;
  $("modelStatus").textContent = "در حال بارگذاری مدل…";
  setStatus("بارگذاری مدل");
  try {
    await tf.ready();
    // mobilenet_v2 دقت بالاتری نسبت به lite دارد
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

// محاسبه ابعاد واقعی نمایش با در نظر گرفتن object-fit: contain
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
  const m = getDisplayMetrics(el);
  // canvas را دقیقاً به اندازه stage می‌کنیم تا مختصات نمایشی درست باشد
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
    await loadModel();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("مرورگر از دوربین پشتیبانی نمی‌کند یا اتصال امن (HTTPS) نیست");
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
    setStatus("دوربین فعال", true);
  } catch (e) {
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
  setStatus("متوقف شده");
}

// محاسبه IoU دو جعبه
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

// رهگیری بهبودیافته با ترکیب IoU و فاصله مرکز
function assignTracks(preds) {
  const now = performance.now();
  const used = new Set();

  // اول سعی می‌کنیم با IoU بالا مچ کنیم
  for (const p of preds) {
    let best = null;
    let bestScore = 0;

    for (const t of tracks) {
      if (used.has(t.id) || t.class !== p.class) continue;

      const i = iou(p.bbox, t.bbox);
      const c = center(p.bbox);
      const dist = Math.hypot(c[0] - t.x, c[1] - t.y);
      const maxDist = Math.max(80, p.bbox[2] * 0.9);

      // امتیاز ترکیبی
      const score = i * 0.7 + (1 - Math.min(dist / maxDist, 1)) * 0.3;

      if (score > bestScore && (i > 0.25 || dist < maxDist)) {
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

  // حذف ترک‌های قدیمی
  tracks = tracks.filter(t => now - t.last < 1400);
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

  if (showBoxes) {
    for (const p of visible) {
      // تبدیل مختصات native به مختصات نمایشی روی canvas
      const [nx, ny, nw, nh] = p.bbox;
      const x = m.offsetX + nx * m.scale;
      const y = m.offsetY + ny * m.scale;
      const w = nw * m.scale;
      const h = nh * m.scale;

      ctx.lineWidth = Math.max(2, canvas.width / 450);
      ctx.strokeStyle = "#25ef78";
      ctx.shadowColor = "#20ff79";
      ctx.shadowBlur = 8;
      ctx.strokeRect(x, y, w, h);
      ctx.shadowBlur = 0;

      const label = `${names[p.class] || p.class} ${(p.score * 100).toFixed(0)}%` +
                    (showIds ? ` · #${p.id}` : "");
      const fontSize = Math.max(12, canvas.width / 70);
      ctx.font = `bold ${fontSize}px Tahoma`;
      const tw = ctx.measureText(label).width + 12;
      const th = Math.max(22, fontSize + 8);

      ctx.fillStyle = "#0a9c4dcc";
      ctx.fillRect(x, Math.max(0, y - th), tw, th);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, x + 6, Math.max(th - 6, y - 6));
    }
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
    d.className = "detection";
    const a = document.createElement("b");
    const b = document.createElement("small");
    a.textContent = (names[p.class] || p.class) + " · #" + p.id;
    b.textContent = (p.score * 100).toFixed(0) + "٪";
    d.append(a, b);
    $("detections").append(d);
  });
}

function toFa(n) {
  return String(n).replace(/\d/g, d => "۰۱۲۳۴۵۶۷۸۹"[d]);
}

async function loop(ts) {
  if (!running) return;
  raf = requestAnimationFrame(loop);

  const el = source === "image" ? image : video;
  if (!el || !(el.videoWidth || el.naturalWidth)) return;

  // به‌روزرسانی FPS
  if (ts - lastTime >= 1000) {
    fps = frameCount;
    frameCount = 0;
    lastTime = ts;
    $("fps").textContent = toFa(fps);
  }

  // محدود کردن نرخ تشخیص برای عملکرد بهتر
  if (busy || ts - lastDetect < 110) return;
  busy = true;
  lastDetect = ts;

  try {
    // ابعاد canvas را هر فریم همگام نگه می‌داریم
    dimensions();

    const threshold = +$("confidence").value / 100;
    // تشخیص روی رزولوشن اصلی المان
    const preds = await model.detect(el, 25, threshold);
    assignTracks(preds);
    draw(preds);
    frameCount++;
  } catch (e) {
    console.warn("Detection frame skipped", e);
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
    await new Promise(r => {
      video.onloadedmetadata = r;
    });
    await video.play().catch(() => {});
  } else {
    source = "image";
    image.src = url;
    image.style.display = "block";
    video.style.display = "none";
    await new Promise(r => {
      image.onload = r;
    });
  }

  dimensions();
  $("scanline").style.display = "block";
  $("startBtn").disabled = true;
  $("stopBtn").disabled = false;
  setStatus("تحلیل فایل", true);
  startLoop();
};

window.addEventListener("resize", () => {
  if (source !== "none") dimensions();
});

// بارگذاری اولیه مدل در پس‌زمینه (اختیاری)
loadModel().catch(() => {});
