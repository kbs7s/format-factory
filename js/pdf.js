'use strict';
// Minimal PDF writer: one JPEG image per page (DCTDecode), no external library.
(function () {
  const SIZES = { A4: [595.28, 841.89], LETTER: [612, 792] };
  const MARGIN = 24; // points

  function jpegSize(bytes) {
    // Read width/height from the JPEG SOF marker.
    let i = 2;
    while (i < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { h: (bytes[i + 5] << 8) | bytes[i + 6], w: (bytes[i + 7] << 8) | bytes[i + 8], comps: bytes[i + 9] };
      }
      i += 2 + len;
    }
    throw new Error('bad-jpeg');
  }

  const num = (n) => (Math.round(n * 100) / 100).toString();

  /**
   * images: [{ bytes: Uint8Array (JPEG) }]
   * opts: { page: 'A4' | 'LETTER' | 'FIT' }
   */
  function build(images, opts) {
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [];
    let pos = 0;
    const push = (chunk) => { const b = typeof chunk === 'string' ? enc.encode(chunk) : chunk; parts.push(b); pos += b.length; };
    const obj = (id, body) => { offsets[id] = pos; push(`${id} 0 obj\n`); body(); push('\nendobj\n'); };

    push('%PDF-1.4\n');
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // binary marker comment
    const n = images.length;
    // ids: 1 catalog, 2 pages, then per page: page, image, contents
    const pageIds = images.map((_, k) => 3 + k * 3);

    obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`));

    images.forEach((img, k) => {
      const { w, h, comps } = jpegSize(img.bytes);
      let pw; let ph; let margin;
      if (opts.page === 'FIT') {
        pw = w * 0.75; ph = h * 0.75; margin = 0;
      } else {
        [pw, ph] = SIZES[opts.page] || SIZES.A4;
        if (w > h) [pw, ph] = [ph, pw]; // landscape photo → landscape page
        margin = MARGIN;
      }
      const boxW = pw - margin * 2; const boxH = ph - margin * 2;
      const scale = Math.min(boxW / w, boxH / h);
      const dw = w * scale; const dh = h * scale;
      const x = (pw - dw) / 2; const y = (ph - dh) / 2;
      const pageId = pageIds[k]; const imgId = pageId + 1; const contId = pageId + 2;
      const content = `q ${num(dw)} 0 0 ${num(dh)} ${num(x)} ${num(y)} cm /Im0 Do Q`;

      obj(pageId, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(pw)} ${num(ph)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contId} 0 R >>`));
      obj(imgId, () => {
        const cs = comps === 1 ? '/DeviceGray' : (comps === 4 ? '/DeviceCMYK' : '/DeviceRGB');
        push(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`);
        push(img.bytes);
        push('\nendstream');
      });
      obj(contId, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    });

    const total = 3 + n * 3;
    const xref = pos;
    let table = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let id = 1; id < total; id++) table += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    push(table);
    push(`trailer\n<< /Size ${total} /Root 1 0 R /Info << /Producer (Format Factory) >> >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  /**
   * files: image File objects in order. imgOpts: FFImage.convert options.
   * onProgress(done, total)
   */
  async function imagesToPdf(files, imgOpts, pdfOpts, onProgress) {
    const images = [];
    for (let i = 0; i < files.length; i++) {
      const r = await FFImage.convert(files[i], Object.assign({}, imgOpts, { format: 'JPG', targetBytes: 0, suffix: '' }));
      images.push({ bytes: new Uint8Array(await r.blob.arrayBuffer()) });
      if (onProgress) onProgress(i + 1, files.length);
    }
    return build(images, pdfOpts);
  }

  window.FFPdf = { build, imagesToPdf };
})();
