if (window['pdfjsLib']) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const canvas = document.getElementById('editorCanvas');
const ctx = canvas.getContext('2d');
const emptyState = document.getElementById('emptyState');
const overlayControls = document.getElementById('overlayControls');
const pageNav = document.getElementById('pageNav');

let pages = [];
let currentPageIdx = 0;
let activeLayerIdx = -1;
let showSelectionBox = true;

let dragMode = null;
let dragStart = { x: 0, y: 0, lx: 0, ly: 0, scale: 1, dist: 1 };

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.remove('show'), 2400);
}

function currentPage() { return pages[currentPageIdx] || null; }

function activeLayer() {
  const p = currentPage();
  if (!p || activeLayerIdx < 0 || activeLayerIdx >= p.layers.length) return null;
  return p.layers[activeLayerIdx];
}

function loadFileAsImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function loadPdfFileAsPages(file) {
  if (!window['pdfjsLib']) {
    throw new Error('Không tải được thư viện đọc PDF. Vui lòng kiểm tra kết nối mạng.');
  }
  const arrayBuf = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuf });
  const pdfDoc = await loadingTask.promise;
  const loadedPages = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const unscaledViewport = page.getViewport({ scale: 1.0 });
    const targetWidth = 1440;
    const scale = targetWidth / Math.max(1, unscaledViewport.width);
    const viewport = page.getViewport({ scale });

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = Math.round(viewport.width);
    tempCanvas.height = Math.round(viewport.height);
    const tctx = tempCanvas.getContext('2d');
    tctx.fillStyle = '#ffffff';
    tctx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);

    await page.render({ canvasContext: tctx, viewport }).promise;

    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = reject;
      im.src = tempCanvas.toDataURL('image/jpeg', 0.94);
    });

    loadedPages.push({ baseImg: img, layers: [] });
  }
  return loadedPages;
}

function rebuildLayerProcessedCanvas(layer) {
  const src = layer.rawImg;
  const off = document.createElement('canvas');
  off.width = src.naturalWidth || src.width;
  off.height = src.naturalHeight || src.height;
  const octx = off.getContext('2d');
  octx.drawImage(src, 0, 0);

  if (layer.removeBg || layer.tint !== 'original') {
    const imgData = octx.getImageData(0, 0, off.width, off.height);
    const d = imgData.data;
    const thresh = layer.threshold;
    let tr = 0, tg = 0, tb = 0;
    const useTint = layer.tint !== 'original';
    if (useTint) {
      const hex = layer.tint.replace('#', '');
      tr = parseInt(hex.substring(0, 2), 16);
      tg = parseInt(hex.substring(2, 4), 16);
      tb = parseInt(hex.substring(4, 6), 16);
    }

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i+1], b = d[i+2], a = d[i+3];
      if (a === 0) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      if (layer.removeBg) {
        if (lum >= thresh) {
          d[i+3] = 0;
          continue;
        } else if (lum > thresh - 35) {
          const factor = (thresh - lum) / 35;
          d[i+3] = Math.round(a * factor);
        }
      }
      if (useTint && d[i+3] > 0) {
        d[i] = tr;
        d[i+1] = tg;
        d[i+2] = tb;
      }
    }
    octx.putImageData(imgData, 0, 0);
  }
  layer.processed = off;
}

function updateOverlayButtonState() {
  const hasDoc = pages.length > 0;
  const overlayLabel = document.getElementById('overlayLabel');
  const overlayInput = document.getElementById('overlayInput');
  if (overlayLabel) {
    overlayLabel.classList.toggle('disabled', !hasDoc);
  }
  if (overlayInput) {
    overlayInput.disabled = !hasDoc;
  }
}

function switchToPage(idx) {
  if (idx < 0 || idx >= pages.length) return;
  currentPageIdx = idx;
  const p = pages[currentPageIdx];
  canvas.width = p.baseImg.naturalWidth || p.baseImg.width;
  canvas.height = p.baseImg.naturalHeight || p.baseImg.height;
  canvas.style.display = 'block';
  emptyState.style.display = 'none';
  document.getElementById('btnReset').style.display = 'inline-flex';
  updateOverlayButtonState();

  pageNav.classList.toggle('visible', pages.length > 1);
  document.getElementById('pageIndicator').textContent = `Trang ${currentPageIdx + 1} / ${pages.length}`;
  document.getElementById('btnPrevPage').disabled = currentPageIdx <= 0;
  document.getElementById('btnNextPage').disabled = currentPageIdx >= pages.length - 1;

  activeLayerIdx = p.layers.length > 0 ? p.layers.length - 1 : -1;
  syncControlsUI();
  render();
}

