/* تفريغ PDF: صفحات → صور → Gemini → نص نظيف → EPUB / DOCX / TXT
   يعتمد على دوال index.html المشتركة: $ log sleep callGemini save esc pXml tocXml notesXml saveDocx num HEAD safeName */
(() => {
const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let pdf = null, pdfKey = '', pdfBase = 'book', raw = [], rawSig = '', plan = [], orun = false;
const nz = id => parseInt($(id).value, 10) || 0;
const ostat = t => { $('ostatus').textContent = t; };

/* ---------- التبديل بين الأداتين ---------- */
function tab(v) {
  const o = v === 'ocr';
  $('viewTr').hidden = $('dockTr').hidden = o;
  $('viewOcr').hidden = $('dockOcr').hidden = !o;
  $('tabTr').classList.toggle('on', !o); $('tabOcr').classList.toggle('on', o);
  document.querySelector('.top h1').textContent = o ? 'تفريغ PDF' : 'مترجم الكتب';
  document.querySelector('.top p').textContent = o ? 'استخراج النص من كتب PDF وتنظيفه عبر Gemini API' : 'ترجمة أدبية فصيحة عبر Gemini API';
  try { localStorage.setItem('bt_tab', v); } catch (e) {}
  if (o) window.ocrSyncModels();
}
$('tabTr').addEventListener('click', () => tab('tr'));
$('tabOcr').addEventListener('click', () => tab('ocr'));

/* ---------- المفتاح والنموذج مشتركان مع صفحة الترجمة ---------- */
const K = $('key'), k = $('okey');
k.value = K.value;
k.addEventListener('input', () => { K.value = k.value; });
K.addEventListener('input', () => { k.value = K.value; });
window.ocrSyncModels = () => { const o = $('omodel'); o.innerHTML = $('modelSel').innerHTML; o.value = $('modelSel').value; };
$('omodel').addEventListener('change', () => { $('modelSel').value = $('omodel').value; $('modelSel').dispatchEvent(new Event('change')); });
window.ocrSyncModels();

/* ---------- قراءة PDF وتحويل الصفحات إلى صور ---------- */
const loadPdfjs = () => window.pdfjsLib ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement('script'); s.src = CDN + 'pdf.min.js';
  s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + 'pdf.worker.min.js'; ok(); };
  s.onerror = () => no(new Error('تعذّر تحميل مكتبة PDF (تحقق من الاتصال أو الـVPN)'));
  document.head.appendChild(s);
});
async function pageImg(i, scale) {
  const pg = await pdf.getPage(i), vp = pg.getViewport({ scale });
  const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: cx, viewport: vp }).promise;
  const data = c.toDataURL('image/jpeg', 0.85).split(',')[1];
  pg.cleanup(); c.width = c.height = 0;
  return { mime: 'image/jpeg', data, page: i };
}
const range = () => { const n = pdf.numPages; return [Math.max(1, nz('ofrom')), Math.min(nz('oto') || n, n), Math.max(1, Math.min(10, nz('oper') || 3))]; };

$('ofile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  ostat('جارٍ قراءة الملف…');
  try {
    await loadPdfjs();
    pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    pdfBase = f.name.replace(/\.[^.]+$/, ''); pdfKey = 'ocr:' + f.name + ':' + f.size;
    $('ofileName').textContent = f.name; $('oname').value = ''; $('oto').value = 0;
    raw = []; rawSig = '';
    try {
      const s = JSON.parse(localStorage.getItem(pdfKey) || 'null');
      if (s && Array.isArray(s.raw)) { raw = s.raw; rawSig = s.sig; const [a, b, c] = s.sig.split('-'); $('ofrom').value = a; $('oto').value = b; $('oper').value = c; }
    } catch (e2) {}
    const done = raw.filter(x => x !== null).length;
    $('ofileInfo').textContent = `${pdf.numPages} صفحة.` + (done ? ` استُعيد تقدم محفوظ (${done} دفعة).` : '');
    $('ostart').disabled = false; refresh();
    ostat(done ? 'استُعيد التقدم. اضغط ابدأ للمتابعة.' : 'جاهز.');
    log(`تمت قراءة «${f.name}» (${pdf.numPages} صفحة).`);
  } catch (err) { log('تعذّرت قراءة PDF: ' + err.message, 'err'); ostat('فشلت القراءة.'); }
});

