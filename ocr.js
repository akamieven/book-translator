window.OCR_VER = 6;
/* تفريغ PDF: صفحات → صور → Gemini → نص نظيف → DOCX / EPUB
   صفحة مستقلة بإعداداتها؛ تستعمل من index.html الدوال العامة فقط: $ log callGemini waitStop save esc pXml notesXml saveDocx saveEpub num HEAD detectChapters safeName modelIds exhausted DEFAULT_CHAIN DB metaOf */
(() => {
const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let pdf = null, pdfKey = '', pdfBase = 'book', raw = [], rawSig = '', plan = [], orun = false, manualPrev = null;
const nz = id => parseInt($(id).value, 10) || 0;
const ostat = t => { $('ostatus').textContent = t; };
const ocrKey = () => $('okey').value.trim() || $('key').value.trim();

/* ---------- التبديل بين الأداتين ---------- */
function tab(v) {
  const o = v === 'ocr';
  $('viewTr').hidden = $('dockTr').hidden = o;
  $('viewOcr').hidden = $('dockOcr').hidden = !o;
  $('tabTr').classList.toggle('on', !o); $('tabOcr').classList.toggle('on', o);
  document.querySelectorAll('#drawer [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === v));
  try { localStorage.setItem('bt_tab', v); } catch (e) {}
  window.curTab = v;
  if (o) window.ocrSyncModels();
}
$('tabTr').addEventListener('click', () => tab('tr'));
$('tabOcr').addEventListener('click', () => tab('ocr'));
$('oeye').addEventListener('click', () => {
  const k = $('okey'), show = k.type === 'password';
  k.type = show ? 'text' : 'password'; $('oeye').textContent = show ? 'إخفاء' : 'إظهار';
});

/* ---------- إعدادات مستقلة لهذه الصفحة ---------- */
const lines = id => $(id).value.split('\n').map(x => x.trim()).filter(Boolean);
const ocfg = () => ({
  key: ocrKey(), model: $('omodel').value || modelIds()[0], think: $('othink').value,
  maxout: parseInt($('omaxout').value, 10) || 32768, temp: NaN, safe: $('osafe').checked, auto: $('oauto').checked, chain: lines('ochain'),
  timeoutMs: 180000
});
function renderOcrModels() {
  const o = $('omodel'), cur = o.value; o.innerHTML = '';
  modelIds().forEach(id => { const op = document.createElement('option'); op.value = id; op.textContent = (exhausted(id) ? '⛔ ' : '') + id; o.appendChild(op); });
  if ([...o.options].some(x => x.value === cur)) o.value = cur;
}
window.ocrSyncModels = renderOcrModels;
const OSET = ['omodel', 'oauto', 'ochain', 'othink', 'omaxout', 'osafe', 'oscale', 'odelay', 'obad', 'ohint', 'onotes', 'ortl'];
function osave() {
  try { const o = {}; OSET.forEach(id => { const e = $(id); o[id] = e.type === 'checkbox' ? e.checked : e.value; }); localStorage.setItem('bt_ocr_set', JSON.stringify(o)); } catch (e) {}
}
function oload() {
  try {
    const o = JSON.parse(localStorage.getItem('bt_ocr_set') || '{}');
    OSET.forEach(id => {
      if (!(id in o)) return; const e = $(id);
      if (e.type === 'checkbox') e.checked = !!o[id];
      else if (e.tagName === 'SELECT') { if ([...e.options].some(op => op.value === o[id])) e.value = o[id]; }
      else e.value = o[id];
    });
  } catch (e) {}
}
$('ochain').value = DEFAULT_CHAIN.join('\n');
renderOcrModels(); oload();
OSET.forEach(id => { $(id).addEventListener('change', osave); $(id).addEventListener('input', osave); });
$('ochainReset').addEventListener('click', () => { $('ochain').value = DEFAULT_CHAIN.join('\n'); osave(); });

/* ---------- قراءة PDF وتحويل الصفحات إلى صور ---------- */
const loadPdfjs = () => window.pdfjsLib ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = CDN + 'pdf.min.js';
  s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + 'pdf.worker.min.js'; ok(); };
  s.onerror = () => no(new Error('تعذّر تحميل مكتبة PDF (تحقق من الاتصال أو الـVPN)'));
  document.head.appendChild(s);
});
/* ---------- كشف صفحة بداية الفصل من شكلها (رقم/عنوان متوسّط وحده فوق المتن) ---------- */
function findOpener(px, w, h) {
  const rows = [];
  let cur = null, last = -9;
  for (let y = 0; y < h; y++) {
    let n = 0, l = w, r = -1;
    for (let x = Math.floor(w * .04); x < w * .96; x++) if (px[(y * w + x) * 4] < 160) { n++; if (x < l) l = x; r = x; }
    if (n < 2) continue;
    if (!cur || y - last > h * .005) rows.push(cur = { t: y, b: y, l, r });
    else { cur.b = y; cur.l = Math.min(cur.l, l); cur.r = Math.max(cur.r, r); }
    last = y;
  }
  const L = rows.filter(g => g.b - g.t > h * .006);
  if (L.length < 3) return null;
  const a = L[0], next = L[1], gap = next.t - a.b;
  const gaps = L.slice(2).map((g, i) => g.t - L[i + 1].b).sort((x, y) => x - y);
  const usual = gaps[gaps.length >> 1];
  const ok = a.t > h * .09 && a.b - a.t < h * .08 && (a.r - a.l) < w * .6 && Math.abs((a.l + a.r) / 2 - w / 2) < w * .08
    && gap > Math.max(h * .035, usual * 2) && (next.r - next.l) > w * .5;
  return ok ? a : null;
}
async function pageImg(i, scale) {
  const pg = await pdf.getPage(i), vp1 = pg.getViewport({ scale: 1 });
  // سقف آمن لأبعاد الصورة لتجنّب امتلاء ذاكرة Safari/WebView على الهواتف
  const MAX_SIDE = 2200, MAX_AREA = 4200000;
  let effScale = scale;
  const maxDim = Math.max(vp1.width * effScale, vp1.height * effScale);
  if (maxDim > MAX_SIDE) effScale *= MAX_SIDE / maxDim;
  const area = vp1.width * vp1.height * effScale * effScale;
  if (area > MAX_AREA) effScale *= Math.sqrt(MAX_AREA / area);
  const vp = pg.getViewport({ scale: effScale });
  const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: cx, viewport: vp }).promise;
  const data = c.toDataURL('image/jpeg', 0.85).split(',')[1];
  let head = null;
  const g = findOpener(cx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  if (g) {
    const m = Math.ceil(c.height * .01), k = document.createElement('canvas');
    k.width = g.r - g.l + 1 + 4 * m; k.height = g.b - g.t + 1 + 2 * m;
    const kx = k.getContext('2d'); kx.fillStyle = '#fff'; kx.fillRect(0, 0, k.width, k.height);
    kx.drawImage(c, g.l, g.t, g.r - g.l + 1, g.b - g.t + 1, 2 * m, m, g.r - g.l + 1, g.b - g.t + 1);
    head = { mime: 'image/jpeg', data: k.toDataURL('image/jpeg', 0.95).split(',')[1], page: i };
  }
  pg.cleanup(); c.width = c.height = 0;
  return { mime: 'image/jpeg', data, page: i, head };
}
const mkPlan = (a, b, per) => { const p = []; for (let x = a; x <= b; x += per) p.push([x, Math.min(x + per - 1, b)]); return p; };
const range = () => { const n = pdf.numPages; return [Math.max(1, nz('ofrom')), Math.min(nz('oto') || n, n), Math.max(1, Math.min(10, nz('oper') || 3))]; };