function setNewPages(newPages) {
  pages = newPages;
  switchToPage(0);
}

function ensureCurrentPage() {
  if (pages.length > 0) return currentPage();
  const blank = document.createElement('canvas');
  blank.width = 1240;
  blank.height = 1754;
  const bctx = blank.getContext('2d');
  bctx.fillStyle = '#ffffff';
  bctx.fillRect(0, 0, blank.width, blank.height);
  const img = new Image();
  img.src = blank.toDataURL('image/jpeg', 0.95);
  pages = [{ baseImg: img, layers: [] }];
  switchToPage(0);
  return pages[0];
}

function addOverlayToCurrentPage(img, opts = {}) {
  const p = ensureCurrentPage();
  const iw = img.naturalWidth || img.width;
  const widthRatio = opts.widthRatio || 0.35;
  const scale = (canvas.width * widthRatio) / Math.max(1, iw);

  const layer = {
    rawImg: img,
    processed: null,
    x: opts.x !== undefined ? opts.x : canvas.width * 0.65,
    y: opts.y !== undefined ? opts.y : canvas.height * 0.78,
    scale: scale,
    baseScale: canvas.width / Math.max(1, iw),
    rotation: 0,
    opacity: 1,
    removeBg: opts.removeBg !== undefined ? opts.removeBg : false,
    threshold: 215,
    tint: opts.tint || 'original'
  };
  rebuildLayerProcessedCanvas(layer);
  p.layers.push(layer);
  activeLayerIdx = p.layers.length - 1;
  syncControlsUI();
  render();
}

function syncControlsUI() {
  const l = activeLayer();
  if (!l) {
    overlayControls.classList.remove('visible');
    return;
  }
  const p = currentPage();
  overlayControls.classList.add('visible');
  document.getElementById('ctrlPageNum').textContent = `${currentPageIdx + 1}`;
  document.getElementById('layerCount').textContent = `${activeLayerIdx + 1}/${p.layers.length}`;

  const bgBtn = document.getElementById('btnToggleBg');
  bgBtn.textContent = l.removeBg ? '✨ Tách nền trắng: BẬT' : '✨ Tách nền trắng: TẮT';
  bgBtn.classList.toggle('active', l.removeBg);
  document.getElementById('thresholdRow').style.display = l.removeBg ? 'flex' : 'none';
  document.getElementById('thresholdSlider').value = l.threshold;

  const pct = Math.round((l.scale / l.baseScale) * 100);
  document.getElementById('scaleSlider').value = Math.max(5, Math.min(150, pct));
  document.getElementById('rotateSlider').value = Math.round(l.rotation);
  document.getElementById('opacitySlider').value = Math.round(l.opacity * 100);

  document.querySelectorAll('[data-tint]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tint === l.tint);
  });
}

function renderPageToCanvas(pageObj, targetCanvas, withSelection) {
  const tctx = targetCanvas.getContext('2d');
  targetCanvas.width = pageObj.baseImg.naturalWidth || pageObj.baseImg.width;
  targetCanvas.height = pageObj.baseImg.naturalHeight || pageObj.baseImg.height;
  tctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
  tctx.drawImage(pageObj.baseImg, 0, 0, targetCanvas.width, targetCanvas.height);

  pageObj.layers.forEach((l, idx) => {
    const img = l.processed || l.rawImg;
    const w = img.width * l.scale;
    const h = img.height * l.scale;

    tctx.save();
    tctx.translate(l.x, l.y);
    tctx.rotate((l.rotation * Math.PI) / 180);
    tctx.globalAlpha = l.opacity;
    tctx.drawImage(img, -w / 2, -h / 2, w, h);

    if (withSelection && idx === activeLayerIdx) {
      tctx.globalAlpha = 1;
      const pad = Math.max(6, targetCanvas.width * 0.006);
      const lineW = Math.max(2, targetCanvas.width * 0.0025);
      tctx.strokeStyle = '#007aff';
      tctx.lineWidth = lineW;
      tctx.setLineDash([lineW * 3, lineW * 2]);
      tctx.strokeRect(-w / 2 - pad, -h / 2 - pad, w + pad * 2, h + pad * 2);
      tctx.setLineDash([]);

      const handleR = Math.max(12, targetCanvas.width * 0.016);
      tctx.fillStyle = '#007aff';
      tctx.beginPath();
      tctx.arc(w / 2 + pad, h / 2 + pad, handleR, 0, Math.PI * 2);
      tctx.fill();
      tctx.strokeStyle = '#ffffff';
      tctx.lineWidth = lineW;
      tctx.stroke();
    }
    tctx.restore();
  });
}

