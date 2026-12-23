import { join } from "node:path";
import sharp from "sharp";
import { createWorker, OEM, PSM, type Word } from "tesseract.js";
import { PDFiumLibrary } from "@hyzyla/pdfium";
import { EJARI_MODEL, ejariFields, type ScanLine } from "./ejariFields";
import type { ExtractionProvider } from "../services/extraction";

const edge = 2500;

async function* images(mime: string, data: Buffer) {
  if (mime !== "application/pdf") {
    const image = sharp(data, { limitInputPixels: 24_000_000 });
    const info = await image.metadata();
    if (!info.format || !["png", "jpeg", "webp"].includes(info.format)) throw new Error("Unsupported image");
    yield await image.rotate().resize(edge, edge, { fit: "inside" }).flatten({ background: "white" }).greyscale().png().toBuffer();
    return;
  }
  const pdf = await PDFiumLibrary.init();
  try {
    const doc = await pdf.loadDocument(data);
    try {
      if (doc.getPageCount() < 1 || doc.getPageCount() > 2) throw new Error("Expected one certificate");
      for (let i = 0; i < doc.getPageCount(); i++) {
        const page = doc.getPage(i);
        try {
          const { originalWidth, originalHeight } = page.getOriginalSize();
          const side = Math.max(originalWidth, originalHeight);
          if (!Number.isFinite(side) || Math.min(originalWidth, originalHeight) < side / 4 || side <= 0) throw new Error("Invalid page");
          const { width, height, data: pixels } = await page.render({ scale: edge / side, colorSpace: "Gray" });
          yield await sharp(pixels, { raw: { width, height, channels: 1 } }).png().toBuffer();
        } finally { page.close(); }
      }
    } finally { doc.destroy(); }
  } finally { pdf.destroy(); }
}

// Tesseract can put the left-hand labels and right-hand values of the
// same table row in different blocks. Reassemble them using the word boxes.
function rows(words: Word[]): ScanLine[] {
  const center = (w: Word) => (w.bbox.y1 + w.bbox.y0) / 2;
  const lines: Word[][] = [];
  for (const word of words.sort((a, b) => center(a) - center(b))) {
    const line = lines.at(-1);
    if (line && center(word) - center(line[0]) <= (word.bbox.y1 - word.bbox.y0) * 0.65) line.push(word);
    else lines.push([word]);
  }
  return lines.map((line) => ({
    text: line.sort((a, b) => a.bbox.x0 - b.bbox.x0).map((w) => w.text).join(" "),
    confidence: line.reduce((sum, w) => sum + w.confidence, 0) / line.length,
  }));
}

export const ejariProvider: ExtractionProvider = {
  async extract({ mime, data }) {
    const lines: ScanLine[] = [];
    // Local package only. No CDN fetch or writable language cache on serverless.
    const worker = await createWorker("eng", OEM.LSTM_ONLY, {
      langPath: join(process.cwd(), "node_modules/@tesseract.js-data/eng/4.0.0_best_int"),
      cacheMethod: "none",
      errorHandler: () => {}, // createWorker rejects the operation separately. Avoid logging scan data.
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const read = async () => {
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
        for await (const image of images(mime, data)) {
          const result = await worker.recognize(image, {}, { blocks: true });
          const words = (result.data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words)));
          lines.push(...rows(words));
        }
      };
      await Promise.race([read(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Scan timed out")), 35_000);
      })]);
      return { model: EJARI_MODEL, fields: ejariFields(lines) };
    } finally {
      clearTimeout(timer);
      await worker.terminate();
    }
  },
};