async function loadOcrPdf(f) {
  if (!f) return false;
  window.ocrFileReady = false;
  ostat('جارٍ قراءة الملف…');
  try {
    await loadPdfjs();
    pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    pdfBase = f.name.replace(/\.[^.]+$/, ''); pdfKey = 'ocr:' + f.name + ':' + f.size;
    window.ocrActiveKey = pdfKey;
    $('ofileName').textContent = f.name; $('oname').value = ''; $('oto').value = 0;
    raw = []; rawSig = ''; plan = []; manualPrev = null;
    try {
      let sv = await DB.get(pdfKey);
      if (!sv) {
        const l = localStorage.getItem(pdfKey);
        if (l) { sv = JSON.parse(l); if (sv && Array.isArray(sv.raw)) { localStorage.removeItem(pdfKey); } }
      }
      if (sv && Array.isArray(sv.raw)) {
        raw = sv.raw; rawSig = sv.sig; manualPrev = typeof sv.manual === 'string' ? sv.manual : null;
        const [a, b, c] = sv.sig.split('-'); $('ofrom').value = a; $('oto').value = b; $('oper').value = c; plan = mkPlan(+a, +b, +c);
      }
    } catch (e2) {}
    const done = raw.filter(x => x !== null).length;
    $('ofileInfo').textContent = `${pdf.numPages} صفحة.` + (done ? ` استُعيد تقدم محفوظ (${done} دفعة).` : '');
    $('ostart').disabled = false; refresh(); renderQc();
    ostat(done ? 'استُعيد التقدم. اضغط ابدأ للمتابعة.' : 'جاهز.');
    log(`تمت قراءة «${f.name}» (${pdf.numPages} صفحة).`);
    window.ocrFileReady = true;
    return true;
  } catch (err) { log('تعذّرت قراءة PDF: ' + err.message, 'err'); ostat('فشلت القراءة.'); return false; }
}
window.loadOcrPdf = loadOcrPdf;
$('ofile').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (ocrQueueRunning) { ostat('لا يمكن تبديل الملف أثناء تشغيل قائمة الانتظار.'); return; } await loadOcrPdf(f); });