function render() {
  const p = currentPage();
  if (!p) return;
  renderPageToCanvas(p, canvas, showSelectionBox);
}

function clientToCanvas(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (clientX - rect.left) * (canvas.width / rect.width),
    y: (clientY - rect.top) * (canvas.height / rect.height)
  };
}

function hitTestHandle(pt, l) {
  const img = l.processed || l.rawImg;
  const w = img.width * l.scale;
  const h = img.height * l.scale;
  const pad = Math.max(6, canvas.width * 0.006);
  const rad = (-l.rotation * Math.PI) / 180;
  const dx = pt.x - l.x;
  const dy = pt.y - l.y;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
  const hx = w / 2 + pad;
  const hy = h / 2 + pad;
  const hitR = Math.max(28, canvas.width * 0.038);
  return Math.hypot(lx - hx, ly - hy) <= hitR;
}

function hitTestLayer(pt, l) {
  const img = l.processed || l.rawImg;
  const w = img.width * l.scale;
  const h = img.height * l.scale;
  const pad = Math.max(10, canvas.width * 0.012);
  const rad = (-l.rotation * Math.PI) / 180;
  const dx = pt.x - l.x;
  const dy = pt.y - l.y;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
  return Math.abs(lx) <= w / 2 + pad && Math.abs(ly) <= h / 2 + pad;
}

canvas.addEventListener('pointerdown', e => {
  const p = currentPage();
  if (!p || p.layers.length === 0 || !e.isPrimary) return;
  const pt = clientToCanvas(e.clientX, e.clientY);

  const curLayer = activeLayer();
  if (curLayer && hitTestHandle(pt, curLayer)) {
    dragMode = 'resize';
    dragStart = {
      dist: Math.max(10, Math.hypot(pt.x - curLayer.x, pt.y - curLayer.y)),
      scale: curLayer.scale
    };
    canvas.setPointerCapture(e.pointerId);
    return;
  }

  for (let i = p.layers.length - 1; i >= 0; i--) {
    if (hitTestLayer(pt, p.layers[i])) {
      activeLayerIdx = i;
      syncControlsUI();
      dragMode = 'move';
      dragStart = { x: pt.x, y: pt.y, lx: p.layers[i].x, ly: p.layers[i].y };
      canvas.setPointerCapture(e.pointerId);
      render();
      return;
    }
  }
  render();
});

canvas.addEventListener('pointermove', e => {
  const l = activeLayer();
  if (!dragMode || !l || dragMode === 'pinch') return;
  const pt = clientToCanvas(e.clientX, e.clientY);
  if (dragMode === 'move') {
    l.x = dragStart.lx + (pt.x - dragStart.x);
    l.y = dragStart.ly + (pt.y - dragStart.y);
    render();
  } else if (dragMode === 'resize') {
    const newDist = Math.max(10, Math.hypot(pt.x - l.x, pt.y - l.y));
    l.scale = Math.max(l.baseScale * 0.04, Math.min(l.baseScale * 1.8, dragStart.scale * (newDist / dragStart.dist)));
    syncControlsUI();
    render();
  }
});

canvas.addEventListener('pointerup', () => {
  if (dragMode !== 'pinch') dragMode = null;
});

canvas.addEventListener('touchstart', e => {
  const l = activeLayer();
  if (e.touches.length === 2 && l) {
    e.preventDefault();
    dragMode = 'pinch';
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    dragStart.dist = Math.max(10, Math.hypot(dx, dy));
    dragStart.scale = l.scale;
  }
}, { passive: false });

