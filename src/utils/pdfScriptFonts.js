// Per-script font fallback for pdfkit documents.
//
// The base PDF font (DejaVu Sans) has no Devanagari / Bengali / Gujarati / Tamil glyphs, so a client
// named "शर्मा लॉजिस्टिक्स" rendered as empty boxes. pdfkit has no font-fallback chain, so for strings
// that contain such characters we lay the text out ourselves: split it into runs, draw each run in the
// matching Noto font (everything else — Latin, digits, punctuation — stays in the base font), and keep
// baselines aligned. Strings with no Indic characters go through pdfkit's own code path untouched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'fonts');

// ZWJ/ZWNJ are needed inside conjuncts, so they travel with the script run they sit in.
const SCRIPTS = [
  // eslint-disable-next-line no-misleading-character-class -- a code point range, not a combined character
  { key: 'devanagari', re: /[\u0900-\u097F\uA8E0-\uA8FF]/ },
  { key: 'bengali', re: /[\u0980-\u09FF]/ },
  { key: 'gujarati', re: /[\u0A80-\u0AFF]/ },
  { key: 'tamil', re: /[\u0B80-\u0BFF]/ },
];
const JOINERS = /[\u200C\u200D]/;

export function hasIndic(str) {
  return SCRIPTS.some((s) => s.re.test(String(str)));
}

/** Splits text into `{ text, script }` runs; `script` is null for base-font text. */
export function splitRuns(str) {
  const runs = [];
  let cur = null;
  for (const ch of String(str)) {
    const sc = SCRIPTS.find((s) => s.re.test(ch))?.key ?? null;
    const script = sc ?? (cur?.script && JOINERS.test(ch) ? cur.script : null);
    if (cur && cur.script === script) cur.text += ch;
    else {
      cur = { text: ch, script };
      runs.push(cur);
    }
  }
  return runs;
}

/**
 * Registers the script fonts on `doc` and overrides `doc.text` / `doc.heightOfString` for strings that
 * contain Indic characters. Returns false (and changes nothing) if the font files are missing.
 */
export function installScriptFallback(doc, { bold: boldFontName }) {
  const files = {};
  for (const { key } of SCRIPTS) {
    for (const w of ['400', '700']) {
      const file = path.join(FONT_DIR, `NotoSans-${key}-${w}.woff`);
      if (!fs.existsSync(file)) return false;
      files[`${key}-${w}`] = file;
    }
  }
  const registered = new Set();
  const fontFor = (script, bold) => {
    const name = `Script-${script}-${bold ? 'b' : 'r'}`;
    if (!registered.has(name)) {
      doc.registerFont(name, files[`${script}-${bold ? '700' : '400'}`]);
      registered.add(name);
    }
    return name;
  };

  // pdfkit's `_fontFamily` is not the alias passed to .font(), so remember the requested name ourselves.
  const origFont = doc.font;
  doc.__fontName = 'Helvetica';
  doc.font = function (src, family, size) {
    if (typeof src === 'string') this.__fontName = src;
    return origFont.call(this, src, family, size);
  };

  const origText = doc.text;
  const origHeight = doc.heightOfString;
  const isBold = () => doc.__fontName === boldFontName;

  // Lays `str` out into lines of positioned runs. All measuring happens here so draw and height agree.
  function layout(str, width, singleLine) {
    const baseName = doc.__fontName;
    const size = doc._fontSize;
    const bold = isBold();
    const nameOf = (run) => (run.script ? fontFor(run.script, bold) : baseName);
    const measure = (run) => {
      doc.font(nameOf(run), size);
      return doc.widthOfString(run.text);
    };
    const metrics = (name) => {
      doc.font(name, size);
      return { asc: (doc._font.ascender * size) / 1000, lh: doc.currentLineHeight(false) };
    };

    const words = String(str).replace(/\r/g, '').split(/(\n| )/); // keep separators so spaces are measured
    const lines = [[]];
    let lineW = 0;
    const push = (run, w) => {
      lines[lines.length - 1].push({ ...run, w });
      lineW += w;
    };
    for (const token of words) {
      if (token === '\n') {
        if (!singleLine) {
          lines.push([]);
          lineW = 0;
        }
        continue;
      }
      if (token === '') continue;
      const runs = splitRuns(token).map((r) => ({ ...r, w: measure(r) }));
      const tokenW = runs.reduce((s, r) => s + r.w, 0);
      const isSpace = token === ' ';
      if (!singleLine && !isSpace && lineW > 0 && lineW + tokenW > width + 0.01) {
        // wrap: drop a trailing space on the finished line
        const prev = lines[lines.length - 1];
        if (prev.length && prev[prev.length - 1].text === ' ') prev.pop();
        lines.push([]);
        lineW = 0;
      }
      if (isSpace && lineW === 0 && lines.length > 1) continue; // no leading space on wrapped lines
      runs.forEach((r) => push(r, r.w));
    }
    // per-line metrics so baselines line up across fonts
    const out = lines.map((runs) => {
      let asc = 0;
      let lh = 0;
      for (const r of runs.length ? runs : [{ script: null }]) {
        const m = metrics(nameOf(r));
        asc = Math.max(asc, m.asc);
        lh = Math.max(lh, m.lh);
      }
      return { runs, asc, lh, w: runs.reduce((s, r) => s + r.w, 0) };
    });
    doc.font(baseName, size);
    return { lines: out, nameOf };
  }

  doc.heightOfString = function (str, options = {}) {
    if (!hasIndic(str)) return origHeight.call(this, str, options);
    const width = options.width ?? this.page.width - this.page.margins.right - this.x;
    const { lines } = layout(str, width, options.lineBreak === false);
    const lineGap = options.lineGap ?? 0;
    return lines.reduce((s, l) => s + l.lh + lineGap, 0) - lineGap;
  };

  doc.text = function (str, x, y, options) {
    if (typeof x === 'object' && x !== null) {
      options = x;
      x = undefined;
      y = undefined;
    }
    if (str == null || !hasIndic(str)) return origText.call(this, str, x, y, options);

    const opts = options || {};
    const startX = x ?? this.x;
    let cy = y ?? this.y;
    const width = opts.width ?? this.page.width - this.page.margins.right - startX;
    const lineGap = opts.lineGap ?? 0;
    const baseName = this.__fontName;
    const size = this._fontSize;
    const { lines, nameOf } = layout(str, width, opts.lineBreak === false);

    for (const line of lines) {
      if (cy + line.lh > this.page.height - this.page.margins.bottom && cy > this.page.margins.top) {
        this.addPage();
        cy = this.page.margins.top;
      }
      let cx = startX;
      if (opts.align === 'center') cx += (width - line.w) / 2;
      else if (opts.align === 'right') cx += width - line.w;
      for (const run of line.runs) {
        const name = nameOf(run);
        this.font(name, size);
        const asc = (this._font.ascender * size) / 1000;
        origText.call(this, run.text, cx, cy + (line.asc - asc), { lineBreak: false });
        cx += run.w;
      }
      cy += line.lh + lineGap;
    }
    this.font(baseName, size);
    this.x = startX;
    this.y = cy;
    return this;
  };

  return true;
}
