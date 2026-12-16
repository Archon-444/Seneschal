import type { ExtractionProvider } from "../services/extraction";
import { validateExternalExtraction } from "./validate";
import { EXTRACTION_PROMPT } from "./prompt";

// Gemini vision extraction provider (D13). Sends the document to the Gemini
// generateContent API with JSON-mode output; returns per-field value +
// confidence + source snippet. AI proposes — only the review screen commits (P11).
// Native PDF + image support via inline_data; free tier covers pilot volume.

export function geminiProvider(): ExtractionProvider {
  return {
    async extract({ mime, data }) {
      const model = process.env.GEMINI_MODEL ?? "gemini-2.0-flash";
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(25_000),
        headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inline_data: { mime_type: mime, data: data.toString("base64") } },
                { text: EXTRACTION_PROMPT },
              ],
            },
          ],
          generationConfig: { responseMimeType: "application/json", temperature: 0 },
        }),
      });
      if (!res.ok) throw new Error(`Gemini API ${res.status}`);
      const body = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      return { model, fields: validateExternalExtraction(text) };
    },
  };
}