canvas.addEventListener('touchmove', e => {
  const l = activeLayer();
  if (e.touches.length === 2 && dragMode === 'pinch' && l) {
    e.preventDefault();
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    const dist = Math.max(10, Math.hypot(dx, dy));
    l.scale = Math.max(l.baseScale * 0.04, Math.min(l.baseScale * 1.8, dragStart.scale * (dist / dragStart.dist)));
    syncControlsUI();
    render();
  }
}, { passive: false });

canvas.addEventListener('touchend', e => {
  if (e.touches.length < 2 && dragMode === 'pinch') dragMode = null;
});

document.getElementById('docInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (isPdf) {
      showToast('Đang đọc file PDF...');
      const pdfPages = await loadPdfFileAsPages(file);
      setNewPages(pdfPages);
      showToast(`Đã tải PDF (${pdfPages.length} trang)`);
    } else {
      const img = await loadFileAsImage(file);
      setNewPages([{ baseImg: img, layers: [] }]);
      showToast('Đã tải ảnh tài liệu');
    }
  } catch (err) {
    showToast('Lỗi đọc tệp: ' + (err.message || 'Không hỗ trợ tệp này'));
  }
  e.target.value = '';
});

document.getElementById('overlayInput').addEventListener('change', async e => {
  if (pages.length === 0) {
    showToast('Vui lòng chọn tài liệu trước khi chèn ảnh!');
    e.target.value = '';
    return;
  }
  const file = e.target.files[0];
  if (!file) return;
  const img = await loadFileAsImage(file);
  addOverlayToCurrentPage(img);
  showToast('Kéo để di chuyển ảnh vừa chèn');
  e.target.value = '';
});

document.getElementById('btnPrevPage').addEventListener('click', () => { switchToPage(currentPageIdx - 1); });
document.getElementById('btnNextPage').addEventListener('click', () => { switchToPage(currentPageIdx + 1); });

document.getElementById('btnToggleBg').addEventListener('click', () => {
  const l = activeLayer();
  if (!l) return;
  l.removeBg = !l.removeBg;
  rebuildLayerProcessedCanvas(l);
  syncControlsUI();
  render();
});

document.getElementById('thresholdSlider').addEventListener('input', e => {
  const l = activeLayer();
  if (!l) return;
  l.threshold = Number(e.target.value);
  rebuildLayerProcessedCanvas(l);
  render();
});

document.querySelectorAll('[data-tint]').forEach(btn => {
  btn.addEventListener('click', () => {
    const l = activeLayer();
    if (!l) return;
    l.tint = btn.dataset.tint;
    rebuildLayerProcessedCanvas(l);
    syncControlsUI();
    render();
  });
});

document.getElementById('scaleSlider').addEventListener('input', e => {
  const l = activeLayer();
  if (!l) return;
  l.scale = l.baseScale * (Number(e.target.value) / 100);
  render();
});

document.getElementById('rotateSlider').addEventListener('input', e => {
  const l = activeLayer();
  if (!l) return;
  l.rotation = Number(e.target.value);
  render();
});

document.getElementById('btnZeroRot').addEventListener('click', () => {
  const l = activeLayer();
  if (!l) return;
  l.rotation = 0;
  syncControlsUI();
  render();
});

document.getElementById('opacitySlider').addEventListener('input', e => {
  const l = activeLayer();
  if (!l) return;
  l.opacity = Number(e.target.value) / 100;
  render();
});

document.getElementById('btnDeleteLayer').addEventListener('click', () => {
  const p = currentPage();
  if (!p || activeLayerIdx < 0) return;
  p.layers.splice(activeLayerIdx, 1);
  activeLayerIdx = p.layers.length - 1;
  syncControlsUI();
  render();
});

document.getElementById('btnReset').addEventListener('click', () => {
  pages = [];
  currentPageIdx = 0;
  activeLayerIdx = -1;
  canvas.style.display = 'none';
  emptyState.style.display = 'block';
  pageNav.classList.remove('visible');
  document.getElementById('btnReset').style.display = 'none';
  updateOverlayButtonState();
  syncControlsUI();
});

updateOverlayButtonState();

