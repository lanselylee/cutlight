export const API_BASE_URL = "http://localhost:8000";

export type TemplateSlot = {
  id: string;
  type: string;
  start: number;
  end: number;
  replaceable?: boolean;
  expected_content?: string;
};

export type TextLayer = {
  id: string;
  text: string;
  start: number;
  end: number;
  enabled?: boolean;
  effect_ref?: string;
  style?: {
    font_family?: string;
    font_size?: number;
    color?: string;
    shadow?: boolean;
    font_candidates?: Array<{
      id: string;
      label?: string;
      category?: string;
      confidence?: number;
      score?: number;
      matched_font_size?: number;
      match_method?: string;
    }>;
    font_match?: {
      crop_path?: string;
      match_method?: string;
      score?: number;
    };
  };
};

export type MaterialLayer = {
  id: string;
  type?: string;
  start: number;
  end: number;
  enabled?: boolean;
  effect_ref?: string;
};

export type Transition = {
  at: number;
  type: string;
};

export type OpeningParams = {
  brightness?: number;
  contrast?: number;
  motion_curve?: string;
  motion_power?: number;
  quad_end?: Record<string, [number, number]>;
  quad_start?: Record<string, [number, number]>;
  source_pan_end?: {x: number; y: number};
  source_pan_start?: {x: number; y: number};
  source_scale?: number;
  vignette_strength?: number;
};

export type BeatGrid = {
  bpm: number | null;
  confidence: number | null;
  reliable: boolean;
  cuts_synced: Array<{at: number; beat_synced: boolean; original_at: number}>;
};

export type AicutTemplate = {
  template_id: string;
  slots: TemplateSlot[];
  transitions: Transition[];
  text_layers: TextLayer[];
  material_layers: MaterialLayer[];
  beat_grid?: BeatGrid | null;
  effects?: Array<{
    id?: string;
    type: string;
    target_slot?: string;
    params?: OpeningParams;
  }>;
};

export type AnalyzeResponse = {
  template_id: string;
  template_path: string;
  template: AicutTemplate;
  audio_health?: {
    has_audio: boolean;
    is_silent: boolean;
    mean_volume_db: number | null;
    max_volume_db: number | null;
  };
  transition_analysis: {
    recommended_transition_times?: number[];
    transitions?: Array<{
      at: number;
      confidence: number;
      sources: string[];
      nearest_audio_event?: {type: string; at: number; strength: number} | null;
    }>;
  };
  library_match?: unknown;
  text_analysis?: unknown;
  imported_text?: {
    imported_count: number;
    skipped_count: number;
  };
  color_profile?: {
    profile_path: string;
    look: ColorLook;
  };
};

export type ColorLook = {
  notes: string[];
  saturation?: number;
};

export type ColorShift = {
  notes: string[];
  contrast_ratio?: number;
  exposure_diff?: number;
  strength?: number;
};

export type RenderResult = {
  blob: Blob;
  colorShift: ColorShift | null;
};

export type FontPreset = {
  id: string;
  label: string;
  category?: string;
  available?: boolean;
  resolved_font_path?: string | null;
  notes?: string;
};

export type FontLibrary = {
  version?: number;
  description?: string;
  presets: FontPreset[];
};

export type UnmatchedFontItem = {
  id: string;
  template_id?: string;
  text: string;
  timestamp?: number;
  crop_url: string;
  best_candidate?: {
    label?: string;
    id?: string;
    score?: number;
  } | null;
  status?: string;
};

export type AiProvider = "gemini" | "openai";

export type AnalyzeJobStatus = {
  status: "running" | "done" | "error";
  step_index: number;
  step_total: number;
  step_id: string | null;
  message: string;
  progress: number;
  result?: AnalyzeResponse | null;
  error?: string | null;
};

export async function startAnalyzeJob(file: File, provider?: AiProvider): Promise<{job_id: string}> {
  const formData = new FormData();
  formData.append("file", file);
  if (provider) {
    formData.append("provider", provider);
  }
  const response = await fetch(`${API_BASE_URL}/api/analyze/start`, {
    method: "POST",
    body: formData
  });
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  return response.json();
}

export async function getAnalyzeJobStatus(jobId: string): Promise<AnalyzeJobStatus> {
  const response = await fetch(`${API_BASE_URL}/api/analyze/status/${jobId}`);
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  return response.json();
}

export async function renderVideo(
  templateId: string,
  files: File[],
  matchColor = true,
  colorStrength = 1.0
): Promise<RenderResult> {
  const formData = new FormData();
  formData.append("template_id", templateId);
  formData.append("match_color", String(matchColor));
  formData.append("color_strength", String(colorStrength));
  files.forEach((file) => formData.append("files", file));
  const response = await fetch(`${API_BASE_URL}/api/render`, {
    method: "POST",
    body: formData
  });
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  const shiftHeader = response.headers.get("X-Color-Grade-Shift");
  let colorShift: ColorShift | null = null;
  if (shiftHeader) {
    try {
      colorShift = JSON.parse(shiftHeader) as ColorShift;
    } catch {
      colorShift = null;
    }
  }
  return {blob: await response.blob(), colorShift};
}

export async function loadFontLibrary(): Promise<FontLibrary> {
  const response = await fetch(`${API_BASE_URL}/api/fonts`);
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  return response.json();
}

export async function loadUnmatchedFonts(): Promise<{items: UnmatchedFontItem[]}> {
  const response = await fetch(`${API_BASE_URL}/api/fonts/unmatched`);
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  return response.json();
}

export async function importFont(file: File, label: string, category: string): Promise<{library: FontLibrary; preset: FontPreset}> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("label", label);
  formData.append("category", category);
  const response = await fetch(`${API_BASE_URL}/api/fonts/import`, {
    method: "POST",
    body: formData
  });
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  return response.json();
}

export async function updateOpeningParams(templateId: string, params: OpeningParams): Promise<AicutTemplate> {
  const response = await fetch(`${API_BASE_URL}/api/template/${templateId}/opening-params`, {
    method: "PATCH",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(params)
  });
  if (!response.ok) {
    throw new Error(await readApiError(response));
  }
  return response.json();
}

export function saveAnalyzeResult(result: AnalyzeResponse): void {
  localStorage.setItem("aicut:lastAnalyzeResult", JSON.stringify(result));
}

export function loadAnalyzeResult(): AnalyzeResponse | null {
  const raw = localStorage.getItem("aicut:lastAnalyzeResult");
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as AnalyzeResponse;
  } catch {
    return null;
  }
}

async function readApiError(response: Response): Promise<string> {
  try {
    const body = await response.json();
    return body.detail || response.statusText;
  } catch {
    return response.statusText;
  }
}