/* ---------- تعليمات التفريغ ---------- */
function sysP() {
  const bad = $('obad').value.split('\n').map(s => s.trim()).filter(Boolean);
  return `You are a precise OCR transcription engine for book pages. The user sends consecutive page images of a book. Output the clean text of the BOOK BODY exactly as printed.
Rules:
1. Transcribe in the original language and spelling. NEVER translate, summarize, correct, modernize or add anything. Keep diacritics (tashkeel), punctuation and quotation marks exactly as printed.
2. DELETE all non-content: page numbers, running headers and footers, watermarks, website addresses, URLs, social-media handles, scanner/library/publisher stamps, "scanned by" credits, decorative separators and OCR junk. A blank or purely decorative page produces no output.${bad.length ? '\n   Also delete these phrases wherever they appear: ' + bad.map(b => '«' + b + '»').join(' ، ') : ''}
3. Rebuild paragraphs: join lines that merely wrap, remove line-end hyphenation, and merge a paragraph that continues from one page to the next. Separate paragraphs with ONE blank line. Never merge distinct paragraphs, verses or list items.
4. Headings: a chapter/part/book title becomes a line starting with "# ", a section title "## ", a sub-section "### ". Only real printed headings; never invent any.
5. Footnotes and explanations printed at the bottom of a page (the author's or translator's own): remove them from the bottom and insert each one, VERBATIM and complete, at the exact place of its reference mark (superscript number or symbol) in the text, written as {{note text}} in place of the mark. Keep each note on one line without adding, editing or shortening a word. If a note continues on the next page, merge it. If you cannot find its reference mark, put it at the end of the paragraph it belongs to. Double curly braces are used for nothing else. Do not number notes.
6. If a [Tail of the previous batch] is given and the first paragraph of the first page continues it, begin your output with the token <<CONT>> followed directly by the continuation; never repeat the tail itself.
7. Output only the text: no commentary, no code fences, no page markers.`;
}