const drawModal = document.getElementById('drawModal');
const sigPad = document.getElementById('sigPad');
const sctx = sigPad.getContext('2d');
let penColor = '#0a3d91';
let isDrawing = false;
let hasStrokes = false;

function initSigPad() {
  const rect = sigPad.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 2;
  sigPad.width = rect.width * dpr;
  sigPad.height = rect.height * dpr;
  sctx.scale(dpr, dpr);
  sctx.lineCap = 'round';
  sctx.lineJoin = 'round';
  sctx.lineWidth = 3.2;
  sctx.strokeStyle = penColor;
  hasStrokes = false;
}

document.getElementById('btnOpenDraw').addEventListener('click', () => {
  drawModal.classList.add('open');
  initSigPad();
});
document.getElementById('btnCloseDraw').addEventListener('click', () => { drawModal.classList.remove('open'); });
document.getElementById('btnClearPad').addEventListener('click', initSigPad);

document.querySelectorAll('#penColors .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#penColors .chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    penColor = chip.dataset.pen;
    sctx.strokeStyle = penColor;
  });
});

function padPos(e) {
  const r = sigPad.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

sigPad.addEventListener('pointerdown', e => {
  isDrawing = true;
  hasStrokes = true;
  const p = padPos(e);
  sctx.beginPath();
  sctx.moveTo(p.x, p.y);
  sigPad.setPointerCapture(e.pointerId);
});
sigPad.addEventListener('pointermove', e => {
  if (!isDrawing) return;
  const p = padPos(e);
  sctx.lineTo(p.x, p.y);
  sctx.stroke();
});
sigPad.addEventListener('pointerup', () => { isDrawing = false; });

document.getElementById('btnUsePad').addEventListener('click', () => {
  if (!hasStrokes) {
    showToast('Bạn chưa ký nét nào');
    return;
  }
  const img = new Image();
  img.onload = () => {
    addOverlayToCurrentPage(img, { widthRatio: 0.32 });
    drawModal.classList.remove('open');
    showToast('Đã chèn chữ ký tay');
  };
  img.src = sigPad.toDataURL('image/png');
});

document.getElementById('btnDemo').addEventListener('click', () => {
  const doc = document.createElement('canvas');
  doc.width = 1240;
  doc.height = 1754;
  const d = doc.getContext('2d');
  d.fillStyle = '#ffffff';
  d.fillRect(0, 0, doc.width, doc.height);

  d.fillStyle = '#1c1c1e';
  d.font = 'bold 42px -apple-system, sans-serif';
  d.textAlign = 'center';
  d.fillText('BIÊN BẢN XÁC NHẬN MẪU', doc.width / 2, 180);

  d.font = '28px -apple-system, sans-serif';
  d.fillStyle = '#48484a';
  d.textAlign = 'left';
  const lines = [
    'Hỗ trợ tải cả file ảnh lẫn file PDF có sẵn qua nút "Chọn tài liệu".',
    'Khi mở file PDF nhiều trang, bạn có thể chuyển trang để ký từng trang.',
    'Dùng 1 ngón kéo chữ ký, chụm 2 ngón phóng to/thu nhỏ rồi xuất PDF.'
  ];
  lines.forEach((line, i) => d.fillText(line, 120, 320 + i * 64));

  const baseSample = new Image();
  baseSample.onload = () => {
    setNewPages([{ baseImg: baseSample, layers: [] }]);

    const sig = document.createElement('canvas');
    sig.width = 500;
    sig.height = 220;
    const sc = sig.getContext('2d');
    sc.strokeStyle = '#0a3d91';
    sc.lineWidth = 7;
    sc.lineCap = 'round';
    sc.lineJoin = 'round';
    sc.beginPath();
    sc.moveTo(60, 150);
    sc.bezierCurveTo(110, 40, 190, 40, 160, 155);
    sc.bezierCurveTo(145, 195, 250, 75, 300, 125);
    sc.bezierCurveTo(335, 155, 390, 85, 445, 105);
    sc.stroke();

    const sigImg = new Image();
    sigImg.onload = () => {
      addOverlayToCurrentPage(sigImg, { x: 860, y: 1260, widthRatio: 0.30 });
      showToast('Đã tải tài liệu & chữ ký mẫu!');
    };
    sigImg.src = sig.toDataURL('image/png');
  };
  baseSample.src = doc.toDataURL('image/jpeg', 0.95);
});

function buildMultiPagePdfBlob(pageList) {
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let byteLen = 0;

  function pushStr(str) {
    const b = enc.encode(str);
    chunks.push(b);
    byteLen += b.length;
  }
  function pushBytes(b) {
    chunks.push(b);
    byteLen += b.length;
  }
  function startObj(id) {
    offsets[id] = byteLen;
    pushStr(`${id} 0 obj\n`);
  }

  const pageItems = pageList.map(pObj => {
    const tempC = document.createElement('canvas');
    renderPageToCanvas(pObj, tempC, false);
    const jpegDataUrl = tempC.toDataURL('image/jpeg', 0.94);
    const base64 = jpegDataUrl.split(',')[1];
    const binStr = atob(base64);
    const jpegBytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) jpegBytes[i] = binStr.charCodeAt(i);

    const imgW = tempC.width;
    const imgH = tempC.height;
    let pageW = 595.28;
    let pageH = (imgH / imgW) * pageW;
    if (imgW > imgH) {
      pageH = 595.28;
      pageW = (imgW / imgH) * pageH;
    }
    return { jpegBytes, imgW, imgH, pw: pageW.toFixed(2), ph: pageH.toFixed(2) };
  });

  const totalObjs = 2 + pageItems.length * 3;
  const kidsRefs = pageItems.map((_, i) => `${3 + i * 3} 0 R`).join(' ');

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  startObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  startObj(2);
  pushStr(`<< /Type /Pages /Kids [${kidsRefs}] /Count ${pageItems.length} >>\nendobj\n`);

  pageItems.forEach((item, i) => {
    const pageObjId = 3 + i * 3;
    const imgObjId = 4 + i * 3;
    const cntObjId = 5 + i * 3;

    startObj(pageObjId);
    pushStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${item.pw} ${item.ph}] /Resources << /XObject << /Im1 ${imgObjId} 0 R >> >> /Contents ${cntObjId} 0 R >>\nendobj\n`);

    startObj(imgObjId);
    pushStr(`<< /Type /XObject /Subtype /Image /Width ${item.imgW} /Height ${item.imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${item.jpegBytes.length} >>\nstream\n`);
    pushBytes(item.jpegBytes);
    pushStr('\nendstream\nendobj\n');

    const contentStream = `q\n${item.pw} 0 0 ${item.ph} 0 0 cm\n/Im1 Do\nQ\n`;
    const contentBytes = enc.encode(contentStream);
    startObj(cntObjId);
    pushStr(`<< /Length ${contentBytes.length} >>\nstream\n`);
    pushBytes(contentBytes);
    pushStr('\nendstream\nendobj\n');
  });

  const xrefOffset = byteLen;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= totalObjs; id++) {
    pushStr(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  const pdfBytes = new Uint8Array(byteLen);
  let pos = 0;
  for (const c of chunks) {
    pdfBytes.set(c, pos);
    pos += c.length;
  }
  return new Blob([pdfBytes], { type: 'application/pdf' });
}

function generatePdfBlob() {
  if (pages.length === 0) {
    showToast('Vui lòng chọn ảnh hoặc file PDF trước!');
    return null;
  }
  const prevSel = showSelectionBox;
  showSelectionBox = false;
  render();
  const blob = buildMultiPagePdfBlob(pages);
  showSelectionBox = prevSel;
  render();
  return blob;
}

function triggerPdfDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast('Đã xuất file PDF!');
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

document.getElementById('btnSharePdf').addEventListener('click', async () => {
  const blob = generatePdfBlob();
  if (!blob) return;
  const fileName = `tai-lieu-da-ky-${Date.now().toString().slice(-5)}.pdf`;
  const file = new File([blob], fileName, { type: 'application/pdf' });

  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Tài liệu PDF đã chèn ảnh' });
      showToast('Đã mở bảng chia sẻ');
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  triggerPdfDownload(blob, fileName);
});

document.getElementById('btnDownloadPdf').addEventListener('click', () => {
  const blob = generatePdfBlob();
  if (!blob) return;
  const fileName = `tai-lieu-da-ky-${Date.now().toString().slice(-5)}.pdf`;
  triggerPdfDownload(blob, fileName);
});