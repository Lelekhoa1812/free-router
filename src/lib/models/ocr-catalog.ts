export interface OcrModelProfile {
  id: string;
  kind: "ocr";
  provider: "chandra";
  upstream: string;
  label: string;
  /** Pipelines cap a run at 30 pages; longer documents are rejected rather than split. */
  maxPages: number;
  tier: "credit";
  status: "ready" | "unavailable";
}

/** Explicit OCR bindings, like the other model catalogs: no alias or automatic routing. */
export const OCR_MODELS: OcrModelProfile[] = [
  { id: "chandra/ocr", kind: "ocr", provider: "chandra", upstream: "chandra-ocr", label: "Chandra OCR", maxPages: 30, tier: "credit", status: "ready" },
];

export const OCR_MODEL_BY_ID = new Map(OCR_MODELS.map((model) => [model.id, model]));