/* ---------- تعليمات التفريغ ---------- */
function sysP() {
  const bad = $('obad').value.split('\n').map(s => s.trim()).filter(Boolean);
  return `You are a precise OCR transcription engine for book pages. The user sends consecutive page images of a book. Output the clean text of the BOOK BODY exactly as printed.
Rules:
1. Transcribe in the original language and spelling. NEVER translate, summarize, correct, modernize or add anything. Keep diacritics (tashkeel), punctuation and quotation marks exactly as printed.
2. DELETE all non-content: page numbers, running headers and footers, watermarks, website addresses, URLs, social-media handles, scanner/library/publisher stamps, "scanned by" credits, decorative separators and OCR junk. A blank or purely decorative page produces no output.${bad.length ? '\n   Also delete these phrases wherever they appear: ' + bad.map(b => '«' + b + '»').join(' ، ') : ''}
3. Rebuild paragraphs: join lines that merely wrap, remove line-end hyphenation, and merge a paragraph that continues from one page to the next. Separate paragraphs with ONE blank line. Never merge distinct paragraphs, verses or list items.
4. Headings: a chapter/part/book title becomes a line starting with "# ", a section title "## ", a sub-section "### ". A numeral printed alone (e.g. 3, III, ONE, واحد) is a CHAPTER NUMBER (heading) when it is visibly emphasized: larger or bolder than the body text, standing alone with a large blank gap after it, at the start of a chapter. This holds even if it sits at the top of the page and uses dashes like "- ٣ -". A PAGE NUMBER is small and unobtrusive, at the extreme bottom (or a top corner) of a page, in any form (7, ٧, -٧-, (٧), [7]): always delete it and never make it a heading. Decide by size, emphasis and spacing, never by the dashes alone. Write a chapter number without decoration (a printed "- ٣ -" becomes "# ٣"). If the chapter also prints a title, output ONE heading line: the number, a dot, then the title (for example "# ٣. Title"). Only real printed headings; never invent any.
5. Footnotes and explanations printed at the bottom of a page (the author's or translator's own): remove them from the bottom and insert each one, VERBATIM and complete, at the exact place of its reference mark (superscript number or symbol) in the text, written as {{note text}} in place of the mark. Keep each note on one line without adding, editing or shortening a word. If a note continues on the next page, merge it. If you cannot find its reference mark, put it at the end of the paragraph it belongs to. Double curly braces are used for nothing else. Do not number notes.
6. If a [Tail of the previous batch] is given and the first paragraph of the first page continues it, begin your output with the token <<CONT>> followed directly by the continuation; never repeat the tail itself.
7. Output only the text: no commentary, no code fences, no page markers.${($('ohint').value || '').trim() ? '\nNotes from the user about THIS book (they take priority over the guidance above): ' + $('ohint').value.trim() : ''}`;
}

/* ---------- الإرسال (يُقسَّم تلقائياً إن رُفض) ---------- */
async function ocrBatch(imgs, tail) {
  if (stopFlag) throw new Stopped();
  const txt = `Pages in this request, in order: ${imgs.map(x => x.page).join(', ')}.` + (tail ? `\n\n[Tail of the previous batch, context only]\n${tail}` : '');
  const r = await callGemini(txt, null, imgs, sysP(), ocfg());
  if (r.status === 'ok') return r.text;
  if (r.reason === 'empty') return '';
  if (imgs.length > 1) {
    log(`تعذّرت دفعة (${r.reason}) — تُقسَّم إلى أصغر…`, 'warn');
    const m = Math.ceil(imgs.length / 2), a = await ocrBatch(imgs.slice(0, m), tail);
    return a + '\n\n' + await ocrBatch(imgs.slice(m), (a || tail || '').replace(/<<CONT>>/g, '').slice(-400));
  }
  log(`تعذّر تفريغ الصفحة ${imgs[0].page} (${r.reason}).`, 'err');
  return `[⚠ تعذّر تفريغ الصفحة ${imgs[0].page}: ${r.reason}]`;
}