/* ---------- الإرسال (يُقسَّم تلقائياً إن رُفض) ---------- */
async function ocrBatch(imgs, tail) {
  if (stopFlag) throw new Stopped();
  const txt = `Pages in this request, in order: ${imgs.map(x => x.page).join(', ')}.` + (tail ? `\n\n[Tail of the previous batch, context only]\n${tail}` : '');
  const r = await callGemini(txt, null, imgs, sysP());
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

/* ---------- التنظيف والتجميع ---------- */
const esRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function fullText() {
  let t = raw.filter(x => x).join('\n\n').replace(/\s*<<CONT>>\s*/g, ' ');
  t = t.replace(/\{\{[\s\S]*?\}\}/g, m => m.replace(/\s*\n+\s*/g, ' '));
  const bad = $('obad').value.split('\n').map(s => s.trim()).filter(Boolean).map(b => new RegExp(esRe(b), 'gi'));
  return t.split(/\n+/).map(l => {
    l = l.replace(/(?:https?:\/\/|www\.|t\.me\/)\S+/gi, '');
    bad.forEach(re => { l = l.replace(re, ''); });
    return l.replace(/[ \t]{2,}/g, ' ').trim();
  }).filter(l => l && !/^[\s\-–—_.*•=~·|\[\]()]*[0-9٠-٩]*[\s\-–—_.*•=~·|\[\]()]*$/.test(l)).join('\n\n');
}
function refresh() {
  const t = fullText(), dn = raw.filter(x => x !== null).length, tot = plan.length || raw.length || 1;
  $('oprev').value = t;
  ['oepub', 'odocx', 'otxt'].forEach(id => { $(id).disabled = !t.trim(); });
  const p = Math.round(dn / tot * 100);
  $('ofill').style.width = $('odockFill').style.width = p + '%'; $('opct').textContent = p + '%';
}
const saveRaw = () => { try { localStorage.setItem(pdfKey, JSON.stringify({ sig: rawSig, raw })); } catch (e) { log('تعذّر حفظ التقدم تلقائياً.', 'warn'); } };
const paragraphs = () => $('oprev').value.replace(/\{\{[\s\S]*?\}\}/g, m => m.replace(/\s*\n+\s*/g, ' ')).split(/\n+/).map(s => s.trim()).filter(Boolean);

/* ---------- التشغيل ---------- */
$('ostart').addEventListener('click', async () => {
  if (orun || !pdf) return;
  if (running) { log('انتظر حتى تتوقف الترجمة الجارية.', 'warn'); return; }
  if (!K.value.trim()) { log('أدخل مفتاح API أولاً.', 'err'); return; }
  const [a, b, per] = range(), sig = [a, b, per].join('-');
  plan = []; for (let p = a; p <= b; p += per) plan.push([p, Math.min(p + per - 1, b)]);
  if (rawSig !== sig || raw.length !== plan.length) { raw = new Array(plan.length).fill(null); rawSig = sig; }
  orun = window.ocrRunning = true; stopFlag = false; keepAwake(true);
  $('ostart').disabled = true; $('ostop').disabled = false; $('oprev').readOnly = true;
  const scale = parseFloat($('oscale').value) || 2, delay = (parseFloat($('odelay').value) || 0) * 1000;
  log(`بدء التفريغ بنموذج ${getModel()} — الصفحات ${a}–${b} في ${plan.length} دفعة.`);
  const t0 = Date.now(); let n0 = 0, first = true;
  try {
    for (let i = 0; i < plan.length; i++) {
      if (raw[i] !== null) continue;
      if (stopFlag) throw new Stopped();
      ostat(`الصفحات ${plan[i][0]}–${plan[i][1]} (الدفعة ${i + 1} من ${plan.length})`);
      if (!first && delay) await sleep(delay);
      first = false;
      const imgs = []; for (let p = plan[i][0]; p <= plan[i][1]; p++) imgs.push(await pageImg(p, scale));
      const tail = i > 0 && raw[i - 1] ? raw[i - 1].replace(/<<CONT>>/g, '').slice(-400) : '';
      raw[i] = await ocrBatch(imgs, tail);
      saveRaw(); n0++; refresh();
      const left = raw.filter(x => x === null).length;
      $('oeta').textContent = left ? `المتبقي نحو ${Math.max(1, Math.ceil((Date.now() - t0) / n0 * left / 60000))} دقيقة` : '';
      log(`✓ الدفعة ${i + 1}/${plan.length}`);
    }
    ostat('اكتمل التفريغ. راجع المعاينة ثم نزّل الملف.'); log('انتهى التفريغ.');
  } catch (e) {
    if (e instanceof Stopped) { ostat('أُوقف. اضغط ابدأ للمتابعة من حيث توقف.'); log('أُوقف.', 'warn'); }
    else { ostat('توقف بسبب خطأ.'); log(e.message, 'err'); }
  } finally {
    orun = window.ocrRunning = false; keepAwake(false); $('ostart').disabled = false; $('ostop').disabled = true; $('oprev').readOnly = false; refresh();
  }
});
$('ostop').addEventListener('click', () => { stopFlag = true; $('ostop').disabled = true; });
$('oreset').addEventListener('click', () => {
  if (orun || !confirm('سيُمسح التقدم المحفوظ لهذا الملف. متابعة؟')) return;
  try { localStorage.removeItem(pdfKey); } catch (e) {}
  raw = []; rawSig = ''; plan = []; refresh(); ostat(pdf ? 'جاهز.' : 'في انتظار ملف…');
});
window.addEventListener('beforeunload', e => { if (orun) { e.preventDefault(); e.returnValue = ''; } });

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
const headOf = p => { const h = noNote(p).match(/^(#{1,3})\s+([\s\S]+)$/); return h ? { lv: h[1].length, t: h[2] } : (p.length < 80 && HEAD.test(p) ? { lv: 1, t: p } : null); };

/* ---------- DOCX ---------- */
$('odocx').addEventListener('click', async () => {
  const rtl = $('ortl').checked, heads = []; NOTES = []; EXP_IMGS = new Map(); imgSeq = 0;
  const add = (text, lv) => { heads.push({ lv, text, n: heads.length + 1 }); return heads.length; };
  let body = paragraphs().map(p => {
    const h = headOf(p);
    if (h) return pXml(h.t, { rtl, head: true, lv: h.lv, pb: h.lv === 1, bm: add(h.t, h.lv) });
    return pXml(p, { rtl, notes: true, split: segs });
  }).join('');
  if (NOTES.length) body += notesXml(rtl, add('الشروحات', 1));
  if (heads.length >= 2) body = tocXml(rtl, heads) + body;
  await saveDocx(body, rtl, outBase() + '.docx');
});

/* ---------- TXT ---------- */
$('otxt').addEventListener('click', () => {
  NOTES = [];
  let t = paragraphs().map(p => { const h = headOf(p); return h ? h.t : segs(p).map(g => g.n ? `[${num(g.n)}]` : g.t).join(''); }).join('\n\n');
  if (NOTES.length) t += '\n\nالشروحات\n\n' + NOTES.map((x, i) => `[${num(i + 1)}] ${x}`).join('\n');
  save(new Blob([t], { type: 'text/plain;charset=utf-8' }), outBase() + '.txt');
});

/* ---------- EPUB ---------- */
$('oepub').addEventListener('click', async () => {
  const rtl = $('ortl').checked, lang = rtl ? 'ar' : 'en', title = outBase(), ps = paragraphs();
  NOTES = []; const chs = [], refCh = {}, hasH1 = ps.some(p => { const h = headOf(p); return h && h.lv === 1; });
  let cur = null;
  const start = t => { cur = { t, h: '', n: 0 }; chs.push(cur); };
  ps.forEach(p => {
    const h = headOf(p);
    if (h && h.lv === 1) start(h.t);
    else if (!cur) start(title);
    else if (!hasH1 && cur.n >= 120) start('تتمة ' + num(chs.length + 1));
    if (h) { const tg = h.lv === 1 ? 'h1' : h.lv === 2 ? 'h2' : 'h3'; cur.h += `<${tg}>${esc(h.t)}</${tg}>\n`; return; }
    cur.n++;
    cur.h += '<p>' + segs(p).map(g => { if (!g.n) return esc(g.t); refCh[g.n] = chs.length; return `<sup><a epub:type="noteref" id="r${g.n}" href="notes.xhtml#n${g.n}">${num(g.n)}</a></sup>`; }).join('') + '</p>\n';
  });
  const page = (t, b) => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"/><title>${esc(t)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>\n${b}</body></html>`;
  const zip = new JSZip(), O = 'OEBPS/';
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file(O + 'style.css', `body{direction:${rtl ? 'rtl' : 'ltr'};text-align:justify;line-height:1.9;margin:0 .6em}h1{text-align:center;margin:1.2em 0 .8em}h2,h3{margin:1em 0 .5em}p{margin:0 0 .8em}sup a{text-decoration:none}aside p{font-size:.92em}`);
  chs.forEach((c, i) => zip.file(O + `c${i + 1}.xhtml`, page(c.t, c.h)));
  const items = chs.map((c, i) => ({ f: `c${i + 1}.xhtml`, t: c.t }));
  if (NOTES.length) {
    items.push({ f: 'notes.xhtml', t: 'الشروحات' });
    zip.file(O + 'notes.xhtml', page('الشروحات', '<h1>الشروحات</h1>\n' + NOTES.map((x, i) => `<aside epub:type="footnote" id="n${i + 1}"><p><a href="c${refCh[i + 1]}.xhtml#r${i + 1}">${num(i + 1)}</a> ${esc(x)}</p></aside>\n`).join('')));
  }
  const id = 'urn:uuid:' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));
  zip.file(O + 'nav.xhtml', page('الفهرس', `<nav epub:type="toc" id="toc"><h1>الفهرس</h1><ol>${items.map(x => `<li><a href="${x.f}">${esc(x.t)}</a></li>`).join('')}</ol></nav>`));
  zip.file(O + 'toc.ncx', `<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${id}"/></head><docTitle><text>${esc(title)}</text></docTitle><navMap>${items.map((x, i) => `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${esc(x.t)}</text></navLabel><content src="${x.f}"/></navPoint>`).join('')}</navMap></ncx>`);
  zip.file(O + 'content.opf', `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid" xml:lang="${lang}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bid">${id}</dc:identifier><dc:title>${esc(title)}</dc:title><dc:language>${lang}</dc:language><meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/>${items.map((x, i) => `<item id="i${i + 1}" href="${x.f}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine toc="ncx" page-progression-direction="${rtl ? 'rtl' : 'ltr'}">${items.map((x, i) => `<itemref idref="i${i + 1}"/>`).join('')}</spine></package>`);
  save(await zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE' }), outBase() + '.epub');
});

try { if (localStorage.getItem('bt_tab') === 'ocr') tab('ocr'); } catch (e) {}
})();
