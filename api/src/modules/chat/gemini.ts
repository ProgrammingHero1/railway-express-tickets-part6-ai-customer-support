import { GoogleGenAI } from "@google/genai";

import { getGeminiKey } from "../../config/env.ts";

const env = getGeminiKey();
const apiKey = env.gemini_api_key;
const model = env.gemini_model;

if (!apiKey || !model) {
  throw new Error("GEMINI_API_KEY and GEMINI_AI_MODEL must be set.");
}

export const ai = new GoogleGenAI({ apiKey });
export const geminiModel = model;