/* كل صفحة بداية فصل تبدأ طلباً مستقلاً، والكود هو من يكتب العنوان في أوله */
async function ocrChapters(imgs, tail) {
  const parts = [];
  imgs.forEach(x => { if (!parts.length || x.head) parts.push([x]); else parts[parts.length - 1].push(x); });
  const out = [];
  for (const part of parts) {
    const head = part[0].head;
    let text = await ocrBatch(part, head ? '' : (out.length ? out[out.length - 1].slice(-400) : tail));
    if (head) {
      if (stopFlag) throw new Stopped();
      const r = await callGemini('Transcribe the chapter number or title in this image.', null, [head], 'Reply with the printed characters only, on one line, no commentary.', ocfg());
      let t = r.status === 'ok' ? r.text.replace(/[#*`\n]+/g, ' ').trim() : '';
      t = t.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
      if (!t || t.length > 80) { t = ''; log(`الصفحة ${part[0].page}: بداية فصل لم يُقرأ عنوانها، راجعها.`, 'warn'); }
      const num = s => /^[\s\-–—()\[\].]*[0-9٠-٩IVXLC]{1,6}[\s\-–—()\[\].]*$/.test(s);
      const lines = text.replace(/<<CONT>>/g, '').trim().split('\n');
      while (lines.length && (!lines[0].trim() || /^#{1,3}\s/.test(lines[0]) || num(lines[0]) || lines[0].trim() === t)) {
        const h = lines.shift().replace(/^#+\s*/, '').trim();
        if (h && !num(h) && h !== t && t && num(t)) t += '. ' + h.replace(/^[0-9٠-٩]+\s*[.\-–—:]\s*/, '');
      }
      text = '# \u2063' + (t || '؟') + '\n\n' + lines.join('\n');
      log(`✓ فصل في الصفحة ${part[0].page}: ${t || '؟'}`);
    }
    out.push(text);
  }
  return out.join('\n\n');
}

/* ---------- التنظيف والتجميع ---------- */
const esRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/* تنقية العناوين: أرقام الصفحات التي التبست بعناوين تُحذف، وأرقام الفصول لا تبقى إلا إن شكّلت تسلسلاً (1،2،3…) */
function fixHeads(list) {
  const plain = p => p.replace(/\{\{[\s\S]*?\}\}/g, '').trim();
  const core = x => x.replace(/^[\s\-–—.*•\[\]()«»"'“”:#]+|[\s\-–—.*•\[\]()«»"'“”:.]+$/g, '');
  const T = list.map(p => { const m = p.match(/^#{1,3}\s+([\s\S]+)$/); return m ? plain(m[1]) : null; });
  const N = T.map(t => { if (t === null) return null; const c = core(t), v = c && c.length < 12 ? chapNum(c) : null; return v ? { n: v.n, k: v.k, c } : null; });
  let best = [];
  ['d', 'r', 'w'].forEach(k => {
    const arr = N.map((v, i) => v && v.k === k ? i : -1).filter(i => i >= 0), len = arr.map(() => 1), prv = arr.map(() => -1);
    arr.forEach((a, x) => { for (let y = 0; y < x; y++) { const d = N[a].n - N[arr[y]].n; if (d >= 1 && d <= 2 && len[y] + 1 > len[x]) { len[x] = len[y] + 1; prv[x] = y; } } });
    let bx = -1; len.forEach((l, x) => { if (bx < 0 || l > len[bx]) bx = x; });
    if (bx >= 0 && len[bx] > best.length) { best = []; for (let x = bx; x >= 0; x = prv[x]) best.unshift(arr[x]); }
  });
  const sg = (rawSig || '').split('-').map(Number), pages = sg.length === 3 ? sg[1] - sg[0] + 1 : 0;
  const keep = new Set(best.length >= 3 && !(pages && best.length > pages / 4) ? best : []);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (!N[i] || list[i].includes('\u2063')) { out.push(list[i].replace('\u2063', '')); continue; }
    if (!keep.has(i)) continue;
    const nx = T[i + 1];
    if (nx && !N[i + 1] && !chapKeyLine(nx)) { out.push('# ' + N[i].c + '. ' + nx); i++; } else out.push('# ' + N[i].c);
  }
  return out;
}
function fullText() {
  let t = raw.filter(x => x).join('\n\n').replace(/\s*<<CONT>>\s*/g, ' ');
  t = t.replace(/\{\{[\s\S]*?\}\}/g, m => m.replace(/\s*\n+\s*/g, ' '));
  const bad = $('obad').value.split('\n').map(s => s.trim()).filter(Boolean).map(b => new RegExp(esRe(b), 'gi'));
  const ps = t.split(/\n+/).map(l => {
    l = l.replace(/(?:https?:\/\/|www\.|t\.me\/)\S+/gi, '');
    bad.forEach(re => { l = l.replace(re, ''); });
    return l.replace(/[ \t]{2,}/g, ' ').trim();
  }).filter(l => l && !/^[\s\-–—_.*•=~·|\[\]()]*[0-9٠-٩]*[\s\-–—_.*•=~·|\[\]()]*$/.test(l));
  return fixHeads(ps).join('\n\n');
}
function refresh(forceRaw = false) {
  const dn = raw.filter(x => x !== null).length, tot = plan.length || raw.length || 1;
  if (forceRaw) manualPrev = null;
  const t = (!forceRaw && manualPrev !== null) ? manualPrev : fullText();
  $('oprev').value = t;
  const empty = !t.trim();
  $('odocx').disabled = empty; $('oepub').disabled = empty;
  const p = Math.round(dn / tot * 100);
  $('ofill').style.width = $('odockFill').style.width = p + '%'; $('opct').textContent = p + '%';
}
let ocrSaveTimer = null;
async function flushRaw() {
  if (!pdfKey || (!raw.length && manualPrev === null)) return;
  const rec = { kind: 'ocr', name: $('ofileName').textContent || pdfBase, pages: pdf ? pdf.numPages : 0, sig: rawSig, raw, manual: manualPrev, updated: Date.now() };
  try { await DB.set(pdfKey, rec); await DB.set('meta:' + pdfKey, metaOf(pdfKey, rec)); }
  catch (e) { log('تعذّر حفظ التقدم تلقائياً في مخزن المتصفح.', 'warn'); }
}
const saveRaw = () => { clearTimeout(ocrSaveTimer); ocrSaveTimer = setTimeout(flushRaw, 200); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && ocrSaveTimer) { clearTimeout(ocrSaveTimer); flushRaw(); } });
$('oprev').addEventListener('input', () => {
  if (!pdfKey || orun) return;
  manualPrev = $('oprev').value;
  const empty = !manualPrev.trim();
  $('odocx').disabled = empty; $('oepub').disabled = empty;
  saveRaw();
});
window.ocrOnLibDelete = key => {
  if (key !== pdfKey) return;
  clearTimeout(ocrSaveTimer);
  raw = []; rawSig = ''; plan = []; manualPrev = null; refresh(true); renderQc(); ostat(pdf ? 'جاهز.' : 'في انتظار ملف…');
};
const paragraphs = () => $('oprev').value.replace(/\{\{[\s\S]*?\}\}/g, m => m.replace(/\s*\n+\s*/g, ' ')).split(/\n+/).map(s => s.trim()).filter(Boolean);

/* ---------- التشغيل ---------- */
async function startOcrProcessing(fromQueue = false) {
  if (orun || !pdf || (window.bookQueueRunning && !fromQueue)) return;
  if (running) { log('انتظر حتى تتوقف الترجمة الجارية.', 'warn'); return; }
  if (!ocrKey()) { log('أدخل مفتاح API (أو مفتاح الترجمة) أولاً.', 'err'); return; }
  const [a, b, per] = range(), sig = [a, b, per].join('-');
  plan = mkPlan(a, b, per);
  if (rawSig !== sig || raw.length !== plan.length) { raw = new Array(plan.length).fill(null); rawSig = sig; }
  const willFetch = raw.some(x => x === null);
  if (!fromQueue && willFetch && manualPrev !== null && !confirm('لديك تعديلات يدوية محفوظة في المعاينة. متابعة التفريغ ستعيد بناء المعاينة من الدفعات. متابعة؟')) return;
  orun = window.ocrRunning = true; stopFlag = false; keepAwake(true);
  $('ostart').disabled = true; $('ostop').disabled = false; $('oprev').readOnly = true;
  const scale = parseFloat($('oscale').value) || 2, delay = (parseFloat($('odelay').value) || 0) * 1000;
  log(`بدء التفريغ بنموذج ${ocfg().model} — الصفحات ${a}–${b} في ${plan.length} دفعة.`);
  const t0 = Date.now(); let n0 = 0, first = true;
  try {
    for (let i = 0; i < plan.length; i++) {
      if (raw[i] !== null) continue;
      if (stopFlag) throw new Stopped();
      ostat(`الصفحات ${plan[i][0]}–${plan[i][1]} (الدفعة ${i + 1} من ${plan.length})`);
      if (!first && delay) await waitStop(delay);
      first = false;
      const imgs = []; for (let p = plan[i][0]; p <= plan[i][1]; p++) imgs.push(await pageImg(p, scale));
      const tail = i > 0 && raw[i - 1] ? raw[i - 1].replace(/<<CONT>>/g, '').slice(-400) : '';
      raw[i] = await ocrChapters(imgs, tail);
      manualPrev = null; saveRaw(); n0++; refresh(true); renderQc();
      const batchIssues = qcBatch(i);
      if (batchIssues.length) log(`⚠ الدفعة ${i + 1} تحتاج مراجعة: ${batchIssues.join('، ')}`, 'warn');
      else log(`✓ اجتازت الدفعة ${i + 1} فحص السلامة الأولي.`);
      const left = raw.filter(x => x === null).length;
      $('oeta').textContent = left ? `المتبقي نحو ${Math.max(1, Math.ceil((Date.now() - t0) / n0 * left / 60000))} دقيقة` : '';
      log(`✓ الدفعة ${i + 1}/${plan.length}`);
    }
    const qn = qcAll().length;
    ostat('اكتمل التفريغ. راجع المعاينة ثم نزّل الملف.' + (qn ? ` ${qn} دفعة تستحق المراجعة (فحص جودة الدفعات).` : '')); log('انتهى التفريغ.');
  } catch (e) {
    if (e instanceof Stopped) { ostat('أُوقف. اضغط ابدأ للمتابعة من حيث توقف.'); log('أُوقف.', 'warn'); }
    else { ostat('توقف بسبب خطأ.'); log(e.message, 'err'); }
  } finally {
    orun = window.ocrRunning = false; if (!window.bookQueueRunning) keepAwake(false); $('ostart').disabled = false; $('ostop').disabled = true; $('oprev').readOnly = false; refresh(false);
  }
}
$('ostart').addEventListener('click', () => startOcrProcessing(false));
window.startOcrProcessing = startOcrProcessing;
window.ocrIsRunning = () => orun;
$('ostop').addEventListener('click', () => { stopFlag = true; $('ostop').disabled = true; });
$('oreset').addEventListener('click', () => {
  if (orun || window.bookQueueRunning || !confirm('سيُمسح التقدم المحفوظ لهذا الملف. متابعة؟')) return;
  clearTimeout(ocrSaveTimer);
  try { localStorage.removeItem(pdfKey); } catch (e) {}
  DB.del(pdfKey).catch(() => {}); DB.del('meta:' + pdfKey).catch(() => {});
  raw = []; rawSig = ''; plan = []; manualPrev = null; refresh(true); renderQc(); ostat(pdf ? 'جاهز.' : 'في انتظار ملف…');
});
/* ---------- ملف الاستكمال (يحفظ التقدم والإعدادات خارج المتصفح) ---------- */
$('osaveProg').addEventListener('click', () => {
  if (!pdf || !raw.some(x => x !== null && x !== undefined)) { ostat('لا يوجد تقدم لحفظه بعد.'); return; }
  const st = {}; OSET.forEach(id => { const e = $(id); st[id] = e.type === 'checkbox' ? e.checked : e.value; });
  st.oname = $('oname').value;
  save(new Blob([JSON.stringify({ v: 1, kind: 'ocr', name: pdfKey, pages: pdf.numPages, sig: rawSig, raw, manual: manualPrev, settings: st })], { type: 'application/json' }), pdfBase + '-ocr-progress.json');
  log('حُفظ ملف الاستكمال. احتفظ به مع ملف PDF الأصلي.');
});
$('oloadProg').addEventListener('click', () => $('oprogFile').click());
$('oprogFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || orun) return;
  if (!pdf) { ostat('اختر ملف PDF الأصلي أولاً، ثم استأنف من الملف.'); return; }
  try {
    const sv = JSON.parse(await f.text());
    if (sv.kind !== 'ocr' || !Array.isArray(sv.raw) || typeof sv.sig !== 'string' || sv.pages !== pdf.numPages) throw new Error('mismatch');
    const [a, b, c] = sv.sig.split('-').map(Number);
    if (!(a >= 1 && b >= a && b <= pdf.numPages && c >= 1) || sv.raw.length !== mkPlan(a, b, c).length) throw new Error('mismatch');
    const o = sv.settings || {};
    OSET.concat('oname').forEach(id => {
      if (!(id in o)) return; const el = $(id);
      if (el.type === 'checkbox') el.checked = !!o[id];
      else if (el.tagName === 'SELECT') { if ([...el.options].some(op => op.value === o[id])) el.value = o[id]; }
      else el.value = o[id];
    });
    $('ofrom').value = a; $('oto').value = b; $('oper').value = c;
    raw = sv.raw; rawSig = sv.sig; manualPrev = typeof sv.manual === 'string' ? sv.manual : null; plan = mkPlan(a, b, c);
    osave(); await flushRaw(); refresh(false); renderQc();
    const n = raw.filter(x => x !== null && x !== undefined).length;
    ostat(`استُعيد التقدم (${n} من ${plan.length} دفعة). اضغط ابدأ للمتابعة.`);
    log(`استُعيد التقدم من الملف: ${n}/${plan.length}.`);
    if (sv.name !== pdfKey) log('تنبيه: اسم الكتاب أو حجمه يختلف عمّا حُفظ، لكن عدد الصفحات والدفعات متطابق فتمت المتابعة.', 'warn');
  } catch (err) { ostat('الملف لا يطابق هذا الـPDF أو تالف. تأكد من اختيار الكتاب الأصلي نفسه.'); }
});
window.addEventListener('beforeunload', e => { if (orun || window.bookQueueRunning) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- الحواشي: {{نص}} → أرقام مرتبطة ---------- */
function segs(text) {
  const re = /\{\{([\s\S]+?)\}\}/g, out = []; let last = 0, m;
  if (!$('onotes').checked) return [{ t: text.replace(re, ' ($1)') }];
  while ((m = re.exec(text))) {
    const b = text.slice(last, m.index); if (b) out.push({ t: b });
    NOTES.push(m[1].trim()); out.push({ n: NOTES.length }); last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}
const noNote = s => s.replace(/\{\{[\s\S]*?\}\}/g, '').trim();
const outBase = () => safeName($('oname').value) || pdfBase + '_text';
const headOf = p => { const h = noNote(p).match(/^(#{1,3})\s+([\s\S]+)$/); return h ? { lv: h[1].length, t: h[2] } : null; };

/* ---------- DOCX / EPUB ---------- */
async function buildOcrDocxBlob() {
  const rtl = $('ortl').checked, heads = []; NOTES = []; EXP_IMGS = new Map(); imgSeq = 0;
  const add = (text, lv) => { heads.push({ lv, text, n: heads.length + 1 }); return heads.length; };
  const L = detectChapters(paragraphs());
  let started = !L.some(p => { const h = headOf(p); return h && h.lv === 1 && isChapHead(h.t); });
  let body = L.map(p => {
    const h = headOf(p);
    if (h) { if (h.lv === 1 && !started && isChapHead(h.t)) started = true; return pXml(h.t, { rtl, head: true, lv: h.lv, pb: h.lv === 1 && started, bm: add(h.t, h.lv) }); }
    return pXml(p, { rtl, notes: true, split: segs });
  }).join('');
  body = brandXml() + body;
  if (NOTES.length) body += notesXml(rtl, add('الشروحات', 1));
  log(`تصدير docx: ${heads.filter(h => h.lv === 1).length} عنواناً رئيسياً (Heading 1) و${NOTES.length} شرحاً.`);
  return await saveDocx(body, rtl, outBase() + '.docx', true);
}
async function buildOcrEpubBlob() {
  const rtl = $('ortl').checked; NOTES = [];
  const L = detectChapters(paragraphs()), items = [];
  L.forEach(p => {
    const h = headOf(p);
    if (h) items.push({ head: true, lv: h.lv, text: h.t });
    else items.push({ segs: segs(p) });
  });
  log(`تصدير epub: ${items.filter(x => x.head && x.lv === 1).length} عنواناً رئيسياً و${NOTES.length} شرحاً.`);
  return await saveEpub(items, { title: outBase(), rtl, lang: rtl ? 'ar' : 'en', notes: NOTES, fileName: outBase() + '.epub', returnBlob: true });
}
$('odocx').addEventListener('click', async () => { const blob = await buildOcrDocxBlob(); save(blob, outBase() + '.docx'); });
$('oepub').addEventListener('click', async () => { const blob = await buildOcrEpubBlob(); save(blob, outBase() + '.epub'); });

/* ---------- قائمة انتظار التفريغ ---------- */
const ocrQueue = [];
let ocrQueueRunning = false, ocrQueueStop = false, ocrQueueId = 0;
function renderOcrQueue() {
  const box = $('ocrQueueList'); box.innerHTML = '';
  if (!ocrQueue.length) { box.innerHTML = '<div class="queueempty">ستظهر الملفات هنا.</div>'; return; }
  ocrQueue.forEach(item => {
    const row = document.createElement('div'); row.className = 'qitem';
    const name = document.createElement('b'); name.textContent = item.file.name;
    const state = document.createElement('small'); state.textContent = item.status + (item.note ? ' · ' + item.note : '');
    const action = document.createElement('button'); action.type = 'button'; action.className = item.url ? '' : 'sec'; action.textContent = item.url ? 'تنزيل DOCX' : 'قيد المعالجة'; action.disabled = !item.url;
    action.addEventListener('click', () => { if (item.url) { const a = document.createElement('a'); a.href = item.url; a.download = item.outputName; document.body.appendChild(a); a.click(); a.remove(); } });
    row.append(name, state, action); box.appendChild(row);
  });
}
function addOcrQueueFiles(files) {
  const known = new Set(ocrQueue.map(x => x.file.name + ':' + x.file.size + ':' + x.file.lastModified));
  [...files].forEach(file => {
    if (!/\.pdf$/i.test(file.name)) return;
    const key = file.name + ':' + file.size + ':' + file.lastModified;
    if (known.has(key)) return;
    known.add(key); ocrQueue.push({ id: ++ocrQueueId, file, status: 'في الانتظار', note: '', url: '', outputName: '' });
  });
  renderOcrQueue(); $('ocrQueueStatus').textContent = `${ocrQueue.length} ملف PDF في القائمة.`;
}
$('ocrQueueAdd').addEventListener('click', () => { const inp = $('ocrQueueFiles'); if (inp.files.length) { addOcrQueueFiles(inp.files); inp.value = ''; } else inp.click(); });
$('ocrQueueFiles').addEventListener('change', e => { if (e.target.files.length) { addOcrQueueFiles(e.target.files); e.target.value = ''; } });
$('ocrQueueClear').addEventListener('click', () => {
  if (ocrQueueRunning) return;
  ocrQueue.forEach(x => { if (x.url) URL.revokeObjectURL(x.url); }); ocrQueue.length = 0; renderOcrQueue(); $('ocrQueueStatus').textContent = 'مُسحت القائمة.';
});
const ocrPause = ms => new Promise(resolve => setTimeout(resolve, ms));
$('ocrQueueStart').addEventListener('click', async () => {
  if (ocrQueueRunning || orun || running || window.bookQueueRunning) return;
  const pending = ocrQueue.filter(x => !x.url);
  if (!pending.length) { $('ocrQueueStatus').textContent = 'لا توجد ملفات تنتظر المعالجة.'; return; }
  if (!ocrKey()) { $('ocrQueueStatus').textContent = 'أدخل مفتاح API (أو مفتاح الترجمة) أولاً.'; return; }
  ocrQueueRunning = true; window.bookQueueRunning = true; ocrQueueStop = false; $('ocrQueueStart').disabled = true; $('ocrQueueStop').disabled = false; keepAwake(true);
  let done = 0;
  try {
    for (const item of pending) {
      if (ocrQueueStop) break;
      item.status = 'جارٍ قراءة PDF'; item.note = ''; renderOcrQueue();
      const ok = await loadOcrPdf(item.file);
      if (!ok) { item.status = 'فشل'; item.note = 'تعذّرت قراءة PDF'; renderOcrQueue(); continue; }
      if (ocrQueueStop) break;
      item.status = 'جارٍ التفريغ'; renderOcrQueue();
      await startOcrProcessing(true);
      const finished = raw.length > 0 && raw.every(x => x !== null && x !== undefined);
      if (!finished) {
        item.status = ocrQueueStop ? 'أُوقف' : 'تفريغ غير مكتمل'; item.note = $('ostatus').textContent; renderOcrQueue();
        if (ocrQueueStop) break;
        continue;
      }
      item.status = 'إنشاء DOCX'; renderOcrQueue();
      const blob = await buildOcrDocxBlob();
      item.outputName = outBase() + '.docx'; item.url = URL.createObjectURL(blob); item.status = 'اكتمل'; done++;
      renderOcrQueue(); $('ocrQueueStatus').textContent = `اكتمل ${done} من ${ocrQueue.length} ملفاً في هذه الجولة.`;
    }
  } catch (err) { $('ocrQueueStatus').textContent = 'توقفت القائمة بسبب خطأ: ' + (err.message || err); }
  finally {
    ocrQueueRunning = false; window.bookQueueRunning = false; keepAwake(false); $('ocrQueueStart').disabled = false; $('ocrQueueStop').disabled = true; renderOcrQueue();
    if (ocrQueueStop) $('ocrQueueStatus').textContent = 'أُوقفت القائمة. يمكنك استئنافها لاحقاً.';
    else $('ocrQueueStatus').textContent = `انتهت الجولة. ${ocrQueue.filter(x => x.url).length} ملفاً جاهزاً للتنزيل.`;
  }
});
$('ocrQueueStop').addEventListener('click', () => { ocrQueueStop = true; if (orun) $('ostop').click(); $('ocrQueueStop').disabled = true; $('ocrQueueStatus').textContent = 'جارٍ إيقاف الملف الجاري…'; });

/* ---------- فحص جودة الدفعات ---------- */
function qcBatch(i) {
  const r = raw[i];
  if (r === null || r === undefined) return [];
  const why = [], pg = plan[i] ? plan[i][1] - plan[i][0] + 1 : 1;
  if ((r.match(/\{\{/g) || []).length !== (r.match(/\}\}/g) || []).length) why.push('علامات الحواشي {{ }} غير متوازنة');
  if (/\[⚠/.test(r)) why.push('صفحة لم تُفرَّغ');
  if (r.replace(/\s+/g, '').length < pg * 80) why.push(`ناتج قصير جداً لـ ${pg} صفحة`);
  if (/(?:https?:\/\/|www\.)\S+/i.test(r)) why.push('بقايا روابط');
  if (/^\s*(here is|here's|sure|certainly|of course|بالطبع|إليك)/i.test(r)) why.push('مقدمة زائدة من النموذج');
  if (/```/.test(r)) why.push('علامات code fence');
  if ((r.match(/\uFFFD/g) || []).length >= 3) why.push('رموز استبدال/محارف تالفة متكررة');
  if (/(.)\1{11,}/u.test(r)) why.push('تكرار غير طبيعي للمحرف نفسه');
  return why;
}
const qcAll = () => raw.map((_, i) => ({ i, why: qcBatch(i) })).filter(x => x.why.length);
async function redoBatch(i) {
  if (orun || running || window.bookQueueRunning || !pdf || !plan[i]) return;
  orun = window.ocrRunning = true; stopFlag = false; keepAwake(true);
  $('ostart').disabled = true; $('ostop').disabled = false; $('oprev').readOnly = true;
  try {
    ostat(`إعادة الدفعة ${i + 1}…`);
    const scale = parseFloat($('oscale').value) || 2, imgs = [];
    for (let p = plan[i][0]; p <= plan[i][1]; p++) imgs.push(await pageImg(p, scale));
    const tail = i > 0 && raw[i - 1] ? raw[i - 1].replace(/<<CONT>>/g, '').slice(-400) : '';
    raw[i] = await ocrChapters(imgs, tail); saveRaw(); refresh(); renderQc(); const issues = qcBatch(i); if (issues.length) log(`⚠ ما زالت الدفعة ${i + 1} تحتاج مراجعة: ${issues.join('، ')}`, 'warn'); else log(`✓ أُعيدت الدفعة ${i + 1} واجتازت الفحص الأولي.`); ostat(issues.length ? 'أُعيدت الدفعة، لكن ما زالت هناك مؤشرات تستحق المراجعة.' : 'تمت إعادة الدفعة واجتازت الفحص الأولي.');
  } catch (e) {
    if (e instanceof Stopped) ostat('أُوقفت الإعادة.'); else { ostat('توقفت بسبب خطأ.'); log(e.message, 'err'); }
  } finally {
    orun = window.ocrRunning = false; if (!window.bookQueueRunning) keepAwake(false); $('ostart').disabled = false; $('ostop').disabled = true; $('oprev').readOnly = false; renderQc();
  }
}
function renderQc() {
  const box = $('oqcList'); box.innerHTML = '';
  const completed = raw.map((r, i) => ({ i, why: qcBatch(i), done: r !== null && r !== undefined })).filter(x => x.done);
  const flagged = completed.filter(x => x.why.length);
  const passed = completed.length - flagged.length;
  $('oqcInfo').textContent = !completed.length
    ? 'لا توجد دفعات مكتملة لفحصها بعد.'
    : `نتيجة الفحص الأولي: ${passed} سليمة مبدئياً، ${flagged.length} تحتاج مراجعة، من أصل ${completed.length} دفعة. هذا فحص آلي إرشادي وليس ضماناً لصحة كل كلمة.`;
  completed.forEach(x => {
    const row = document.createElement('div'); row.className = 'nrow';
    const pg = plan[x.i], b = document.createElement('b');
    b.textContent = `الدفعة ${x.i + 1}` + (pg ? ` (الصفحات ${pg[0]}–${pg[1]})` : '');
    const sp = document.createElement('span');
    sp.textContent = x.why.length ? '⚠ ' + x.why.join('، ') : '✓ سليمة مبدئياً وفق الفحوص الآلية';
    row.append(b, sp);
    if (x.why.length) {
      const g = document.createElement('button'); g.type = 'button'; g.className = 'sec';
      g.textContent = 'إعادة هذه الدفعة فقط'; g.disabled = orun || running || window.bookQueueRunning;
      g.addEventListener('click', () => redoBatch(x.i)); row.appendChild(g);
    }
    box.appendChild(row);
  });
}
$('oqc').addEventListener('click', renderQc);

try { if (localStorage.getItem('bt_tab') === 'ocr') tab('ocr'); } catch (e) {}
})();
